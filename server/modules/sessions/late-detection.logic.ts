/**
 * When the Shelly poller had a gap (Fly sleep/restart, network), START_DETECTED
 * can land minutes after the real massage start. Prefer Shelly aenergy history
 * to back-date; otherwise flag LATE_DETECTION for staff review.
 */

import {
  parseAenergyMinutes,
  reconstructStartFromEnergy,
  type AenergyPayload,
} from '../shelly/shelly-energy.logic';

/** Gap above this (ms) between poll ticks is treated as a polling hole. */
export const DEFAULT_POLLER_GAP_MS = 60_000;

export type LateStartDecision = {
  startedAtMs: number;
  anomalyType: 'LATE_START_RECONSTRUCTED' | 'LATE_DETECTION' | null;
  uncertain: boolean;
  gapMs: number | null;
};

export function detectPollerGap(input: {
  lastPollSuccessMs: number | null;
  nowMs: number;
  expectedIntervalMs: number;
  gapThresholdMs?: number;
}): { hasGap: boolean; gapMs: number | null } {
  if (input.lastPollSuccessMs == null) return { hasGap: false, gapMs: null };
  const gapMs = input.nowMs - input.lastPollSuccessMs;
  const threshold = input.gapThresholdMs ?? Math.max(DEFAULT_POLLER_GAP_MS, input.expectedIntervalMs * 3);
  return { hasGap: gapMs >= threshold, gapMs };
}

/**
 * Resolve startedAt when a poller gap may have delayed detection.
 * `detectedAtMs` is the first high-power observation (maybeActiveSince / pending).
 */
export function resolveStartAfterPollerGap(input: {
  detectedAtMs: number;
  confirmedAtMs: number;
  lastPollSuccessBeforeDetectMs: number | null;
  expectedIntervalMs: number;
  aenergy: AenergyPayload | null | undefined;
  runningThresholdWatts: number;
  gapThresholdMs?: number;
}): LateStartDecision {
  const gap = detectPollerGap({
    lastPollSuccessMs: input.lastPollSuccessBeforeDetectMs,
    nowMs: input.detectedAtMs,
    expectedIntervalMs: input.expectedIntervalMs,
    gapThresholdMs: input.gapThresholdMs,
  });

  if (!gap.hasGap) {
    return {
      startedAtMs: input.detectedAtMs,
      anomalyType: null,
      uncertain: false,
      gapMs: gap.gapMs,
    };
  }

  const samples = parseAenergyMinutes(input.aenergy);
  const energy = reconstructStartFromEnergy({
    samples,
    runningThresholdWatts: input.runningThresholdWatts,
    detectedAtMs: input.detectedAtMs,
    gapStartedMs: input.lastPollSuccessBeforeDetectMs,
  });

  if (energy) {
    return {
      startedAtMs: Math.min(energy.startedAtMs, input.detectedAtMs),
      anomalyType: 'LATE_START_RECONSTRUCTED',
      uncertain: true,
      gapMs: gap.gapMs,
    };
  }

  return {
    startedAtMs: input.detectedAtMs,
    anomalyType: 'LATE_DETECTION',
    uncertain: true,
    gapMs: gap.gapMs,
  };
}
