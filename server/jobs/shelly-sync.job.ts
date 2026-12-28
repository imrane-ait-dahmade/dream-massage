// Background job: fetches live power readings from Shelly Cloud and feeds them into
// the in-memory chair state machine. DB is touched only on real transitions,
// periodic reconcile, or power-metrics flush — never on every tick by default.

import { env } from '../config/env';
import { logger } from '../utils/logger';
import { usageMetrics } from '../utils/usage-metrics';
import { allowDbAttempt, recordDbFailure, isTemporaryDbError } from '../utils/db-circuit-breaker';
import { prisma } from '../prisma';
import { shellyService, isShellyConfigured } from '../modules/shelly/shelly.service';
import { chairStateService } from '../modules/chairs/chair-state.service';
import { transitionNeedsDbWrite } from '../modules/chairs/chair-state.logic';
import { dashboardService } from '../modules/dashboard/dashboard.service';
import { homeDashboardService } from '../modules/dashboard/home-dashboard.service';
import { detectPollerGap } from '../modules/sessions/late-detection.logic';
import {
  hydrateRuntimeCache,
  isRuntimeHydrated,
  reconcileRuntimeFromDb,
  flushDirtyLiveState,
  flushPowerMetrics,
  getLastReconcileAt,
  getAllChairMem,
  clearRuntimeCache,
  isRuntimeReconcileRequested,
  clearRuntimeReconcileRequest,
  requestRuntimeReconcile,
} from '../modules/chairs/chair-runtime-cache';
import { runtimeNeedsStaleRecovery } from '../modules/chairs/chair-runtime-db.logic';
import { runStaleSessionRecovery } from '../modules/sessions/session-stale-recovery.service';

type ChairIdMap = Record<string, string>; // chairName → DB id

let chairIdCache: ChairIdMap | null = null;
let lastFlushCycleMs = 0;
let lastSyncAt: Date | null = null;
let consecutiveErrors = 0;
let lastTransitionAt: Date | null = null;
let lastTickHadTransition = false;
let tickInFlight = false;
/** Throttle DB heartbeats so Neon stays quiet — Historique still gets gap/heartbeat samples. */
let lastHeartbeatPersistMs = 0;
const HEARTBEAT_PERSIST_INTERVAL_MS = 15 * 60_000;
const MAX_CONSECUTIVE_LOG = 5;

// Process-level singleton guard for reconcile/flush timers owned by realtime job
let shellyWorkerLock = false;

export function acquireShellyWorkerLock(): boolean {
  if (shellyWorkerLock) return false;
  shellyWorkerLock = true;
  return true;
}

export function releaseShellyWorkerLock(): void {
  shellyWorkerLock = false;
}

export function isShellyWorkerLocked(): boolean {
  return shellyWorkerLock;
}

async function runStaleSessionRecoveryAndInvalidate(force = false): Promise<void> {
  const recovered = await runStaleSessionRecovery(force);
  if (recovered > 0) {
    dashboardService.invalidateCache();
    homeDashboardService.invalidateCache();
  }
}

async function loadChairIds(): Promise<ChairIdMap> {
  if (chairIdCache) return chairIdCache;
  if (!isRuntimeHydrated()) {
    await hydrateRuntimeCache();
  }
  chairIdCache = Object.fromEntries(getAllChairMem().map((c) => [c.name, c.id]));
  logger.info(`[shelly-sync] Chair ID map loaded: ${Object.keys(chairIdCache).join(', ')}`);
  return chairIdCache;
}

/**
 * Process one Shelly sync tick (memory-first).
 * Returns whether any business transition occurred (for Socket.IO broadcast).
 */
