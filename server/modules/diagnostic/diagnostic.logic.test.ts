import assert from 'node:assert/strict';
import {
  aggregateNetworkStats,
  buildOfflineIntervals,
  chairEventLabelFr,
  countSimultaneousLowPowerChairs,
  formatDurationFr,
  probableCauseFromAnomaly,
} from './diagnostic.logic';

assert.equal(chairEventLabelFr('DEVICE_OFFLINE'), 'Prise hors ligne (Wi-Fi)');
assert.equal(chairEventLabelFr('LOW_POWER_DETECTED'), 'Puissance basse détectée');

assert.equal(probableCauseFromAnomaly('OFFLINE_DURING_SESSION').kind, 'wifi');
assert.equal(probableCauseFromAnomaly('LATE_DETECTION').kind, 'server');
assert.equal(probableCauseFromAnomaly('NO_OPEN_SHIFT').kind, 'no_shift');
assert.equal(probableCauseFromAnomaly('MAX_DURATION_EXCEEDED').kind, 'chair_left_on');
assert.equal(
  probableCauseFromAnomaly(null, { simultaneousLowPowerChairCount: 4 }).kind,
  'power_cut',
);

const intervals = buildOfflineIntervals(
  [
    { chairId: 'F1', eventType: 'DEVICE_OFFLINE', atMs: 1000 },
    { chairId: 'F1', eventType: 'DEVICE_ONLINE', atMs: 1000 + 19 * 60_000 },
    { chairId: 'F2', eventType: 'DEVICE_OFFLINE', atMs: 5000 },
  ],
  5000 + 10 * 60_000,
);
assert.equal(intervals.length, 2);
assert.equal(intervals[0]!.durationMs, 19 * 60_000);
assert.equal(intervals[1]!.endedAtMs, null);

const stats = aggregateNetworkStats(intervals, ['F1', 'F2', 'F3']);
assert.equal(stats.find((s) => s.chairId === 'F1')!.offlineCount, 1);
assert.equal(stats.find((s) => s.chairId === 'F3')!.offlineCount, 0);
assert.equal(stats.find((s) => s.chairId === 'F1')!.longestOfflineMs, 19 * 60_000);

assert.equal(
  countSimultaneousLowPowerChairs(
    [
      { chairId: 'a', eventType: 'LOW_POWER_DETECTED', atMs: 10_000 },
      { chairId: 'b', eventType: 'LOW_POWER_DETECTED', atMs: 10_500 },
      { chairId: 'c', eventType: 'DEVICE_OFFLINE', atMs: 11_000 },
      { chairId: 'd', eventType: 'SESSION_STARTED', atMs: 10_000 },
    ],
    10_000,
  ),
  3,
);

assert.equal(formatDurationFr(90_000), '2 min');
assert.match(formatDurationFr(3_600_000), /1 h/);

console.log('diagnostic.logic.test.ts: ok');
