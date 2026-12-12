import assert from 'node:assert/strict';
import { detectPollerGap, resolveStartAfterPollerGap } from './late-detection.logic';

assert.equal(
  detectPollerGap({
    lastPollSuccessMs: 0,
    nowMs: 30_000,
    expectedIntervalMs: 5_000,
  }).hasGap,
  false,
);

assert.equal(
  detectPollerGap({
    lastPollSuccessMs: 0,
    nowMs: 5 * 60_000,
    expectedIntervalMs: 5_000,
  }).hasGap,
  true,
);

const late = resolveStartAfterPollerGap({
  detectedAtMs: 10 * 60_000,
  confirmedAtMs: 10 * 60_000 + 15_000,
  lastPollSuccessBeforeDetectMs: 0,
  expectedIntervalMs: 5_000,
  aenergy: null,
  runningThresholdWatts: 15,
});
assert.equal(late.anomalyType, 'LATE_DETECTION');
assert.equal(late.uncertain, true);

const reconstructed = resolveStartAfterPollerGap({
  detectedAtMs: 1_700_000_060 * 1000,
  confirmedAtMs: 1_700_000_060 * 1000,
  lastPollSuccessBeforeDetectMs: 1_700_000_060 * 1000 - 5 * 60_000,
  expectedIntervalMs: 5_000,
  aenergy: {
    minute_ts: 1_700_000_060,
    by_minute: [667, 33, 33],
  },
  runningThresholdWatts: 15,
});
assert.equal(reconstructed.anomalyType, 'LATE_START_RECONSTRUCTED');

console.log('late-detection.logic.test.ts: ok');
