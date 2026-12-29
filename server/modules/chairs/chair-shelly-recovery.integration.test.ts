/** Drives the real chair service, runtime cache and finalizer with a fake transaction store.
 * No production credentials, network, hardware, database or cash ledger. */
import assert from 'node:assert/strict';

async function main() {
  process.env.NODE_ENV = 'test';
  process.env.DATABASE_URL = 'postgresql://test:test@127.0.0.1:1/test';
  process.env.JWT_SECRET = 'fictional-secret-for-unit-test';
  process.env.SIMULATION_FAST_MODE = 'false';
  process.env.SHELLY_AUTH_KEY = 'test'; process.env.SHELLY_SERVER_URL = 'invalid.local';
  for(const name of ['F1','F2','F3','F4','F5']) process.env['SHELLY_DEVICE_'+name]='fake-'+name;
  const base = Date.parse('2026-12-28T14:00:00Z');
  const at = (sec:number) => new Date(base+sec*1000);
  const config = {id:'cfg',startThresholdWatts:7,stopThresholdWatts:5,startConfirmSeconds:5,stopConfirmSeconds:15,activationDelaySeconds:30,baselinePowerWatts:2};
  let events: any[] = [], sessions: any[] = [], chair: any, transactions=0;
  const getActive=()=>sessions.find(s=>s.status==='ACTIVE')??null;
  const db = {
    chair: {
      findMany: async()=>[{...chair,detectionConfigs:[config],sessions:getActive()?[getActive()]:[]}],
      findUnique: async()=>({...chair}),
      update: async({data}:any)=>{Object.assign(chair,data);return {id:chair.id};},
    },
    chairSession: {
      findFirst: async()=>getActive(),
      create: async({data}:any)=>{const record={id:'session-'+(sessions.length+1),...data};sessions.push(record);return record;},
      update: async({where,data}:any)=>{const record=sessions.find(s=>s.id===where.id);assert.ok(record);Object.assign(record,data);return record;},
    },
    chairEvent:{create:async({data}:any)=>{events.push(data);return{id:'event-'+events.length};}},
    pricingPlan:{findMany:async()=>[{id:'plan',durationSeconds:1200}]},
    $transaction:async(fn:any)=>{transactions++;assert.equal(typeof fn,'function');return fn(db);},
  };
  (globalThis as any).__prisma=db;
  const {chairStateService}=await import('./chair-state.service');
  const {hydrateRuntimeCache,clearRuntimeCache,getChairMem}=await import('./chair-runtime-cache');
  const {shiftService}=await import('../shifts/shift.service');
  const {pricingService}=await import('../pricing/pricing.service');
  const {sessionRevenue}=await import('../dashboard/session-metrics.logic');
  const {assertPlanIsDifferent,buildPlanChangeSessionUpdate}=await import('../sessions/session-plan-change.logic');
  shiftService.resolveOpenShiftForSession=async()=>({shiftId:'original-shift',anomalyType:null});
  pricingService.calculateSessionPrice=async()=>({matchedPlanId:'plan',expectedAmount:30,billingStatus:'CALCULATED',anomalyType:null,pricingSnapshot:{durationSeconds:1200}});
  const reset=async(active:boolean)=>{
    clearRuntimeCache();events=[];transactions=0;
    sessions=active?[{id:'session-1',chairId:'chair',shiftId:'original-shift',status:'ACTIVE',startedAt:at(-300),anomalyType:null,startPowerWatts:40,minPowerWatts:40,maxPowerWatts:42}]:[];
    chair={id:'chair',name:'F1',isEnabled:true,status:active?'ACTIVE':'IDLE',isOnline:true,currentPowerWatts:active?40:2,relayIsOn:true,currentSessionId:active?'session-1':null,maybeActiveSince:null,maybeFinishedSince:null,stateChangedAt:at(-1),statusBeforeOffline:null,offlineSince:null,lastOnlineAt:at(0),lastSyncedAt:at(0)};
    await hydrateRuntimeCache();
  };
  const tick=(sec:number,watts:number|null,online=true)=>chairStateService.processChairReading('chair',{powerWatts:watts,isOnline:online,recordedAt:at(sec),lastPollSuccessAt:at(sec-5)});
  // Invalid power must never be interpreted as stop. Repeated outage is memory-only.
  await reset(true);
  await tick(5,null);assert.equal(chair.status,'OFFLINE');assert.equal(chair.currentPowerWatts,null);assert.equal(chair.isOnline,false);
  const writes=transactions;await tick(10,null);assert.equal(transactions,writes);assert.equal(getChairMem('chair')!.isOnline,false);assert.equal(sessions[0].status,'ACTIVE');
  await tick(125,6);assert.equal(chair.status,'ACTIVE');assert.equal(chair.currentSessionId,'session-1');assert.equal(sessions.length,1);assert.equal(sessions[0].anomalyType,'OFFLINE_DURING_SESSION');
  await tick(130,0);assert.equal(chair.status,'MAYBE_FINISHED');assert.equal(sessions[0].status,'ACTIVE');
  await tick(145,0);assert.equal(sessions[0].status,'COMPLETED');assert.equal(sessions[0].billingStatus,'PENDING');assert.equal(sessions[0].expectedAmount,null);assert.equal(sessions[0].matchedPlanId,null);assert.equal(sessions[0].pricingSnapshot.estimatedAmount,30);assert.equal(sessions[0].shiftId,'original-shift');assert.equal(events.filter(e=>e.eventType==='SESSION_FINISHED').length,1);
  await tick(150,0);assert.equal(events.filter(e=>e.eventType==='SESSION_FINISHED').length,1);
  assert.equal(sessionRevenue({status:'COMPLETED',correctedAmount:null,expectedAmount:40} as any)+sessionRevenue({...sessions[0],correctedAmount:null}),40);
  assert.equal(assertPlanIsDifferent(sessions[0].matchedPlanId,'plan'),null);
  console.log('✓ missing/invalid watts, repeated offline, mid-band resume, real zero, no automatic cash, same shift and no duplicate closure');
  // Offline before detection: 14:00 is not invented when first high sample at 14:09.
  await reset(false);
  await tick(5,null,false);await tick(540,40);assert.equal(chair.status,'MAYBE_ACTIVE');await tick(545,40);
  assert.equal(sessions.length,1);assert.equal(sessions[0].startedAt.toISOString(),at(540).toISOString());assert.equal(sessions[0].anomalyType,'LATE_DETECTION');assert.equal(sessions[0].shiftId,'original-shift');
  await tick(600,0);await tick(615,0);assert.equal(sessions[0].billingStatus,'PENDING');assert.equal(sessions[0].expectedAmount,null);
  console.log('✓ 9-minute blind interval captured at first detection, not confirmation; no invented start or cash');
  // A fresh normal start after continuously valid readings is not marked late.
  await reset(false);await tick(5,2);await tick(10,40);await tick(15,40);assert.equal(sessions[0].anomalyType,null);assert.equal(sessions[0].startedAt.toISOString(),at(10).toISOString());
  console.log('✓ normal start remains unchanged');
  // Real job wrapper: a slow failed batch must not overlap another poll, and a
  // global failure must notify connected dashboards rather than keeping stale green.
  await reset(false);
  const {shellyService}=await import('../shelly/shelly.service');
  const {tryShellySyncTick}=await import('../../jobs/shelly-sync.job');
  let rejectPoll!: (error:Error)=>void; let polls=0;
  let started!: ()=>void; const called=new Promise<void>(r=>started=r);
  shellyService.fetchDeviceStates=()=>{polls++;started();return new Promise((_resolve,reject)=>rejectPoll=reject);};
  const first=tryShellySyncTick();await called;
  assert.deepEqual(await tryShellySyncTick(),{ok:false,hadTransition:false});assert.equal(polls,1);
  rejectPoll(new Error('synthetic HTTP 401'));assert.deepEqual(await first,{ok:false,hadTransition:true});
  assert.equal(chair.status,'OFFLINE');assert.equal(chair.isOnline,false);assert.equal(chair.currentPowerWatts,null);
  console.log('✓ full batch failure and poll overlap guard');
}
main().catch(err=>{console.error(err);process.exitCode=1;});
