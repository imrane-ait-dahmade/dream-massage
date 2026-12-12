/**
 * Pure rules for session start/end timing:
 * - preserve first detection across no-shift blocks
 * - flap-resistant stop confirm
 * - max-duration force end
 */

/** Default stop-cancel window: brief high-power spikes must last this long to abort MAYBE_FINISHED. */
export const DEFAULT_STOP_CANCEL_SECONDS = 30;

/**
 * When a no-shift block is cleared while the chair is still drawing start-level power,
 * restore MAYBE_ACTIVE with the original detection time so startedAt is not rebased to "now".
 */
export function restorePendingStartAfterShiftOpen(input: {
  pendingDetectedStartAtMs: number | null;
  currentPowerWatts: number | null;
  startThresholdWatts: number;
  nowMs: number;
}): { status: 'MAYBE_ACTIVE'; maybeActiveSinceMs: number } | null {
  if (input.pendingDetectedStartAtMs == null) return null;
  if (input.currentPowerWatts == null) return null;
  if (input.currentPowerWatts < input.startThresholdWatts) return null;
  return {
    status: 'MAYBE_ACTIVE',
    maybeActiveSinceMs: Math.min(input.pendingDetectedStartAtMs, input.nowMs),
  };
}

/** startedAt for a new session — prefer the first detection, never the confirm tick alone. */
export function resolveSessionStartedAt(input: {
  pendingDetectedStartAtMs: number | null;
  maybeActiveSinceMs: number | null;
  confirmedAtMs: number;
}): number {
  const candidates = [input.pendingDetectedStartAtMs, input.maybeActiveSinceMs].filter(
    (v): v is number => v != null && Number.isFinite(v),
  );
  if (candidates.length === 0) return input.confirmedAtMs;
  return Math.min(...candidates, input.confirmedAtMs);
}

/**
 * While MAYBE_FINISHED: ignore brief power recoveries shorter than stopCancelSeconds
 * so LOW_POWER ↔ RECOVERED flapping cannot reset the stop debounce forever.
 */
export function decideMaybeFinishedTransition(input: {
  powerWatts: number;
  stopThresholdWatts: number;
  stopConfirmSeconds: number;
  stopCancelSeconds: number;
  maybeFinishedSinceMs: number;
  powerRecoveredSinceMs: number | null;
  nowMs: number;
}): 'NONE' | 'MAYBE_FINISHED_TO_IDLE' | 'MAYBE_FINISHED_TO_ACTIVE' | 'TRACK_RECOVERY' | 'CLEAR_RECOVERY' {
  const low = input.powerWatts <= input.stopThresholdWatts;

  if (low) {
    if (input.powerRecoveredSinceMs != null) return 'CLEAR_RECOVERY';
    const elapsed = (input.nowMs - input.maybeFinishedSinceMs) / 1000;
    if (elapsed >= input.stopConfirmSeconds) return 'MAYBE_FINISHED_TO_IDLE';
    return 'NONE';
  }

  // High power — require sustained recovery before cancelling the stop.
  if (input.powerRecoveredSinceMs == null) return 'TRACK_RECOVERY';
  const recoveredSec = (input.nowMs - input.powerRecoveredSinceMs) / 1000;
  if (recoveredSec >= input.stopCancelSeconds) return 'MAYBE_FINISHED_TO_ACTIVE';
  return 'NONE';
}

/** Max billable wall time before force-ending an ACTIVE / MAYBE_FINISHED session. */
export function resolveMaxSessionSeconds(input: {
  maxPlanDurationSeconds: number;
  graceSeconds: number;
  stopConfirmSeconds: number;
  /** Extra buffer beyond last plan + grace (default 5 min). */
  overtimeBufferSeconds?: number;
}): number {
  const buffer = input.overtimeBufferSeconds ?? 5 * 60;
  return Math.max(
    60,
    input.maxPlanDurationSeconds + input.graceSeconds + input.stopConfirmSeconds + buffer,
  );
}

export function shouldForceEndForMaxDuration(input: {
  startedAtMs: number;
  nowMs: number;
  maxSessionSeconds: number;
}): { force: false } | { force: true; endedAtMs: number } {
  const elapsed = (input.nowMs - input.startedAtMs) / 1000;
  if (elapsed < input.maxSessionSeconds) return { force: false };
  return {
    force: true,
    endedAtMs: input.startedAtMs + input.maxSessionSeconds * 1000,
  };
}

/**
 * When a blocked no-shift episode ends because power dropped, we still owe a
 * completed session from the first detection (flagged NO_OPEN_SHIFT).
 */
export function shouldRecordBlockedEpisodeOnPowerDrop(input: {
  pendingDetectedStartAtMs: number | null;
  powerWatts: number;
  startThresholdWatts: number;
  minimumBillableSeconds: number;
  nowMs: number;
}): { record: false } | { record: true; startedAtMs: number; endedAtMs: number } {
  if (input.pendingDetectedStartAtMs == null) return { record: false };
  if (input.powerWatts >= input.startThresholdWatts) return { record: false };
  const durationSec = (input.nowMs - input.pendingDetectedStartAtMs) / 1000;
  if (durationSec < input.minimumBillableSeconds) return { record: false };
  return {
    record: true,
    startedAtMs: input.pendingDetectedStartAtMs,
    endedAtMs: input.nowMs,
  };
}
