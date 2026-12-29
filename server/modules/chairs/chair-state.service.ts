import type { ChairStatus } from '@prisma/client';
import { prisma } from '../../prisma';
import { env } from '../../config/env';
import { logger } from '../../utils/logger';
import { shiftService } from '../shifts/shift.service';
import { shouldBlockFinancialSessionCreation } from '../shifts/shift-open-resolve.logic';
import { finalizeActiveSession } from '../sessions/session-finalize.service';
import { decideOfflineReconnect } from '../sessions/offline-reconnect.logic';
import { resolveStartAfterPollerGap } from '../sessions/late-detection.logic';
import { usageMetrics } from '../../utils/usage-metrics';
import { isValidPowerReading, type PowerReading, type ValidPowerReading } from './chair.types';
import {
  decideTransition,
  powerChanged,
  type TransitionKind,
} from './chair-state.logic';
import {
  shouldClearStartBlock,
  shouldSuppressBusinessTransition,
  startBlockReasonFromShiftAnomaly,
} from './chair-no-shift-block.logic';
import {
  decideMaybeFinishedTransition,
  DEFAULT_STOP_CANCEL_SECONDS,
  resolveSessionStartedAt,
  shouldForceEndForMaxDuration,
  shouldRecordBlockedEpisodeOnPowerDrop,
} from './session-timing.logic';
import {
  getCachedMaxSessionSeconds,
  refreshMaxSessionSeconds,
} from './session-max-duration';
import {
  bindSessionMem,
  clearSessionMem,
  getChairMem,
  hydrateRuntimeCache,
  isRuntimeHydrated,
  sampleSessionPower,
  upsertChairMem,
  type ChairMem,
  type DetectionConfigMem,
} from './chair-runtime-cache';

interface EffectiveConfig extends DetectionConfigMem {
  effectiveStartConfirmSeconds: number;
  effectiveStopConfirmSeconds: number;
  effectiveStopCancelSeconds: number;
}

function toEffective(cfg: DetectionConfigMem): EffectiveConfig {
  return {
    ...cfg,
    effectiveStartConfirmSeconds: env.SIMULATION_FAST_MODE ? 5 : cfg.startConfirmSeconds,
    effectiveStopConfirmSeconds: env.SIMULATION_FAST_MODE ? 10 : cfg.stopConfirmSeconds,
    effectiveStopCancelSeconds: env.SIMULATION_FAST_MODE
      ? 5
      : Math.max(cfg.startConfirmSeconds, DEFAULT_STOP_CANCEL_SECONDS),
  };
}

function mergeAnomalyInline(existing: string | null, added: string | null): string | null {
  if (!existing && !added) return null;
  if (!existing) return added;
  if (!added) return existing;
  const parts = existing.split(',');
  for (const part of added.split(',')) {
    if (!parts.includes(part)) parts.push(part);
  }
  return parts.join(',');
}

/** Test/observability: last tick DB write count (0 = memory-only tick). */
let lastTickDbWrites = 0;
export function getLastTickDbWrites(): number {
  return lastTickDbWrites;
}

