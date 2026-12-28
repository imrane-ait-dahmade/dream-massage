import assert from 'node:assert/strict';
import { decideOfflineReconnect } from './offline-reconnect.logic';

const plans = [
  { durationSeconds: 300 },
  { durationSeconds: 600 },
  { durationSeconds: 900 },
];

function testResumeWhenStillRunning(): void {
  const d = decideOfflineReconnect({
    startedAtMs: 0,
    reconnectMs: 20 * 60_000,
    offlineSinceMs: 5 * 60_000,
    currentPowerWatts: 42,
    stopThresholdWatts: 5,
    runningThresholdWatts: 15,
    statusBeforeOffline: 'ACTIVE',
    maybeFinishedSinceMs: null,
    aenergy: null,
    plans,
  });
  assert.equal(d.action, 'RESUME');
}

function testPlanFallbackWhenNoEnergy(): void {
  const startedAtMs = Date.parse('2025-10-29T20:51:47Z');
  const offlineSinceMs = Date.parse('2025-10-29T20:54:32Z');
  const reconnectMs = Date.parse('2025-10-29T21:13:23Z');
  const d = decideOfflineReconnect({
    startedAtMs,
    reconnectMs,
    offlineSinceMs,
    currentPowerWatts: 2.3,
    stopThresholdWatts: 5,
    runningThresholdWatts: 15,
    statusBeforeOffline: 'ACTIVE',
    maybeFinishedSinceMs: null,
    aenergy: null,
    plans,
  });
  assert.equal(d.action, 'FINALIZE');
  if (d.action !== 'FINALIZE') return;
  assert.equal(d.anomalyType, 'OFFLINE_DURING_SESSION');
  assert.equal(d.uncertain, true);
  // Nearest plan to ~3 min offline gap → 5 min plan
  assert.ok(d.endedAtMs < reconnectMs);
  assert.ok(d.endedAtMs - startedAtMs <= 600_000);
}

function testEnergyReconstruct(): void {
  const reconnectMs = 1_700_000_060 * 1000;
  const d = decideOfflineReconnect({
    startedAtMs: reconnectMs - 15 * 60_000,
    reconnectMs,
    offlineSinceMs: reconnectMs - 10 * 60_000,
    currentPowerWatts: 2,
    stopThresholdWatts: 5,
    runningThresholdWatts: 15,
    statusBeforeOffline: 'ACTIVE',
    maybeFinishedSinceMs: null,
    aenergy: {
      minute_ts: 1_700_000_060,
      by_minute: [33, 667, 667],
    },
    plans,
  });
  assert.equal(d.action, 'FINALIZE');
  if (d.action !== 'FINALIZE') return;
  assert.equal(d.anomalyType, 'OFFLINE_ENERGY_RECONSTRUCTED');
  assert.equal(d.source, 'energy');
}

testResumeWhenStillRunning();
testPlanFallbackWhenNoEnergy();
testEnergyReconstruct();
console.log('offline-reconnect.logic.test.ts: ok');

// Above stop threshold but below start threshold: already-active chair remains active.
assert.equal(decideOfflineReconnect({startedAtMs:0,reconnectMs:120_000,offlineSinceMs:60_000,currentPowerWatts:6,stopThresholdWatts:5,runningThresholdWatts:7,statusBeforeOffline:'ACTIVE',maybeFinishedSinceMs:null,aenergy:null,plans}).action,'RESUME');
assert.equal(decideOfflineReconnect({startedAtMs:0,reconnectMs:120_000,offlineSinceMs:60_000,currentPowerWatts:0,stopThresholdWatts:5,runningThresholdWatts:7,statusBeforeOffline:'ACTIVE',maybeFinishedSinceMs:null,aenergy:null,plans}).action,'FINALIZE');