export async function processShellySyncTick(): Promise<{ hadTransition: boolean }> {
  if (!isShellyConfigured()) {
    logger.warn('[shelly-sync] Shelly not configured — cannot poll real devices');
    return { hadTransition: false };
  }

  usageMetrics.incr('shellyTicks');

  if (!isRuntimeHydrated()) {
    if (!allowDbAttempt()) {
      usageMetrics.incr('retriesBlocked');
      return { hadTransition: false };
    }
    await hydrateRuntimeCache();
    try {
      await runStaleSessionRecoveryAndInvalidate(true);
    } catch (err) {
      logger.warn(`[shelly-sync] Stale session recovery on hydrate failed: ${String(err)}`);
    }
  }

  // DB reconcile (safety) — every SHELLY_DB_RECONCILE_INTERVAL_MS, or on request after
  // API mutations. Live start/stop still runs every Shelly tick in memory; stale recovery
  // stays on hydrate (force), this reconcile path, and shift-close flows.
  const nowMs = Date.now();
  const lastRec = getLastReconcileAt()?.getTime() ?? 0;
  const reconcileRequested = isRuntimeReconcileRequested();
  if (reconcileRequested || nowMs - lastRec >= env.SHELLY_DB_RECONCILE_INTERVAL_MS) {
    if (allowDbAttempt()) {
      clearRuntimeReconcileRequest();
      try {
        await reconcileRuntimeFromDb();
        chairIdCache = null; // refresh name→id after reconcile
        if (runtimeNeedsStaleRecovery(getAllChairMem())) {
          await runStaleSessionRecoveryAndInvalidate();
        }
      } catch (err) {
        if (reconcileRequested) requestRuntimeReconcile();
        if (isTemporaryDbError(err)) recordDbFailure(err, (l) => logger.error(l));
        else throw err;
      }
    }
  }

  // Periodic flush of power metrics + live fields (memory stays authoritative in between).
  if (nowMs - lastFlushCycleMs >= env.POWER_METRICS_FLUSH_INTERVAL_MS) {
    if (allowDbAttempt()) {
      lastFlushCycleMs = nowMs;
      try {
        await flushPowerMetrics();
        await flushDirtyLiveState();
      } catch (err) {
        if (isTemporaryDbError(err)) recordDbFailure(err, (l) => logger.error(l));
        else throw err;
      }
    }
  }

  const ids = await loadChairIds();
  const previousSyncAt = lastSyncAt;
  let readings: Awaited<ReturnType<typeof shellyService.fetchDeviceStates>>;
  try {
    readings = await shellyService.fetchDeviceStates();
  } catch (error) {
    // No batch data is also a blind interval. Preserve sessions; invalidate stale
    // connectivity rather than leaving green/idle readings on an API failure.
    const failedAt = new Date();
    lastTickHadTransition = false;
    for (const chairId of Object.values(ids)) {
      try {
        const kind = await chairStateService.processChairReading(chairId, { powerWatts: null, isOnline: false, recordedAt: failedAt });
        if (transitionNeedsDbWrite(kind)) {
          lastTickHadTransition = true;
          lastTransitionAt = failedAt;
          dashboardService.invalidateCache();
          homeDashboardService.invalidateCache();
        }
      } catch (stateError) {
        if (isTemporaryDbError(stateError)) recordDbFailure(stateError, (l) => logger.error(l));
        else logger.error('[shelly-sync] Could not mark unavailable chair');
      }
    }
    throw error;
  }
  const now = new Date();
  let hadTransition = false;

  // Heartbeat + gap log for the owner timeline ("Le serveur n'a rien vérifié…").
  // Heartbeats are stored for gap detection; Historique only shows POLLER_GAP rows.
  const gap = detectPollerGap({
    lastPollSuccessMs: previousSyncAt?.getTime() ?? null,
    nowMs: now.getTime(),
    expectedIntervalMs: env.SHELLY_POLL_INTERVAL_MS,
  });
  if (gap.hasGap && gap.gapMs != null) {
    const gapMin = Math.round(gap.gapMs / 60_000);
    logger.warn(`[shelly-sync] Poller gap detected: ${gapMin} min (${gap.gapMs}ms)`);
    if (allowDbAttempt()) {
      try {
        await prisma.deviceLog.create({
          data: {
            eventType: 'POLLER_GAP',
            message: `Poller gap ${gapMin} min`,
            severity: 'WARNING',
            rawData: { gapMs: gap.gapMs, previousSyncAt: previousSyncAt?.toISOString() ?? null },
          },
          select: { id: true },
        });
      } catch (err) {
        if (isTemporaryDbError(err)) recordDbFailure(err, (l) => logger.error(l));
        else logger.error(`[shelly-sync] Failed to persist POLLER_GAP: ${String(err)}`);
      }
    } else {
      logger.warn('[shelly-sync] Skipped POLLER_GAP write — DB circuit open');
    }
  } else {
    logger.debug(
      `[shelly-sync] heartbeat ok at ${now.toISOString()} (prev=${previousSyncAt?.toISOString() ?? 'none'})`,
    );
    // First successful tick after boot (lastHeartbeatPersistMs === 0) writes immediately;
    // then at most once per HEARTBEAT_PERSIST_INTERVAL_MS.
    const due =
      lastHeartbeatPersistMs === 0 ||
      now.getTime() - lastHeartbeatPersistMs >= HEARTBEAT_PERSIST_INTERVAL_MS;
    if (due) {
      if (!allowDbAttempt()) {
        logger.warn('[shelly-sync] Skipped POLLER_HEARTBEAT write — DB circuit open');
      } else {
        try {
          await prisma.deviceLog.create({
            data: {
              eventType: 'POLLER_HEARTBEAT',
              message: 'Poller OK',
              severity: 'INFO',
              rawData: { at: now.toISOString(), uptimeSec: Math.floor(process.uptime()) },
            },
            select: { id: true },
          });
          lastHeartbeatPersistMs = now.getTime();
          logger.info('[shelly-sync] POLLER_HEARTBEAT persisted');
        } catch (err) {
          // Do not advance lastHeartbeatPersistMs on failure — retry next tick.
          if (isTemporaryDbError(err)) recordDbFailure(err, (l) => logger.error(l));
          else logger.error(`[shelly-sync] Failed to persist POLLER_HEARTBEAT: ${String(err)}`);
        }
      }
    }
  }

  for (const reading of readings) {
    const chairId = ids[reading.chairName];
    if (!chairId) {
      logger.warn(`[shelly-sync] Chair ${reading.chairName} not found in memory/DB`);
      continue;
    }
    try {
      const kind = await chairStateService.processChairReading(chairId, {
        powerWatts: reading.powerWatts,
        isOnline: reading.isOnline,
        relayIsOn: reading.relayIsOn ?? undefined,
        recordedAt: now,
        aenergy: reading.aenergy ?? null,
        lastPollSuccessAt: previousSyncAt,
      });
      if (transitionNeedsDbWrite(kind)) {
        hadTransition = true;
        lastTransitionAt = now;
        dashboardService.invalidateCache();
        homeDashboardService.invalidateCache();
      }
    } catch (err) {
      if (isTemporaryDbError(err)) {
        recordDbFailure(err, (l) => logger.error(l));
      } else {
        logger.error(`[shelly-sync] State machine error for ${reading.chairName}: ${String(err)}`);
      }
    }
  }

  lastSyncAt = now;
  lastTickHadTransition = hadTransition;
  consecutiveErrors = 0;
  return { hadTransition };
}

