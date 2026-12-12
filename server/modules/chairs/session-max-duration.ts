/**
 * Cached max session wall-time from active pricing plans + grace.
 * Refreshed on hydrate / reconcile; safe fallback if DB is unavailable.
 */
import { prisma } from '../../prisma';
import { logger } from '../../utils/logger';
import { resolveMaxSessionSeconds } from './session-timing.logic';

let cachedMaxSessionSeconds = resolveMaxSessionSeconds({
  maxPlanDurationSeconds: 30 * 60,
  graceSeconds: 90,
  stopConfirmSeconds: 15,
});
let lastRefreshMs = 0;
const REFRESH_EVERY_MS = 10 * 60_000;

export function getCachedMaxSessionSeconds(): number {
  return cachedMaxSessionSeconds;
}

export async function refreshMaxSessionSeconds(force = false): Promise<number> {
  const now = Date.now();
  if (!force && now - lastRefreshMs < REFRESH_EVERY_MS) return cachedMaxSessionSeconds;

  try {
    const [rule, plans] = await Promise.all([
      prisma.pricingRule.findFirst({ where: { isActive: true }, select: { graceSeconds: true } }),
      prisma.pricingPlan.findMany({
        where: { isActive: true },
        select: { durationSeconds: true },
        orderBy: { durationSeconds: 'desc' },
        take: 1,
      }),
    ]);
    const maxPlan = plans[0]?.durationSeconds ?? 30 * 60;
    const grace = rule?.graceSeconds ?? 90;
    cachedMaxSessionSeconds = resolveMaxSessionSeconds({
      maxPlanDurationSeconds: maxPlan,
      graceSeconds: grace,
      stopConfirmSeconds: 15,
    });
    lastRefreshMs = now;
  } catch (err) {
    logger.warn(`[session-max-duration] refresh failed: ${String(err)}`);
  }
  return cachedMaxSessionSeconds;
}
