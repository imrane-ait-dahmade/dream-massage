/**
 * DB-backed stale session recovery — startup, reconcile, shift close.
 */
import type { ChairStatus, SessionStatus } from '@prisma/client';
import { prisma } from '../../prisma';
import { env } from '../../config/env';
import { logger } from '../../utils/logger';
import {
  evaluateStaleSessionRecovery,
  isBlockingActiveSession,
  type StaleSessionCandidate,
  buildChairDisableBlockedMessage,
  shouldSkipCashSyncOnSessionFinalize,
} from './session-stale-recovery.logic';
import {
  finalizeActiveSession,
  markSessionNeedsReview,
} from './session-finalize.service';
import {
  allowsActiveSessionsOnShiftClose,
  shiftCloseModeFromReason,
  type ShiftCloseMode,
} from '../shifts/shift-close-session.logic';
import {
  FALLBACK_CONFIG,
  clearSessionMem,
  getChairMem,
  livePowerWatts,
  upsertChairMem,
} from '../chairs/chair-runtime-cache';
import { getCachedMaxSessionSeconds, refreshMaxSessionSeconds } from '../chairs/session-max-duration';
import { shouldAttachOrphanSessionToShift } from '../shifts/shift-open-resolve.logic';

export { buildChairDisableBlockedMessage };

let lastRecoveryAtMs = 0;
const RECOVERY_MIN_INTERVAL_MS = 30_000;

/** Chairs that may need stale session recovery (enabled or disabled). */
function staleActiveChairWhere() {
  return {
    OR: [
      { status: { in: ['ACTIVE', 'MAYBE_FINISHED'] as ChairStatus[] }, currentSessionId: { not: null } },
      { sessions: { some: { status: 'ACTIVE' as SessionStatus } } },
    ],
  };
}

async function countOpenShifts(): Promise<number> {
  return prisma.shift.count({ where: { status: 'OPEN', endedAt: null } });
}

async function lastLowPowerEventMs(sessionId: string): Promise<number | null> {
  const ev = await prisma.chairEvent.findFirst({
    where: { sessionId, eventType: 'LOW_POWER_DETECTED' },
    orderBy: { createdAt: 'desc' },
    select: { createdAt: true },
  });
  return ev?.createdAt.getTime() ?? null;
}

function effectiveStopConfirmSeconds(raw: number): number {
  return env.SIMULATION_FAST_MODE ? 10 : raw;
}

async function buildCandidate(
  chair: {
    id: string;
    name: string;
    status: string;
    currentPowerWatts: number | null;
    maybeFinishedSince: Date | null;
    lastSyncedAt?: Date | null;
    detectionConfigs: Array<{ stopThresholdWatts: number; stopConfirmSeconds: number }>;
  },
  session: {
    id: string;
    status: string;
    startedAt: Date;
    shiftId: string | null;
    lowPowerDetectedAt: Date | null;
    anomalyType: string | null;
    minPowerWatts: number | null;
    maxPowerWatts: number | null;
    startPowerWatts: number | null;
  },
  shiftStatus: string | null,
  hasOpenShopShift: boolean,
  nowMs: number,
): Promise<StaleSessionCandidate> {
  const cfg = chair.detectionConfigs[0];
  const stopThreshold = cfg?.stopThresholdWatts ?? FALLBACK_CONFIG.stopThresholdWatts;
  const stopConfirm = effectiveStopConfirmSeconds(
    cfg?.stopConfirmSeconds ?? FALLBACK_CONFIG.stopConfirmSeconds,
  );
  const lastLow = await lastLowPowerEventMs(session.id);
  const mem = getChairMem(chair.id);
  const lastSyncedAtMs =
    mem?.lastSyncedAt?.getTime() ??
    chair.lastSyncedAt?.getTime() ??
    null;

  return {
    sessionId: session.id,
    chairId: chair.id,
    chairStatus: chair.status,
    sessionStatus: session.status,
    startedAtMs: session.startedAt.getTime(),
    maybeFinishedSinceMs: chair.maybeFinishedSince?.getTime() ?? null,
    lowPowerDetectedAtMs: session.lowPowerDetectedAt?.getTime() ?? null,
    lastLowPowerEventMs: lastLow,
    lastSyncedAtMs,
    currentPowerWatts: livePowerWatts(chair.id, chair.currentPowerWatts),
    stopThresholdWatts: stopThreshold,
    stopConfirmSeconds: stopConfirm,
    maxSessionSeconds: getCachedMaxSessionSeconds(),
    nowMs,
    shiftId: session.shiftId,
    shiftStatus,
    hasOpenShopShift,
  };
}

