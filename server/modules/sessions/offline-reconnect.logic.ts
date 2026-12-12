/**
 * Decide what to do when a Shelly plug reconnects during an ACTIVE session.
 *
 * Historical bug: sessions stayed ACTIVE through DEVICE_OFFLINE and were only
 * closed on the next low-power confirm after reconnect — so duration included
 * the whole offline gap (e.g. Oct 29 F2: ~1295s recorded vs ~10 min real).
 */

import {
  parseAenergyMinutes,
  reconstructEndFromEnergy,
  type AenergyPayload,
} from '../shelly/shelly-energy.logic';
import {
  plausiblePlanEndedAt,
  type PlanDuration,
} from './session-uncertain.logic';

export type OfflineReconnectDecision =
  | {
      action: 'RESUME';
      restoredStatus: 'ACTIVE' | 'MAYBE_FINISHED';
    }
  | {
      action: 'FINALIZE';
      endedAtMs: number;
      anomalyType: 'OFFLINE_ENERGY_RECONSTRUCTED' | 'OFFLINE_DURING_SESSION';
      uncertain: true;
      source: 'energy' | 'plan' | 'offline_since';
    };

export function decideOfflineReconnect(input: {
  startedAtMs: number;
  reconnectMs: number;
  offlineSinceMs: number | null;
  currentPowerWatts: number;
  stopThresholdWatts: number;
  /** Typical running power floor (often ≈ start threshold). Idle ~2W, run ~30–50W. */
  runningThresholdWatts: number;
  statusBeforeOffline: string | null;
  maybeFinishedSinceMs: number | null;
  aenergy: AenergyPayload | null | undefined;
  plans: PlanDuration[];
}): OfflineReconnectDecision {
  const wasMaybeFinished =
    input.maybeFinishedSinceMs != null || input.statusBeforeOffline === 'MAYBE_FINISHED';

  // Still drawing massage-level power → session continues.
  if (input.currentPowerWatts >= input.runningThresholdWatts) {
    return {
      action: 'RESUME',
      restoredStatus: wasMaybeFinished ? 'MAYBE_FINISHED' : 'ACTIVE',
    };
  }

  // Low / idle on reconnect → session ended while (or before) offline.
  const samples = parseAenergyMinutes(input.aenergy);
  const energy = reconstructEndFromEnergy({
    samples,
    stopThresholdWatts: input.stopThresholdWatts,
    runningThresholdWatts: input.runningThresholdWatts,
    startedAtMs: input.startedAtMs,
    offlineSinceMs: input.offlineSinceMs,
    reconnectMs: input.reconnectMs,
  });

  if (energy) {
    return {
      action: 'FINALIZE',
      endedAtMs: energy.endedAtMs,
      anomalyType: 'OFFLINE_ENERGY_RECONSTRUCTED',
      uncertain: true,
      source: 'energy',
    };
  }

  const plan = plausiblePlanEndedAt({
    startedAtMs: input.startedAtMs,
    reconnectMs: input.reconnectMs,
    offlineSinceMs: input.offlineSinceMs,
    plans: input.plans,
  });
  if (plan) {
    return {
      action: 'FINALIZE',
      endedAtMs: plan.endedAtMs,
      anomalyType: 'OFFLINE_DURING_SESSION',
      uncertain: true,
      source: 'plan',
    };
  }

  // Last resort: close at offlineSince (or reconnect if unknown) — never bill the gap.
  const endedAtMs = Math.min(
    input.reconnectMs,
    Math.max(input.startedAtMs + 1, input.offlineSinceMs ?? input.reconnectMs),
  );
  return {
    action: 'FINALIZE',
    endedAtMs,
    anomalyType: 'OFFLINE_DURING_SESSION',
    uncertain: true,
    source: 'offline_since',
  };
}