export class ChairStateService {
  /**
   * Process one Shelly reading for a chair.
   * Uses in-memory state; writes DB only on real business transitions
   * (or when live fields must be marked dirty for periodic flush).
   */
  async processChairReading(chairId: string, reading: PowerReading): Promise<TransitionKind> {
    lastTickDbWrites = 0;
    const now = reading.recordedAt ?? new Date();

    if (!isRuntimeHydrated()) {
      await hydrateRuntimeCache();
      usageMetrics.incr('dbReads');
      void refreshMaxSessionSeconds(true);
    }

    let chair = getChairMem(chairId);
    if (!chair) {
      // Chair may have been enabled after hydrate — one-shot load
      usageMetrics.incr('dbReads');
      lastTickDbWrites += 1; // count as DB access
      const row = await prisma.chair.findUnique({
        where: { id: chairId },
        include: {
          detectionConfigs: { where: { isActive: true }, take: 1 },
          sessions: { where: { status: 'ACTIVE' }, take: 1, orderBy: { startedAt: 'desc' } },
        },
      });
      if (!row || !row.isEnabled) {
        logger.warn(`[state-machine] Chair ${chairId} not found or disabled`);
        return 'NONE';
      }
      // Re-hydrate all to stay consistent
      await hydrateRuntimeCache();
      chair = getChairMem(chairId);
      if (!chair) return 'NONE';
    }

    if (!chair.isEnabled) return 'NONE';
    if (chair.status === 'MAINTENANCE' || chair.status === 'ERROR') return 'NONE';

    // Invalid or absent telemetry is never an idle sample. Keep business state
    // through the outage, and correct existing contradictory offline flags too.
    if (!isValidPowerReading(reading)) {
      if (chair.status !== 'OFFLINE') {
        await this._handleOffline(chair, now);
        return 'OFFLINE';
      }
      if (chair.isOnline || chair.currentPowerWatts !== null) {
        chair.isOnline = false;
        chair.currentPowerWatts = null;
        chair.dirtyLive = true;
        upsertChairMem(chair);
      }
      return 'NONE';
    }

    const previousValidAt = chair.lastOnlineAt ?? reading.lastPollSuccessAt ?? null;
    const effective = toEffective(chair.config);

    // Blocked start episode (self-start, no valid shift) — memory-only ticks until power drop or shift open.
    if (chair.startBlockReason != null && chair.status !== 'OFFLINE' && reading.isOnline) {
      if (shouldClearStartBlock(
        chair.startBlockReason,
        reading.powerWatts,
        effective.startThresholdWatts,
      )) {
        // Power dropped while blocked: optionally record the massage that ran without a shift.
        const record = shouldRecordBlockedEpisodeOnPowerDrop({
          pendingDetectedStartAtMs: chair.pendingDetectedStartAt?.getTime() ?? null,
          powerWatts: reading.powerWatts,
          startThresholdWatts: effective.startThresholdWatts,
          minimumBillableSeconds: 180,
          nowMs: now.getTime(),
        });
        chair.startBlockReason = null;
        if (record.record) {
          await this._recordOrphanBlockedSession(chair, record.startedAtMs, record.endedAtMs, reading.powerWatts);
          upsertChairMem(chair);
          return 'MAYBE_FINISHED_TO_IDLE';
        }
        chair.pendingDetectedStartAt = null;
      } else if (shouldSuppressBusinessTransition(
        chair.startBlockReason,
        reading.powerWatts,
        effective.startThresholdWatts,
      )) {
        chair.isOnline = true;
        chair.lastSyncedAt = now;
        chair.lastOnlineAt = now;
        if (
          powerChanged(chair.currentPowerWatts, reading.powerWatts) ||
          (reading.relayIsOn !== undefined && reading.relayIsOn !== chair.relayIsOn)
        ) {
          chair.currentPowerWatts = reading.powerWatts;
          if (reading.relayIsOn !== undefined) chair.relayIsOn = reading.relayIsOn;
          chair.dirtyLive = true;
        }
        upsertChairMem(chair);
        return 'POWER_SAMPLE_ONLY';
      }
    }

    // Max-duration safety net — ends flapping / stuck ACTIVE sessions.
    if (
      (chair.status === 'ACTIVE' || chair.status === 'MAYBE_FINISHED') &&
      chair.session != null &&
      reading.isOnline
    ) {
      const forced = shouldForceEndForMaxDuration({
        startedAtMs: chair.session.startedAt.getTime(),
        nowMs: now.getTime(),
        maxSessionSeconds: getCachedMaxSessionSeconds(),
      });
      if (forced.force) {
        chair.isOnline = true;
        chair.lastSyncedAt = now;
        chair.lastOnlineAt = now;
        chair.currentPowerWatts = reading.powerWatts;
        sampleSessionPower(chair, reading.powerWatts);
        await this._endSession(chair, reading.powerWatts, now, {
          endedAt: new Date(forced.endedAtMs),
          recoveryReason: 'MAX_DURATION_EXCEEDED',
        });
        upsertChairMem(chair);
        return 'MAYBE_FINISHED_TO_IDLE';
      }
    }

    let kind: TransitionKind;
    if (chair.status === 'MAYBE_FINISHED' && reading.isOnline && chair.maybeFinishedSince) {
      const finish = decideMaybeFinishedTransition({
        powerWatts: reading.powerWatts,
        stopThresholdWatts: effective.stopThresholdWatts,
        stopConfirmSeconds: effective.effectiveStopConfirmSeconds,
        stopCancelSeconds: effective.effectiveStopCancelSeconds,
        maybeFinishedSinceMs: chair.maybeFinishedSince.getTime(),
        powerRecoveredSinceMs: chair.powerRecoveredSince?.getTime() ?? null,
        nowMs: now.getTime(),
      });
      if (finish === 'TRACK_RECOVERY') {
        chair.powerRecoveredSince = now;
        kind = 'NONE';
      } else if (finish === 'CLEAR_RECOVERY') {
        chair.powerRecoveredSince = null;
        kind = 'NONE';
      } else if (finish === 'MAYBE_FINISHED_TO_ACTIVE') {
        kind = 'MAYBE_FINISHED_TO_ACTIVE';
      } else if (finish === 'MAYBE_FINISHED_TO_IDLE') {
        kind = 'MAYBE_FINISHED_TO_IDLE';
      } else {
        kind = 'NONE';
      }
    } else {
      kind = decideTransition({
        status: chair.status,
        powerWatts: reading.powerWatts,
        isOnline: reading.isOnline,
        startThresholdWatts: effective.startThresholdWatts,
        stopThresholdWatts: effective.stopThresholdWatts,
        startConfirmSeconds: effective.effectiveStartConfirmSeconds,
        stopConfirmSeconds: effective.effectiveStopConfirmSeconds,
        maybeActiveSinceMs: chair.maybeActiveSince?.getTime() ?? null,
        maybeFinishedSinceMs: chair.maybeFinishedSince?.getTime() ?? null,
        nowMs: now.getTime(),
      });
    }

    // ── Offline ──────────────────────────────────────────────────────────────
    if (kind === 'OFFLINE') {
      await this._handleOffline(chair, now);
      return kind;
    }
    if (kind === 'ONLINE_RECOVERY') {
      const outageSince = chair.offlineSince;
      const preGapStart = chair.statusBeforeOffline === 'MAYBE_ACTIVE' ? chair.maybeActiveSince : null;
      const hasGap = outageSince != null && now.getTime() - outageSince.getTime() >= effective.effectiveStartConfirmSeconds * 1000;
      await this._handleOnlineRecovery(chair, reading, effective, now);
      // A fresh start must remember the last per-chair observation before the gap,
      // not the successful batch immediately before confirmation.
      if (chair.status === 'IDLE') {
        chair.lastValidBeforeStartAt = previousValidAt;
        chair.startAfterDataGap = hasGap || preGapStart != null;
        if (preGapStart && reading.powerWatts >= effective.startThresholdWatts) chair.pendingDetectedStartAt = preGapStart;
      }
      return this.processChairReading(chairId, reading);
    }

    // Update in-memory live fields (no DB yet)
    const liveChanged =
      powerChanged(chair.currentPowerWatts, reading.powerWatts) ||
      chair.isOnline !== true ||
      (reading.relayIsOn !== undefined && reading.relayIsOn !== chair.relayIsOn);

    chair.isOnline = true;
    chair.lastSyncedAt = now;
    chair.lastOnlineAt = now;
    if (liveChanged) {
      chair.currentPowerWatts = reading.powerWatts;
      if (reading.relayIsOn !== undefined) chair.relayIsOn = reading.relayIsOn;
      chair.dirtyLive = true;
    }

    // Active session: aggregate power in memory only
    if (chair.status === 'ACTIVE' || chair.status === 'MAYBE_FINISHED') {
      sampleSessionPower(chair, reading.powerWatts);
    }

    if (kind === 'NONE' || kind === 'POWER_SAMPLE_ONLY') {
      if (chair.status === 'IDLE' && reading.powerWatts < effective.startThresholdWatts) {
        chair.lastValidBeforeStartAt = null;
        chair.startAfterDataGap = false;
        if (chair.startBlockReason == null) chair.pendingDetectedStartAt = null;
      }
      // No business transition — zero DB writes this tick
      upsertChairMem(chair);
      return kind;
    }

    // Real transition → DB write
    usageMetrics.incr('stateTransitions');
    switch (kind) {
      case 'IDLE_TO_MAYBE_ACTIVE':
        if (!chair.startAfterDataGap) chair.lastValidBeforeStartAt = previousValidAt;
        await this._idleToMaybeActive(chair, reading.powerWatts, now);
        break;
      case 'MAYBE_ACTIVE_TO_IDLE':
        chair.lastValidBeforeStartAt = null;
        chair.startAfterDataGap = false;
        await this._maybeActiveToIdle(chair, reading.powerWatts, now);
        break;
      case 'MAYBE_ACTIVE_TO_ACTIVE':
        await this._startSession(chair, reading.powerWatts, effective, now, reading);
        break;
      case 'ACTIVE_TO_MAYBE_FINISHED':
        await this._activeToMaybeFinished(chair, reading.powerWatts, now);
        break;
      case 'MAYBE_FINISHED_TO_ACTIVE':
        await this._maybeFinishedToActive(chair, reading.powerWatts, now);
        break;
      case 'MAYBE_FINISHED_TO_IDLE':
        await this._endSession(chair, reading.powerWatts, now);
        break;
      default:
        break;
    }

    upsertChairMem(chair);
    return kind;
  }