async function applyRecoveryDecision(
  chairName: string,
  session: {
    id: string;
    startedAt: Date;
    shiftId: string | null;
    anomalyType: string | null;
    minPowerWatts: number | null;
    maxPowerWatts: number | null;
    startPowerWatts: number | null;
  },
  chairId: string,
  decision: ReturnType<typeof evaluateStaleSessionRecovery>,
  endPowerWatts: number,
  recoveryReasonOverride?: string,
): Promise<boolean> {
  if (decision.action === 'none') return false;

  if (decision.action === 'mark_review') {
    await markSessionNeedsReview(session.id, chairId, decision.reason);
    const mem = getChairMem(chairId);
    if (mem) {
      mem.status = 'IDLE';
      mem.currentSessionId = null;
      mem.maybeFinishedSince = null;
      mem.session = null;
      upsertChairMem(mem);
    }
    return true;
  }

  const endedAt = new Date(decision.endedAtMs);
  await finalizeActiveSession({
    sessionId: session.id,
    chairId,
    chairName,
    startedAt: session.startedAt,
    endedAt,
    confirmedEndAt: endedAt,
    lowPowerDetectedAt: endedAt,
    endPowerWatts,
    minPowerWatts: session.minPowerWatts,
    maxPowerWatts: session.maxPowerWatts,
    avgPowerWatts: null,
    existingAnomalyType: session.anomalyType,
    recoveryReason: recoveryReasonOverride ?? decision.reason,
    skipCashSync: shouldSkipCashSyncOnSessionFinalize(session.shiftId),
  });

  const mem = getChairMem(chairId);
  if (mem) {
    mem.status = 'IDLE';
    mem.currentSessionId = null;
    mem.maybeFinishedSince = null;
    clearSessionMem(mem);
    upsertChairMem(mem);
  }
  return true;
}

const CHAIR_STALE_INCLUDE = {
  detectionConfigs: { where: { isActive: true }, take: 1 },
  sessions: {
    where: { status: 'ACTIVE' as const },
    take: 1,
    orderBy: { startedAt: 'desc' as const },
    include: { shift: { select: { status: true } } },
  },
} as const;

async function loadChairForStaleRecovery(chairId: string) {
  return prisma.chair.findUnique({
    where: { id: chairId },
    include: CHAIR_STALE_INCLUDE,
  });
}

/** Recover one chair's ACTIVE session if stale rules apply. Returns true if recovered. */
export async function recoverChairSession(
  chairId: string,
  opts?: { recoveryReasonOverride?: string },
): Promise<boolean> {
  const chair = await loadChairForStaleRecovery(chairId);
  if (!chair) return false;
  const session = chair.sessions[0];
  if (!session) return false;

  const openCount = await countOpenShifts();
  const nowMs = Date.now();
  const candidate = await buildCandidate(
    chair,
    session,
    session.shift?.status ?? null,
    openCount >= 1,
    nowMs,
  );
  const decision = evaluateStaleSessionRecovery(candidate);
  const power = livePowerWatts(chair.id, chair.currentPowerWatts) ?? session.minPowerWatts ?? 0;
  return applyRecoveryDecision(
    chair.name,
    session,
    chair.id,
    decision,
    power,
    opts?.recoveryReasonOverride,
  );
}

/**
 * Before disabling a chair: block real active massages, finalize stale recoverable sessions.
 */
