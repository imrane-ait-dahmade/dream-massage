/**
 * Session timing pure rules — no-shift start preservation, flap-resistant stop, max duration.
 * Run: npx tsx modules/chairs/session-timing.logic.test.ts
 */
import assert from 'node:assert/strict';
import {
  decideMaybeFinishedTransition,
  resolveMaxSessionSeconds,
  resolveSessionStartedAt,
  restorePendingStartAfterShiftOpen,
  shouldForceEndForMaxDuration,
  shouldRecordBlockedEpisodeOnPowerDrop,
} from './session-timing.logic';
import {
  shouldAttachOrphanSessionToShift,
  shouldBlockFinancialSessionCreation,
  resolveOpenShiftForSession,
} from '../shifts/shift-open-resolve.logic';

function test(name: string, fn: () => void) {
  try {
    fn();
    console.log(`  ✓ ${name}`);
  } catch (err) {
    console.error(`  ✗ ${name}`);
    throw err;
  }
}

console.log('session-timing logic tests');

test('NO_OPEN_SHIFT never blocks session creation', () => {
  const r = resolveOpenShiftForSession([]);
  assert.equal(r.anomalyType, 'NO_OPEN_SHIFT');
  assert.equal(shouldBlockFinancialSessionCreation(true, r), false);
});

test('resolveSessionStartedAt keeps first detection, not confirm tick', () => {
  const first = Date.parse('2026-11-28T15:00:14.000Z');
  const confirm = Date.parse('2026-11-28T15:02:49.000Z');
  assert.equal(
    resolveSessionStartedAt({
      pendingDetectedStartAtMs: first,
      maybeActiveSinceMs: confirm,
      confirmedAtMs: confirm,
    }),
    first,
  );
});

test('restorePendingStartAfterShiftOpen restores MAYBE_ACTIVE with original time', () => {
  const first = Date.parse('2026-11-28T15:00:14.000Z');
  const now = Date.parse('2026-11-28T15:02:47.000Z');
  const r = restorePendingStartAfterShiftOpen({
    pendingDetectedStartAtMs: first,
    currentPowerWatts: 40,
    startThresholdWatts: 7,
    nowMs: now,
  });
  assert.ok(r);
  assert.equal(r!.status, 'MAYBE_ACTIVE');
  assert.equal(r!.maybeActiveSinceMs, first);
});

test('flapping: brief high power tracks recovery, does not cancel stop yet', () => {
  const finishedAt = 1_000_000;
  const d = decideMaybeFinishedTransition({
    powerWatts: 40,
    stopThresholdWatts: 5,
    stopConfirmSeconds: 15,
    stopCancelSeconds: 30,
    maybeFinishedSinceMs: finishedAt,
    powerRecoveredSinceMs: null,
    nowMs: finishedAt + 5_000,
  });
  assert.equal(d, 'TRACK_RECOVERY');
});

test('flapping: return to low power clears recovery and can end after stopConfirm', () => {
  const finishedAt = 1_000_000;
  const clear = decideMaybeFinishedTransition({
    powerWatts: 2,
    stopThresholdWatts: 5,
    stopConfirmSeconds: 15,
    stopCancelSeconds: 30,
    maybeFinishedSinceMs: finishedAt,
    powerRecoveredSinceMs: finishedAt + 2_000,
    nowMs: finishedAt + 5_000,
  });
  assert.equal(clear, 'CLEAR_RECOVERY');

  const end = decideMaybeFinishedTransition({
    powerWatts: 2,
    stopThresholdWatts: 5,
    stopConfirmSeconds: 15,
    stopCancelSeconds: 30,
    maybeFinishedSinceMs: finishedAt,
    powerRecoveredSinceMs: null,
    nowMs: finishedAt + 16_000,
  });
  assert.equal(end, 'MAYBE_FINISHED_TO_IDLE');
});

test('flapping: sustained recovery cancels stop', () => {
  const finishedAt = 1_000_000;
  const d = decideMaybeFinishedTransition({
    powerWatts: 40,
    stopThresholdWatts: 5,
    stopConfirmSeconds: 15,
    stopCancelSeconds: 30,
    maybeFinishedSinceMs: finishedAt,
    powerRecoveredSinceMs: finishedAt + 1_000,
    nowMs: finishedAt + 1_000 + 31_000,
  });
  assert.equal(d, 'MAYBE_FINISHED_TO_ACTIVE');
});

test('max duration force end at startedAt + cap', () => {
  const started = Date.parse('2026-12-05T10:00:00.000Z');
  const maxSec = resolveMaxSessionSeconds({
    maxPlanDurationSeconds: 30 * 60,
    graceSeconds: 90,
    stopConfirmSeconds: 15,
    overtimeBufferSeconds: 5 * 60,
  });
  assert.ok(maxSec >= 30 * 60 + 90);
  const forced = shouldForceEndForMaxDuration({
    startedAtMs: started,
    nowMs: started + (maxSec + 10) * 1000,
    maxSessionSeconds: maxSec,
  });
  assert.equal(forced.force, true);
  if (forced.force) {
    assert.equal(forced.endedAtMs, started + maxSec * 1000);
  }
});

test('orphan ACTIVE session can attach to newly opened shift', () => {
  assert.equal(
    shouldAttachOrphanSessionToShift({
      sessionShiftId: null,
      sessionStatus: 'ACTIVE',
      openShiftId: 'shift-soir',
    }),
    true,
  );
  assert.equal(
    shouldAttachOrphanSessionToShift({
      sessionShiftId: 'already',
      sessionStatus: 'ACTIVE',
      openShiftId: 'shift-soir',
    }),
    false,
  );
});

test('blocked episode below min billable is not recorded on power drop', () => {
  const r = shouldRecordBlockedEpisodeOnPowerDrop({
    pendingDetectedStartAtMs: Date.now() - 60_000,
    powerWatts: 2,
    startThresholdWatts: 7,
    minimumBillableSeconds: 180,
    nowMs: Date.now(),
  });
  assert.equal(r.record, false);
});

console.log('\nAll session-timing logic tests passed.');