  // ── Transitions ────────────────────────────────────────────────────────────

  private async _idleToMaybeActive(chair: ChairMem, powerWatts: number, now: Date): Promise<void> {
    chair.status = 'MAYBE_ACTIVE';
    chair.maybeActiveSince = now;
    chair.stateChangedAt = now;
    chair.dirtyLive = false; // status write covers live fields
    lastTickDbWrites += 2;
    usageMetrics.incr('dbWrites', 2);
    await prisma.chair.update({
      where: { id: chair.id },
      data: {
        status: 'MAYBE_ACTIVE',
        maybeActiveSince: now,
        stateChangedAt: now,
        currentPowerWatts: powerWatts,
        isOnline: true,
        lastSyncedAt: now,
        lastOnlineAt: now,
      },
      select: { id: true },
    });
    await this._event(chair.id, null, 'START_DETECTED', 'IDLE', 'MAYBE_ACTIVE', powerWatts, null, now);
    logger.info(`[state-machine] ${chair.name}: IDLE → MAYBE_ACTIVE (${powerWatts.toFixed(1)}W)`);
  }

  private async _maybeActiveToIdle(chair: ChairMem, powerWatts: number, now: Date): Promise<void> {
    chair.status = 'IDLE';
    chair.maybeActiveSince = null;
    chair.stateChangedAt = now;
    lastTickDbWrites += 2;
    usageMetrics.incr('dbWrites', 2);
    await prisma.chair.update({
      where: { id: chair.id },
      data: {
        status: 'IDLE',
        maybeActiveSince: null,
        stateChangedAt: now,
        currentPowerWatts: powerWatts,
        isOnline: true,
        lastSyncedAt: now,
      },
      select: { id: true },
    });
    await this._event(chair.id, null, 'START_CANCELLED', 'MAYBE_ACTIVE', 'IDLE', powerWatts, null, now);
    logger.info(`[state-machine] ${chair.name}: MAYBE_ACTIVE → IDLE (power dropped ${powerWatts.toFixed(1)}W)`);
  }