export async function prepareChairForDisable(chairId: string): Promise<void> {
  const chair = await loadChairForStaleRecovery(chairId);
  if (!chair) return;

  const session = chair.sessions[0];
  if (!session) return;

  const cfg = chair.detectionConfigs[0];
  const stopThreshold = cfg?.stopThresholdWatts ?? FALLBACK_CONFIG.stopThresholdWatts;
  const currentPowerWatts = livePowerWatts(chair.id, chair.currentPowerWatts);

  if (
    isBlockingActiveSession({
      sessionStatus: session.status,
      chairStatus: chair.status,
      currentPowerWatts,
      stopThresholdWatts: stopThreshold,
    })
  ) {
    throw Object.assign(new Error(buildChairDisableBlockedMessage()), { status: 409 });
  }

  const openCount = await countOpenShifts();
  const nowMs = Date.now();
  const candidate = await buildCandidate(
    chair,
    session,
    session.shift?.status ?? null,
    openCount >= 1,
    nowMs,
  );
  const decision = evaluateStaleSessionRecovery(candidate);
  const power = currentPowerWatts ?? session.minPowerWatts ?? 0;

  if (decision.action === 'finalize') {
    await applyRecoveryDecision(
      chair.name,
      session,
      chair.id,
      decision,
      power,
      'CHAIR_DISABLE',
    );
  } else if (decision.action === 'mark_review') {
    await markSessionNeedsReview(session.id, chair.id, decision.reason);
    const mem = getChairMem(chairId);
    if (mem) {
      mem.status = 'IDLE';
      mem.currentSessionId = null;
      mem.maybeFinishedSince = null;
      mem.session = null;
      upsertChairMem(mem);
    }
  }

  const stillActive = await prisma.chairSession.findFirst({
    where: { chairId, status: 'ACTIVE' },
    select: { id: true },
  });
  if (stillActive) {
    throw Object.assign(new Error(buildChairDisableBlockedMessage()), { status: 409 });
  }
}

/** Scan all chairs with ACTIVE sessions and recover stale ones. */
export interface StaleRecoveryScanResult {
  /** Includes disabled chairs and candidates not yet recoverable. */
  candidateCount: number;
  recovered: number;
}

export async function scanStaleSessions(force = false): Promise<StaleRecoveryScanResult | null> {
  const nowMs = Date.now();
  if (!force && nowMs - lastRecoveryAtMs < RECOVERY_MIN_INTERVAL_MS) {
    return null;
  }
  lastRecoveryAtMs = nowMs;

  await refreshMaxSessionSeconds();

  const chairs = await prisma.chair.findMany({
    where: staleActiveChairWhere(),
    include: CHAIR_STALE_INCLUDE,
  });

  let recovered = 0;
  for (const chair of chairs) {
    if (await recoverChairSession(chair.id)) {
      recovered++;
    }
  }

  if (recovered > 0) {
    logger.info(`[stale-recovery] Recovered ${recovered} stale session(s)`);
  }
  return { candidateCount: chairs.length, recovered };
}

/** Preserve the public count-only API for boot, external trigger and shutdown. */
export async function runStaleSessionRecovery(force = false): Promise<number> {
  return (await scanStaleSessions(force))?.recovered ?? 0;
}

/**
 * When a shop shift opens, attach ACTIVE orphan sessions (shiftId null, typically
 * NO_OPEN_SHIFT) to that shift so cash/prime can attribute them. Keeps the
 * NO_OPEN_SHIFT anomaly for audit and adds ATTACHED_LATE.
 */
export async function attachOrphanSessionsToOpenShift(shiftId: string): Promise<number> {
  const orphans = await prisma.chairSession.findMany({
    where: { status: 'ACTIVE', shiftId: null },
    select: { id: true, anomalyType: true, chairId: true },
  });

  let attached = 0;
  for (const row of orphans) {
    if (
      !shouldAttachOrphanSessionToShift({
        sessionShiftId: null,
        sessionStatus: 'ACTIVE',
        openShiftId: shiftId,
      })
    ) {
      continue;
    }
    const anomalies = (row.anomalyType ?? '')
      .split(',')
      .map((a) => a.trim())
      .filter(Boolean);
    if (!anomalies.includes('NO_OPEN_SHIFT')) anomalies.push('NO_OPEN_SHIFT');
    if (!anomalies.includes('ATTACHED_LATE')) anomalies.push('ATTACHED_LATE');

    await prisma.$transaction(async (tx) => {
      await tx.chairSession.update({
        where: { id: row.id },
        data: {
          shiftId,
          anomalyType: anomalies.join(','),
        },
        select: { id: true },
      });
      await tx.chairEvent.create({
        data: {
          chairId: row.chairId,
          sessionId: row.id,
          eventType: 'SESSION_ATTACHED_TO_SHIFT',
          message: `Attached orphan session to shift ${shiftId.slice(-8)}`,
        },
        select: { id: true },
      });
    });

    const mem = getChairMem(row.chairId);
    if (mem?.session?.id === row.id) {
      mem.session.anomalyType = anomalies.join(',');
      upsertChairMem(mem);
    }
    attached++;
  }

  if (attached > 0) {
    logger.info(
      `[stale-recovery] Attached ${attached} orphan session(s) to shift ${shiftId.slice(-8)}`,
    );
  }
  return attached;
}

