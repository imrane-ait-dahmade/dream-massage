/**
 * Periodic DB-backed session watchdog.
 * Survives Fly restarts: all decisions use Postgres state, not in-memory timers.
 *
 * Closes:
 *  - MAYBE_FINISHED past stopConfirm
 *  - ACTIVE past hard max duration (plan + grace + buffer)
 *  - ACTIVE low-power after sync gap (night stop / crash)
 */
import { env } from '../config/env';
import { logger } from '../utils/logger';
import { usageMetrics } from '../utils/usage-metrics';
import { dashboardService } from '../modules/dashboard/dashboard.service';
import { homeDashboardService } from '../modules/dashboard/home-dashboard.service';
import { scanStaleSessions } from '../modules/sessions/session-stale-recovery.service';
import { getAllChairMem, isRuntimeHydrated, isRuntimeReconcileRequested } from '../modules/chairs/chair-runtime-cache';
import { runtimeNeedsStaleRecovery } from '../modules/chairs/chair-runtime-db.logic';
import { createIdleAwareWatchdog, getWatchdogIdleIntervalMs } from './session-watchdog.logic';

let intervalId: ReturnType<typeof setInterval> | null = null;
let running = false;

const watchdog = createIdleAwareWatchdog({
  now: Date.now,
  getRuntime: () => ({
    hydrated: isRuntimeHydrated(),
    reconciliationRequested: isRuntimeReconcileRequested(),
    hasCandidates: runtimeNeedsStaleRecovery(getAllChairMem()),
  }),
  // Forced scan retains the original DB-wide recovery, including disabled chairs.
  scan: () => {
    usageMetrics.incr('watchdogScans');
    return scanStaleSessions(true);
  },
  idleIntervalMs: getWatchdogIdleIntervalMs(process.env.SESSION_WATCHDOG_IDLE_INTERVAL_MS),
});

const g = globalThis as unknown as { __sessionWatchdogStarted?: boolean };

/** Active cases and unknown state keep the original 60s recovery tick. */
export function getWatchdogIntervalMs(): number {
  const raw = process.env.SESSION_WATCHDOG_INTERVAL_MS;
  if (raw && /^\d+$/.test(raw)) return Math.max(15_000, parseInt(raw, 10));
  return 60_000;
}

export async function runSessionWatchdogTick(): Promise<number> {
  if (running) return 0;
  running = true;
  try {
    const result = await watchdog.tick();
    if (result === null) usageMetrics.incr('watchdogIdleSkips');
    const recovered = result?.recovered ?? 0;
    if (recovered > 0) {
      dashboardService.invalidateCache();
      homeDashboardService.invalidateCache();
      logger.warn(
        `[session-watchdog] Auto-closed ${recovered} stale session(s) — check anomaly flags STALE_RECOVERY / MAX_DURATION_EXCEEDED`,
      );
    }
    return recovered;
  } catch (err) {
    logger.error(`[session-watchdog] Tick failed: ${String(err)}`);
    return 0;
  } finally {
    running = false;
  }
}

export function startSessionWatchdog(): void {
  if (intervalId !== null || g.__sessionWatchdogStarted) {
    logger.warn('[session-watchdog] Already running — skip duplicate start');
    return;
  }
  g.__sessionWatchdogStarted = true;
  const ms = getWatchdogIntervalMs();
  logger.info(`[session-watchdog] Starting — interval ${ms}ms (APP_TIMEZONE=${env.APP_TIMEZONE})`);

  watchdog.reset();

  // Run once shortly after boot (hydrate may still be in progress).
  setTimeout(() => {
    void runSessionWatchdogTick();
  }, 5_000);

  intervalId = setInterval(() => {
    void runSessionWatchdogTick();
  }, ms);
}

export function stopSessionWatchdog(): void {
  if (intervalId !== null) {
    clearInterval(intervalId);
    intervalId = null;
    g.__sessionWatchdogStarted = false;
    logger.info('[session-watchdog] Stopped');
  }
}