  private async _activeToMaybeFinished(chair: ChairMem, powerWatts: number, now: Date): Promise<void> {
    const session = chair.session;
    if (!session) {
      logger.warn(`[state-machine] ${chair.name}: ACTIVE but no session — recovering to IDLE`);
      chair.status = 'IDLE';
      chair.currentSessionId = null;
      chair.stateChangedAt = now;
      lastTickDbWrites += 1;
      usageMetrics.incr('dbWrites');
      await prisma.chair.update({
        where: { id: chair.id },
        data: { status: 'IDLE', currentSessionId: null, stateChangedAt: now },
        select: { id: true },
      });
      return;
    }

    const newMin = Math.min(session.power.min ?? powerWatts, powerWatts);
    const newMax = Math.max(session.power.max ?? powerWatts, powerWatts);
    session.power.min = newMin;
    session.power.max = newMax;
    session.dirtyMetrics = false;

    chair.status = 'MAYBE_FINISHED';
    chair.maybeFinishedSince = now;
    chair.powerRecoveredSince = null;
    chair.stateChangedAt = now;

    lastTickDbWrites += 3;
    usageMetrics.incr('dbWrites', 3);
    await prisma.$transaction(async (tx) => {
      await tx.chairSession.update({
        where: { id: session.id },
        data: {
          minPowerWatts: newMin,
          maxPowerWatts: newMax,
          // Persist end-candidate immediately so crash/night-stop recovery
          // can finalize at this instant instead of inventing "now".
          lowPowerDetectedAt: now,
        },
        select: { id: true },
      });
      await tx.chair.update({
        where: { id: chair.id },
        data: {
          status: 'MAYBE_FINISHED',
          maybeFinishedSince: now,
          stateChangedAt: now,
          currentPowerWatts: powerWatts,
          isOnline: true,
          lastSyncedAt: now,
        },
        select: { id: true },
      });
      await tx.chairEvent.create({
        data: {
          chairId: chair.id,
          sessionId: session.id,
          eventType: 'LOW_POWER_DETECTED',
          fromStatus: 'ACTIVE',
          toStatus: 'MAYBE_FINISHED',
          powerWatts,
          createdAt: now,
        },
        select: { id: true },
      });
    });
    logger.info(
      `[state-machine] ${chair.name}: ACTIVE → MAYBE_FINISHED (${powerWatts.toFixed(1)}W)`,
    );
  }

  private async _maybeFinishedToActive(chair: ChairMem, powerWatts: number, now: Date): Promise<void> {
    const sessionId = chair.session?.id ?? null;
    chair.status = 'ACTIVE';
    chair.maybeFinishedSince = null;
    chair.powerRecoveredSince = null;
    chair.stateChangedAt = now;
    lastTickDbWrites += 3;
    usageMetrics.incr('dbWrites', 3);
    await prisma.$transaction(async (tx) => {
      if (sessionId) {
        await tx.chairSession.update({
          where: { id: sessionId },
          data: { lowPowerDetectedAt: null },
          select: { id: true },
        });
      }
      await tx.chair.update({
        where: { id: chair.id },
        data: {
          status: 'ACTIVE',
          maybeFinishedSince: null,
          stateChangedAt: now,
          currentPowerWatts: powerWatts,
          isOnline: true,
          lastSyncedAt: now,
        },
        select: { id: true },
      });
      await tx.chairEvent.create({
        data: {
          chairId: chair.id,
          sessionId,
          eventType: 'POWER_RECOVERED',
          fromStatus: 'MAYBE_FINISHED',
          toStatus: 'ACTIVE',
          powerWatts,
          createdAt: now,
        },
        select: { id: true },
      });
    });
    logger.info(`[state-machine] ${chair.name}: MAYBE_FINISHED → ACTIVE (recovered ${powerWatts.toFixed(1)}W)`);
  }

