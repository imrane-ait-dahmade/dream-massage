import assert from 'node:assert/strict';
import {
  parseAenergyMinutes,
  reconstructEndFromEnergy,
  reconstructStartFromEnergy,
} from './shelly-energy.logic';

function testParseMinutes(): void {
  // minute_ts = start of current minute; by_minute[0] = previous minute
  const minuteTs = 1_700_000_000; // seconds
  const samples = parseAenergyMinutes({
    minute_ts: minuteTs,
    // ~40W → 40*1000/60 ≈ 667 mWh
    by_minute: [667, 667, 33],
  });
  assert.equal(samples.length, 3);
  assert.ok(samples[2]!.avgPowerWatts > 30);
  assert.ok(samples[0]!.avgPowerWatts < 5);
}

function testReconstructEnd(): void {
  const minuteTs = 1_700_000_060;
  const samples = parseAenergyMinutes({
    minute_ts: minuteTs,
    by_minute: [33, 33, 667], // oldest high, then idle
  });
  const startedAtMs = (minuteTs - 20 * 60) * 1000;
  const result = reconstructEndFromEnergy({
    samples,
    stopThresholdWatts: 5,
    runningThresholdWatts: 15,
    startedAtMs,
    offlineSinceMs: startedAtMs + 5 * 60_000,
    reconnectMs: minuteTs * 1000,
  });
  assert.ok(result);
  assert.ok(result!.endedAtMs < minuteTs * 1000);
}

function testReconstructStart(): void {
  const minuteTs = 1_700_000_060;
  const samples = parseAenergyMinutes({
    minute_ts: minuteTs,
    by_minute: [667, 33, 33], // rise visible: oldest idle, newest high
  });
  const detectedAtMs = minuteTs * 1000;
  const result = reconstructStartFromEnergy({
    samples,
    runningThresholdWatts: 15,
    detectedAtMs,
    gapStartedMs: detectedAtMs - 5 * 60_000,
  });
  assert.ok(result);
  assert.ok(result!.startedAtMs <= detectedAtMs);
}

testParseMinutes();
testReconstructEnd();
testReconstructStart();
console.log('shelly-energy.logic.test.ts: ok');
