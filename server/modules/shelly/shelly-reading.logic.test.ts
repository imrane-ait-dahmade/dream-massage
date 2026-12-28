import assert from 'node:assert/strict';
import { normalizeShellyReading } from './shelly-reading.logic';
import { isValidPowerReading } from '../chairs/chair.types';
import type { ShellyDeviceResult, ShellyDeviceStatus } from './shelly.types';
const make = (status?: ShellyDeviceStatus, online: 0|1=1): ShellyDeviceResult => ({id:'fake', type:'relay',code:'fake',gen:'G2',online,status});
const read=(entry?: ShellyDeviceResult)=>normalizeShellyReading('F1','fake',entry);
for(const sample of [undefined, make({},0), make(), make({meters:[{power:40,is_valid:false}]}), make({'switch:0':{output:true,apower:NaN}}), make({'switch:0':{output:true,apower:-1}})]) {
  const r=read(sample); assert.equal(r.powerWatts,null); assert.equal(isValidPowerReading({...r,relayIsOn:r.relayIsOn??undefined}),false);
}
assert.equal(read(make({'switch:0':{output:true,apower:0}})).powerWatts,0);
assert.equal(read(make({meters:[{power:42,is_valid:true}]})).powerWatts,42);
assert.equal(read(make({'pm1:0':{apower:6}})).powerWatts,6);
console.log('shelly-reading.logic.test.ts: 9 cases ok');