  private async _startSession(
    chair: ChairMem,
    powerWatts: number,
    cfg: EffectiveConfig,
    now: Date,
    reading?: ValidPowerReading,
  ): Promise<void> {
    const maybeActiveSince = chair.maybeActiveSince!;
    // Use the predecessor captured at the first detection, not the confirmation tick.
    const lastPollBeforeDetectMs = chair.lastValidBeforeStartAt?.getTime() ?? null;

    usageMetrics.incr('dbReads');
    lastTickDbWrites += 1;
    const existing = await prisma.chairSession.findFirst({
      where: { chairId: chair.id, status: 'ACTIVE' },
      select: {
        id: true,
        startedAt: true,
        anomalyType: true,
        minPowerWatts: true,
        maxPowerWatts: true,
        startPowerWatts: true,
      },
    });
    if (existing) {
      logger.warn(`[state-machine] ${chair.name}: active session already exists — correcting chair state`);
      chair.status = 'ACTIVE';
      chair.currentSessionId = existing.id;
      chair.maybeActiveSince = null;
      chair.stateChangedAt = now;
      bindSessionMem(chair, {
        id: existing.id,
        startedAt: existing.startedAt,
        anomalyType: existing.anomalyType,
        startPower: existing.startPowerWatts ?? powerWatts,
      });
      lastTickDbWrites += 1;
      usageMetrics.incr('dbWrites');
      await prisma.chair.update({
        where: { id: chair.id },
        data: {
          status: 'ACTIVE',
          currentSessionId: existing.id,
          maybeActiveSince: null,
          stateChangedAt: now,
        },
        select: { id: true },
      });
      return;
    }

    usageMetrics.incr('dbReads');
    lastTickDbWrites += 1;
    const { shiftId: resolvedShiftId, anomalyType: shiftAnomaly } =
      await shiftService.resolveOpenShiftForSession();
    const shiftResolved = { shiftId: resolvedShiftId, anomalyType: shiftAnomaly };

    if (shouldBlockFinancialSessionCreation(env.SELF_START_SHIFT_ENABLED, shiftResolved)) {
      // Preserve the first detection so a later shift-open does not rebase startedAt.
      chair.pendingDetectedStartAt = chair.pendingDetectedStartAt ?? maybeActiveSince;
      chair.status = 'IDLE';
      chair.maybeActiveSince = null;
      chair.startBlockReason = startBlockReasonFromShiftAnomaly(shiftAnomaly);
      chair.stateChangedAt = now;
      lastTickDbWrites += 2;
      usageMetrics.incr('dbWrites', 2);
      await prisma.chair.update({
        where: { id: chair.id },
        data: {
          status: 'IDLE',
          maybeActiveSince: null,
          stateChangedAt: now,
          currentPowerWatts: powerWatts,
          isOnline: true,
          lastSyncedAt: now,
        },
        select: { id: true },
      });
      const msg =
        shiftAnomaly === 'MULTIPLE_OPEN_SHIFTS'
          ? 'Session détectée mais plusieurs shifts ouverts'
          : 'Session détectée mais aucun shift actif';
      await this._event(
        chair.id,
        null,
        'SESSION_BLOCKED_NO_SHIFT',
        'MAYBE_ACTIVE',
        'IDLE',
        powerWatts,
        msg,
        now,
      );
      logger.warn(
        `[state-machine] ${chair.name}: start blocked — ${msg} ` +
          `(pendingStart=${chair.pendingDetectedStartAt?.toISOString() ?? 'none'})`,
      );
      return;
    }

    let anomalyType: string | null = shiftAnomaly;
    let startedAtMs = resolveSessionStartedAt({
      pendingDetectedStartAtMs: chair.pendingDetectedStartAt?.getTime() ?? null,
      maybeActiveSinceMs: maybeActiveSince.getTime(),
      confirmedAtMs: now.getTime(),
    });

    const late = resolveStartAfterPollerGap({
      detectedAtMs: startedAtMs,
      confirmedAtMs: now.getTime(),
      lastPollSuccessBeforeDetectMs: lastPollBeforeDetectMs,
      expectedIntervalMs: env.SHELLY_POLL_INTERVAL_MS,
      aenergy: reading?.aenergy ?? null,
      runningThresholdWatts: cfg.startThresholdWatts,
    });
    // A known blind interval is uncertain even when below the generic 60s gap
    // threshold; never invent a start earlier than the observed high sample.
    if (chair.startAfterDataGap && !late.anomalyType) {
      anomalyType = mergeAnomalyInline(anomalyType, 'LATE_DETECTION');
    }
    if (late.anomalyType) {
      startedAtMs = late.startedAtMs;
      anomalyType = mergeAnomalyInline(anomalyType, late.anomalyType);
      logger.warn(
        `[state-machine] ${chair.name}: ${late.anomalyType} ` +
          `(gap=${late.gapMs != null ? Math.round(late.gapMs / 1000) + 's' : '?'})`,
      );
    }

    const startedAt = new Date(startedAtMs);
    chair.pendingDetectedStartAt = null;

    lastTickDbWrites += 4;
    usageMetrics.incr('dbWrites', 4);
    const session = await prisma.$transaction(async (tx) => {
      const s = await tx.chairSession.create({
        data: {
          chairId: chair.id,
          // shiftId set once at start — never updated on finalize/recovery/plan-change.
          shiftId: resolvedShiftId ?? null,
          status: 'ACTIVE',
          detectedStartAt: startedAt,
          confirmedStartAt: now,
          startedAt,
          startPowerWatts: powerWatts,
          minPowerWatts: powerWatts,
          maxPowerWatts: powerWatts,
          avgPowerWatts: powerWatts,
          detectionConfigId: cfg.id !== 'fallback' ? cfg.id : null,
          detectionSnapshot: {
            startThresholdWatts: cfg.startThresholdWatts,
            stopThresholdWatts: cfg.stopThresholdWatts,
            startConfirmSeconds: cfg.startConfirmSeconds,
            stopConfirmSeconds: cfg.stopConfirmSeconds,
            activationDelaySeconds: cfg.activationDelaySeconds,
            baselinePowerWatts: cfg.baselinePowerWatts,
            fastModeApplied: env.SIMULATION_FAST_MODE,
          },
          anomalyType,
        },
        select: { id: true, startedAt: true, anomalyType: true },
      });
      await tx.chair.update({
        where: { id: chair.id },
        data: {
          status: 'ACTIVE',
          currentSessionId: s.id,
          maybeActiveSince: null,
          stateChangedAt: now,
          currentPowerWatts: powerWatts,
          isOnline: true,
          lastSyncedAt: now,
        },
        select: { id: true },
      });
      await tx.chairEvent.create({
        data: {
          chairId: chair.id,
          eventType: 'START_CONFIRMED',
          fromStatus: 'MAYBE_ACTIVE',
          toStatus: 'ACTIVE',
          powerWatts,
          createdAt: now,
        },
        select: { id: true },
      });
      await tx.chairEvent.create({
        data: {
          chairId: chair.id,
          sessionId: s.id,
          eventType: 'SESSION_STARTED',
          toStatus: 'ACTIVE',
          powerWatts,
          message:
            anomalyType === 'NO_OPEN_SHIFT'
              ? 'Started with no open shift'
              : anomalyType === 'MULTIPLE_OPEN_SHIFTS'
                ? 'Started with multiple open shifts (invalid)'
                : null,
          createdAt: now,
        },
        select: { id: true },
      });
      return s;
    });

    chair.status = 'ACTIVE';
    chair.maybeActiveSince = null;
    chair.lastValidBeforeStartAt = null;
    chair.startAfterDataGap = false;
    chair.stateChangedAt = now;
    bindSessionMem(chair, {
      id: session.id,
      startedAt: session.startedAt,
      anomalyType: session.anomalyType,
      startPower: powerWatts,
    });

    if (anomalyType === 'NO_OPEN_SHIFT') {
      logger.warn(`[state-machine] ${chair.name}: session ${session.id.slice(-8)} started — NO_OPEN_SHIFT`);
    } else if (anomalyType === 'MULTIPLE_OPEN_SHIFTS') {
      logger.error(`[state-machine] ${chair.name}: session ${session.id.slice(-8)} started — MULTIPLE_OPEN_SHIFTS`);
    } else {
      logger.info(`[state-machine] ${chair.name}: session ${session.id.slice(-8)} STARTED`);
    }
  }

