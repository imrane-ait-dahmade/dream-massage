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
import { dashboardService } from '../modules/dashboard/dashboard.service';
import { homeDashboardService } from '../modules/dashboard/home-dashboard.service';
import { runStaleSessionRecovery } from '../modules/sessions/session-stale-recovery.service';
import { refreshMaxSessionSeconds } from '../modules/chairs/session-max-duration';

let intervalId: ReturnType<typeof setInterval> | null = null;
let running = false;

const g = globalThis as unknown as { __sessionWatchdogStarted?: boolean };

/** Default 60s — cheap DB scan; recovery itself is rate-limited internally. */
export function getWatchdogIntervalMs(): number {
  const raw = process.env.SESSION_WATCHDOG_INTERVAL_MS;
  if (raw && /^\d+$/.test(raw)) return Math.max(15_000, parseInt(raw, 10));
  return 60_000;
}

export async function runSessionWatchdogTick(): Promise<number> {
  if (running) return 0;
  running = true;
  try {
    await refreshMaxSessionSeconds();
    const recovered = await runStaleSessionRecovery(true);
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