/**
 * Wrapper that suppresses log spam for repeated network errors.
 */
export async function tryShellySyncTick(): Promise<{ ok: boolean; hadTransition: boolean }> {
  // A slow HTTP response must never overlap a newer tick and overwrite its state.
  if (tickInFlight) return { ok: false, hadTransition: false };
  tickInFlight = true;
  lastTickHadTransition = false;
  try {
    const result = await processShellySyncTick();
    return { ok: true, hadTransition: result.hadTransition };
  } catch (err) {
    consecutiveErrors++;
    if (isTemporaryDbError(err)) {
      recordDbFailure(err, (l) => logger.error(l));
    }
    if (consecutiveErrors === 1 || consecutiveErrors % MAX_CONSECUTIVE_LOG === 0) {
      logger.error(
        `[shelly-sync] Tick failed (${consecutiveErrors} consecutive): ${String(err)}`,
      );
    }
    return { ok: false, hadTransition: lastTickHadTransition };
  } finally {
    tickInFlight = false;
  }
}

export function getLastShellySyncAt(): Date | null {
  return lastSyncAt;
}

export function getLastTransitionAt(): Date | null {
  return lastTransitionAt;
}

export function didLastTickHaveTransition(): boolean {
  return lastTickHadTransition;
}

/** Invalidate the chair ID cache (e.g. after chair config changes). */
export function resetShellyChairIdCache(): void {
  chairIdCache = null;
  clearRuntimeCache();
}