  private async _endSession(
    chair: ChairMem,
    powerWatts: number,
    now: Date,
    opts?: { endedAt?: Date; recoveryReason?: string },
  ): Promise<void> {
    let session = chair.session;
    if (!session) {
      usageMetrics.incr('dbReads');
      lastTickDbWrites += 1;
      const dbSession = await prisma.chairSession.findFirst({
        where: {
          chairId: chair.id,
          status: 'ACTIVE',
          ...(chair.currentSessionId ? { id: chair.currentSessionId } : {}),
        },
        orderBy: { startedAt: 'desc' },
        select: {
          id: true,
          startedAt: true,
          anomalyType: true,
          minPowerWatts: true,
          maxPowerWatts: true,
          startPowerWatts: true,
          lowPowerDetectedAt: true,
        },
      });
      if (!dbSession) {
        logger.warn(
          `[state-machine] ${chair.name}: MAYBE_FINISHED but no session — resetting chair to IDLE`,
        );
        chair.status = 'IDLE';
        chair.currentSessionId = null;
        chair.maybeFinishedSince = null;
        chair.stateChangedAt = now;
        lastTickDbWrites += 1;
        usageMetrics.incr('dbWrites');
        await prisma.chair.update({
          where: { id: chair.id },
          data: {
            status: 'IDLE',
            currentSessionId: null,
            maybeFinishedSince: null,
            stateChangedAt: now,
          },
          select: { id: true },
        });
        return;
      }
      bindSessionMem(chair, {
        id: dbSession.id,
        startedAt: dbSession.startedAt,
        anomalyType: dbSession.anomalyType,
        startPower: dbSession.startPowerWatts ?? dbSession.minPowerWatts ?? powerWatts,
      });
      session = chair.session!;
    }

    const maybeFinishedSince = chair.maybeFinishedSince ?? now;
    const endedAt = opts?.endedAt ?? maybeFinishedSince;
    const avg =
      session.power.count > 0
        ? Math.round((session.power.sum / session.power.count) * 100) / 100
        : powerWatts;

    lastTickDbWrites += 4;
    usageMetrics.incr('dbWrites', 4);
    await finalizeActiveSession({
      sessionId: session.id,
      chairId: chair.id,
      chairName: chair.name,
      startedAt: session.startedAt,
      endedAt,
      confirmedEndAt: now,
      lowPowerDetectedAt: maybeFinishedSince,
      endPowerWatts: powerWatts,
      minPowerWatts: session.power.min,
      maxPowerWatts: session.power.max,
      avgPowerWatts: avg,
      existingAnomalyType: session.anomalyType,
      recoveryReason: opts?.recoveryReason ?? null,
    });

    chair.status = 'IDLE';
    chair.maybeFinishedSince = null;
    chair.maybeActiveSince = null;
    chair.powerRecoveredSince = null;
    chair.pendingDetectedStartAt = null;
    chair.stateChangedAt = now;
    clearSessionMem(chair);
  }