/** Finalize MAYBE_FINISHED + low-power sessions tied to a shift before close. */
export async function finalizeRecoverableSessionsForShift(shiftId: string): Promise<number> {
  const openCount = await countOpenShifts();
  const hasOpenShopShift = openCount >= 1;
  const nowMs = Date.now();

  const sessions = await prisma.chairSession.findMany({
    where: { shiftId, status: 'ACTIVE' },
    include: {
      chair: {
        include: { detectionConfigs: { where: { isActive: true }, take: 1 } },
      },
    },
  });

  let finalized = 0;
  for (const session of sessions) {
    const chair = session.chair;
    const candidate = await buildCandidate(
      chair,
      session,
      'OPEN',
      hasOpenShopShift,
      nowMs,
    );
    const decision = evaluateStaleSessionRecovery(candidate);
    if (decision.action !== 'finalize') continue;
    const power = livePowerWatts(chair.id, chair.currentPowerWatts) ?? session.minPowerWatts ?? 0;
    if (await applyRecoveryDecision(chair.name, session, chair.id, decision, power)) {
      finalized++;
    }
  }
  return finalized;
}

export type ShiftCloseSessionAssessment = {
  blockingCount: number;
  blockingSessionIds: string[];
};

/** After recoverable finalizations, count sessions that still block manual close. */
export async function assessShiftCloseSessions(
  shiftId: string,
): Promise<ShiftCloseSessionAssessment> {
  const sessions = await prisma.chairSession.findMany({
    where: { shiftId, status: 'ACTIVE' },
    select: {
      id: true,
      chair: {
        select: {
          id: true,
          status: true,
          currentPowerWatts: true,
          detectionConfigs: {
            where: { isActive: true },
            take: 1,
            select: { stopThresholdWatts: true },
          },
        },
      },
    },
  });

  const blockingSessionIds: string[] = [];
  for (const s of sessions) {
    const stopThreshold =
      s.chair.detectionConfigs[0]?.stopThresholdWatts ?? FALLBACK_CONFIG.stopThresholdWatts;
    if (
      isBlockingActiveSession({
        sessionStatus: 'ACTIVE',
        chairStatus: s.chair.status,
        currentPowerWatts: livePowerWatts(s.chair.id, s.chair.currentPowerWatts),
        stopThresholdWatts: stopThreshold,
      })
    ) {
      blockingSessionIds.push(s.id);
    }
  }

  return { blockingCount: blockingSessionIds.length, blockingSessionIds };
}

export async function prepareShiftForClose(shiftId: string): Promise<ShiftCloseSessionAssessment> {
  await finalizeRecoverableSessionsForShift(shiftId);
  return assessShiftCloseSessions(shiftId);
}

export function buildShiftCloseBlockedMessage(count: number): string {
  return `Impossible de terminer le shift : ${count} session(s) sont encore en cours.`;
}

/** For auto/manual close: finalize recoverable; block only in DAILY_OR_STALE mode. */
export async function canAutoCloseShift(
  shiftId: string,
  opts?: { reason?: string; closeMode?: ShiftCloseMode },
): Promise<boolean> {
  const mode = opts?.closeMode ?? shiftCloseModeFromReason(opts?.reason);

  await finalizeRecoverableSessionsForShift(shiftId);

  if (allowsActiveSessionsOnShiftClose(mode)) {
    return true;
  }

  const assessment = await assessShiftCloseSessions(shiftId);
  if (assessment.blockingCount > 0) {
    logger.warn(
      `[shift] Auto-close blocked for ${shiftId}: ${assessment.blockingCount} active session(s) ` +
        `(ids=[${assessment.blockingSessionIds.map((id) => id.slice(-8)).join(', ')}]) mode=${mode}`,
    );
    return false;
  }
  return true;
}
