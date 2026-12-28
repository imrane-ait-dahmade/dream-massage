/**
 * When start/end timing was reconstructed or is uncertain, we must NOT silently
 * bill a measured duration that may be wrong. Sessions go PENDING ("À vérifier").
 */

export const UNCERTAIN_ANOMALY_TYPES = [
  'OFFLINE_DURING_SESSION',
  'OFFLINE_ENERGY_RECONSTRUCTED',
  'LATE_DETECTION',
  'LATE_START_RECONSTRUCTED',
  'STALE_ACTIVE_AFTER_SYNC_GAP',
] as const;

export type UncertainAnomalyType = (typeof UNCERTAIN_ANOMALY_TYPES)[number];

export function isUncertainAnomaly(anomalyType: string | null | undefined): boolean {
  if (!anomalyType) return false;
  return anomalyType.split(',').some((part) => (UNCERTAIN_ANOMALY_TYPES as readonly string[]).includes(part.trim()));
}

export type PlanDuration = { id?: string; durationSeconds: number };

/**
 * Pick the pricing plan whose duration is closest to `hintSeconds`
 * (e.g. offlineSince - startedAt, or staff-typical 10 min).
 */
export function nearestPlanDuration(
  plans: PlanDuration[],
  hintSeconds: number,
): PlanDuration | null {
  if (plans.length === 0) return null;
  const hint = Math.max(0, hintSeconds);
  let best = plans[0]!;
  let bestDelta = Math.abs(best.durationSeconds - hint);
  for (let i = 1; i < plans.length; i += 1) {
    const p = plans[i]!;
    const d = Math.abs(p.durationSeconds - hint);
    if (d < bestDelta) {
      best = p;
      bestDelta = d;
    }
  }
  return best;
}

/**
 * Close an offline session at the most plausible plan end when energy history
 * cannot reconstruct the real stop. Prefer a plan near the offline gap length;
 * never bill past reconnect.
 */
export function plausiblePlanEndedAt(input: {
  startedAtMs: number;
  reconnectMs: number;
  offlineSinceMs: number | null;
  plans: PlanDuration[];
}): { endedAtMs: number; planDurationSeconds: number } | null {
  const hintEndMs = input.offlineSinceMs ?? input.reconnectMs;
  const hintSeconds = Math.max(0, Math.round((hintEndMs - input.startedAtMs) / 1000));
  const plan = nearestPlanDuration(input.plans, hintSeconds);
  if (!plan) return null;
  const endedAtMs = Math.min(input.startedAtMs + plan.durationSeconds * 1000, input.reconnectMs);
  if (endedAtMs <= input.startedAtMs) return null;
  return { endedAtMs, planDurationSeconds: plan.durationSeconds };
}

/**
 * After pricing ran on a reconstructed/uncertain duration, force PENDING so
 * staff see "À vérifier" instead of a silent CALCULATED bill.
 */
export function applyUncertainBilling(input: {
  anomalyType: string | null;
  billingStatus: 'PENDING' | 'CALCULATED';
  pricingAnomalyType: string | null;
}): {
  billingStatus: 'PENDING' | 'CALCULATED';
  anomalyType: string | null;
  requiresReview: boolean;
} {
  const requiresReview = isUncertainAnomaly(input.anomalyType);
  if (!requiresReview) {
    return {
      billingStatus: input.billingStatus,
      anomalyType: input.pricingAnomalyType ?? input.anomalyType,
      requiresReview: false,
    };
  }
  // Keep the timing anomaly (OFFLINE_*/LATE_*) as primary; pricing may add a note later.
  return {
    billingStatus: 'PENDING',
    anomalyType: input.anomalyType,
    requiresReview: true,
  };
}

/** A suggested price stays in the technical snapshot until an authorized plan assignment. */
export function resolveReviewedPrice(input: { requiresReview: boolean; expectedAmount: number; matchedPlanId: string | null; pricingSnapshot: Record<string, unknown> }) {
  return input.requiresReview ? {
    expectedAmount: null, matchedPlanId: null,
    pricingSnapshot: { ...input.pricingSnapshot, requiresReview: true, estimatedAmount: input.expectedAmount, suggestedPlanId: input.matchedPlanId },
  } : { expectedAmount: input.expectedAmount, matchedPlanId: input.matchedPlanId, pricingSnapshot: input.pricingSnapshot };
}