  /** Massage ran while self-start blocked (no shift); record as NO_OPEN_SHIFT orphan. */
  private async _recordOrphanBlockedSession(
    chair: ChairMem,
    startedAtMs: number,
    endedAtMs: number,
    endPowerWatts: number,
  ): Promise<void> {
    const startedAt = new Date(startedAtMs);
    const endedAt = new Date(endedAtMs);
    lastTickDbWrites += 3;
    usageMetrics.incr('dbWrites', 3);
    const created = await prisma.chairSession.create({
      data: {
        chairId: chair.id,
        shiftId: null,
        status: 'ACTIVE',
        detectedStartAt: startedAt,
        confirmedStartAt: startedAt,
        startedAt,
        startPowerWatts: endPowerWatts,
        minPowerWatts: endPowerWatts,
        maxPowerWatts: endPowerWatts,
        anomalyType: chair.startAfterDataGap ? 'NO_OPEN_SHIFT,LATE_DETECTION' : 'NO_OPEN_SHIFT',
        lowPowerDetectedAt: endedAt,
      },
      select: { id: true, startedAt: true, anomalyType: true },
    });
    await finalizeActiveSession({
      sessionId: created.id,
      chairId: chair.id,
      chairName: chair.name,
      startedAt: created.startedAt,
      endedAt,
      confirmedEndAt: endedAt,
      lowPowerDetectedAt: endedAt,
      endPowerWatts,
      minPowerWatts: endPowerWatts,
      maxPowerWatts: endPowerWatts,
      avgPowerWatts: endPowerWatts,
      existingAnomalyType: created.anomalyType,
      recoveryReason: 'BLOCKED_EPISODE_COMPLETED',
      skipCashSync: true,
    });
    chair.pendingDetectedStartAt = null;
    chair.startAfterDataGap = false;
    chair.lastValidBeforeStartAt = null;
    chair.status = 'IDLE';
    chair.maybeActiveSince = null;
    chair.maybeFinishedSince = null;
    chair.currentSessionId = null;
    clearSessionMem(chair);
    logger.info(
      `[state-machine] ${chair.name}: recorded blocked episode as NO_OPEN_SHIFT ` +
        `(${Math.floor((endedAtMs - startedAtMs) / 1000)}s)`,
    );
  }

  private async _handleOffline(chair: ChairMem, now: Date): Promise<void> {
    const prev = chair.status;
    // Commit the transition and audit together, so a failed write can be retried.
    await prisma.$transaction(async (tx) => {
      await tx.chair.update({
        where: { id: chair.id },
        data: { status: 'OFFLINE', statusBeforeOffline: prev, offlineSince: now,
          isOnline: false, currentPowerWatts: null, lastSyncedAt: chair.lastSyncedAt, lastOnlineAt: chair.lastOnlineAt },
        select: { id: true },
      });
      await tx.chairEvent.create({ data: { chairId: chair.id, sessionId: chair.currentSessionId,
        eventType: 'DEVICE_OFFLINE', fromStatus: prev, toStatus: 'OFFLINE', createdAt: now }, select: { id: true } });
    });
    chair.statusBeforeOffline = prev;
    chair.status = 'OFFLINE';
    chair.offlineSince = now;
    chair.isOnline = false;
    chair.currentPowerWatts = null;
    chair.powerRecoveredSince = null;
    chair.dirtyLive = false;
    // Do not overwrite lastOnlineAt / lastSyncedAt with a failed measurement.
    usageMetrics.incr('dbWrites', 2);
    lastTickDbWrites += 2;
    logger.info(`[state-machine] ${chair.name}: → OFFLINE (was ${prev})`);
  }

  private async _handleOnlineRecovery(
    chair: ChairMem,
    reading: ValidPowerReading,
    cfg: EffectiveConfig,
    now: Date,
  ): Promise<void> {
    usageMetrics.incr('dbReads');
    lastTickDbWrites += 1;
    const offlineSinceMs = chair.offlineSince?.getTime() ?? null;
    const statusBeforeOffline = chair.statusBeforeOffline;
    const row = await prisma.chair.findUnique({
      where: { id: chair.id },
      select: { maybeFinishedSince: true, statusBeforeOffline: true },
    });
    const activeSession = await prisma.chairSession.findFirst({
      where: { chairId: chair.id, status: 'ACTIVE' },
      select: {
        id: true,
        startedAt: true,
        anomalyType: true,
        startPowerWatts: true,
        minPowerWatts: true,
        maxPowerWatts: true,
      },
    });

    // Active session + low power after offline → reconstruct end (never bill reconnect time).
    if (activeSession) {
      const plans = await prisma.pricingPlan.findMany({
        where: { isActive: true },
        select: { id: true, durationSeconds: true },
        orderBy: { durationSeconds: 'asc' },
      });
      const decision = decideOfflineReconnect({
        startedAtMs: activeSession.startedAt.getTime(),
        reconnectMs: now.getTime(),
        offlineSinceMs,
        currentPowerWatts: reading.powerWatts,
        stopThresholdWatts: cfg.stopThresholdWatts,
        runningThresholdWatts: cfg.startThresholdWatts,
        statusBeforeOffline: row?.statusBeforeOffline ?? statusBeforeOffline,
        maybeFinishedSinceMs: row?.maybeFinishedSince?.getTime() ?? chair.maybeFinishedSince?.getTime() ?? null,
        aenergy: reading.aenergy ?? null,
        plans,
      });

      if (decision.action === 'FINALIZE') {
        const endedAt = new Date(decision.endedAtMs);
        const anomalyType = mergeAnomalyInline(activeSession.anomalyType, decision.anomalyType);
        await this._event(
          chair.id,
          activeSession.id,
          'DEVICE_ONLINE',
          'OFFLINE',
          'IDLE',
          reading.powerWatts,
          decision.anomalyType,
          now,
        );
        await finalizeActiveSession({
          sessionId: activeSession.id,
          chairId: chair.id,
          chairName: chair.name,
          startedAt: activeSession.startedAt,
          endedAt,
          confirmedEndAt: now,
          lowPowerDetectedAt: endedAt,
          endPowerWatts: reading.powerWatts,
          minPowerWatts: activeSession.minPowerWatts,
          maxPowerWatts: activeSession.maxPowerWatts,
          existingAnomalyType: anomalyType,
          recoveryReason: decision.anomalyType,
        });
        chair.status = 'IDLE';
        chair.isOnline = true;
        chair.lastOnlineAt = now;
        chair.offlineSince = null;
        chair.statusBeforeOffline = null;
        chair.currentSessionId = null;
        chair.maybeFinishedSince = null;
        clearSessionMem(chair);
        logger.info(
          `[state-machine] ${chair.name}: OFFLINE → IDLE ` +
            `(${decision.anomalyType}, source=${decision.source}, ended=${endedAt.toISOString()})`,
        );
        return;
      }
    }

    const restored: ChairStatus = activeSession ? 'ACTIVE' : 'IDLE';
    const interrupted = activeSession != null && (offlineSinceMs == null ||
      now.getTime() - offlineSinceMs >= cfg.effectiveStopConfirmSeconds * 1000 ||
      statusBeforeOffline === 'MAYBE_FINISHED');
    const resumedAnomaly = interrupted
      ? mergeAnomalyInline(activeSession!.anomalyType, 'OFFLINE_DURING_SESSION')
      : activeSession?.anomalyType ?? null;
    // Commit the resumed session and chair state together. Keep the same ID and shift.
    await prisma.$transaction(async (tx) => {
      if (activeSession) await tx.chairSession.update({ where: { id: activeSession.id },
        data: { anomalyType: resumedAnomaly, lowPowerDetectedAt: null }, select: { id: true } });
      await tx.chair.update({ where: { id: chair.id }, data: {
        status: restored, isOnline: true, lastOnlineAt: now, lastSyncedAt: now,
        currentPowerWatts: reading.powerWatts, offlineSince: null, statusBeforeOffline: null,
        currentSessionId: activeSession?.id ?? null, maybeFinishedSince: null, maybeActiveSince: null,
      }, select: { id: true } });
      await tx.chairEvent.create({ data: { chairId: chair.id, sessionId: activeSession?.id ?? null,
        eventType: 'DEVICE_ONLINE', fromStatus: 'OFFLINE', toStatus: restored,
        powerWatts: reading.powerWatts, message: interrupted ? 'OFFLINE_DURING_SESSION' : null,
        createdAt: now }, select: { id: true } });
    });
    const writes = activeSession ? 3 : 2;
    lastTickDbWrites += writes;
    usageMetrics.incr('dbWrites', writes);
    // High power now: invalidate the old stop candidate, preserve existing metrics.
    chair.maybeFinishedSince = null;
    chair.maybeActiveSince = null;
    chair.powerRecoveredSince = null;
    chair.status = restored;
    chair.isOnline = true;
    chair.currentPowerWatts = reading.powerWatts;
    chair.lastSyncedAt = now;
    chair.lastOnlineAt = now;
    chair.offlineSince = null;
    chair.statusBeforeOffline = null;
    chair.currentSessionId = activeSession?.id ?? null;
    if (activeSession) {
      if (chair.session?.id === activeSession.id) chair.session.anomalyType = resumedAnomaly;
      else bindSessionMem(chair, { id: activeSession.id, startedAt: activeSession.startedAt,
        anomalyType: resumedAnomaly, startPower: activeSession.startPowerWatts ?? activeSession.minPowerWatts ?? reading.powerWatts });
    } else clearSessionMem(chair);
    logger.info(`[state-machine] ${chair.name}: OFFLINE → ${restored} (recovered)`);
  }

  private async _event(
    chairId: string,
    sessionId: string | null,
    eventType: string,
    fromStatus: string | null,
    toStatus: string | null,
    powerWatts: number | null,
    message: string | null,
    createdAt: Date,
  ): Promise<void> {
    usageMetrics.incr('dbWrites');
    await prisma.chairEvent.create({
      data: {
        chairId,
        sessionId,
        eventType,
        fromStatus: fromStatus as ChairStatus | null,
        toStatus: toStatus as ChairStatus | null,
        powerWatts,
        message,
        createdAt,
      },
      select: { id: true },
    });
  }
}

export const chairStateService = new ChairStateService();

export { transitionNeedsDbWrite, decideTransition } from './chair-state.logic';
