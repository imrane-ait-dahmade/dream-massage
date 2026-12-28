/**
 * Shared session completion — pricing, cash sync, chair reset.
 * Used by state machine end + stale recovery.
 */
import { Prisma } from '@prisma/client';
import { prisma } from '../../prisma';
import { logger } from '../../utils/logger';
import { pricingService } from '../pricing/pricing.service';
import { syncSessionCashLedgerInTx } from '../cash/session-cash-sync';
import { syncShiftPrimeForSessionAfterCommit } from '../cash/shift-cash-sync';
import { applyUncertainBilling, isUncertainAnomaly, resolveReviewedPrice } from './session-uncertain.logic';

function mergeAnomalyTypes(existing: string | null, added: string | null): string | null {
  if (!existing && !added) return null;
  if (!existing) return added;
  if (!added) return existing;
  const parts = existing.split(',');
  for (const part of added.split(',')) {
    if (!parts.includes(part)) parts.push(part);
  }
  return parts.join(',');
}

export type FinalizeSessionInput = {
  sessionId: string;
  chairId: string;
  chairName?: string;
  startedAt: Date;
  endedAt: Date;
  confirmedEndAt?: Date;
  lowPowerDetectedAt?: Date | null;
  endPowerWatts: number | null;
  minPowerWatts?: number | null;
  maxPowerWatts?: number | null;
  avgPowerWatts?: number | null;
  existingAnomalyType?: string | null;
  recoveryReason?: string | null;
  skipCashSync?: boolean;
  preserveOffline?: boolean;
};

export type FinalizeSessionResult = {
  durationSeconds: number;
  expectedAmount: number | null;
  billingStatus: string;
  anomalyType: string | null;
};

export async function finalizeActiveSession(
  input: FinalizeSessionInput,
): Promise<FinalizeSessionResult> {
  const endedAt = input.endedAt;
  const confirmedEndAt = input.confirmedEndAt ?? endedAt;
  const lowPowerAt = input.lowPowerDetectedAt ?? endedAt;

  const durationSeconds = Math.max(
    0,
    Math.floor((endedAt.getTime() - input.startedAt.getTime()) / 1000),
  );

  const pricing = await pricingService.calculateSessionPrice(durationSeconds);
  let mergedAnomaly = mergeAnomalyTypes(input.existingAnomalyType ?? null, pricing.anomalyType);
  if (input.recoveryReason) {
    // Always stamp STALE_RECOVERY plus the specific reason (e.g. MAX_DURATION_EXCEEDED)
    // so the dashboard can show a clear, non-silent flag.
    mergedAnomaly = mergeAnomalyTypes(mergedAnomaly, 'STALE_RECOVERY');
    if (input.recoveryReason !== 'STALE_RECOVERY') {
      mergedAnomaly = mergeAnomalyTypes(mergedAnomaly, input.recoveryReason);
    }
  }

  // Reconstructed / uncertain starts or ends → PENDING (« À vérifier »), never silent bill.
  const uncertain = applyUncertainBilling({
    anomalyType: mergedAnomaly,
    billingStatus: pricing.billingStatus,
    pricingAnomalyType: pricing.anomalyType,
  });
  if (uncertain.requiresReview || isUncertainAnomaly(mergedAnomaly)) {
    mergedAnomaly = uncertain.anomalyType ?? mergedAnomaly;
  }
  const billingStatus = uncertain.billingStatus;
  const skipCashForReview = uncertain.requiresReview;
  const { expectedAmount, matchedPlanId, pricingSnapshot } = resolveReviewedPrice({
    requiresReview: skipCashForReview, expectedAmount: pricing.expectedAmount,
    matchedPlanId: pricing.matchedPlanId, pricingSnapshot: { ...pricing.pricingSnapshot,
      ...(skipCashForReview ? { technicalAnomaly: mergedAnomaly } : {}) },
  });

  const avg =
    input.avgPowerWatts ??
    (input.minPowerWatts != null && input.maxPowerWatts != null
      ? Math.round(((input.minPowerWatts + input.maxPowerWatts) / 2) * 100) / 100
      : input.endPowerWatts);

  await prisma.$transaction(async (tx) => {
    await tx.chairSession.update({
      where: { id: input.sessionId },
      data: {
        status: 'COMPLETED',
        billingStatus,
        anomalyType: mergedAnomaly,
        lowPowerDetectedAt: lowPowerAt,
        confirmedEndAt,
        endedAt,
        durationSeconds,
        endPowerWatts: input.endPowerWatts,
        minPowerWatts: input.minPowerWatts,
        maxPowerWatts: input.maxPowerWatts,
        avgPowerWatts: avg,
        matchedPlanId,
        expectedAmount,
        pricingSnapshot: pricingSnapshot as Prisma.InputJsonValue,
      },
      select: { id: true },
    });
    await tx.chair.update({
      where: { id: input.chairId },
      data: {
        status: input.preserveOffline ? 'OFFLINE' : 'IDLE',
        currentSessionId: null,
        maybeFinishedSince: null,
        maybeActiveSince: null,
        stateChangedAt: confirmedEndAt,
        currentPowerWatts: input.preserveOffline ? null : input.endPowerWatts,
        isOnline: !input.preserveOffline,
        ...(input.preserveOffline ? {} : { lastSyncedAt: confirmedEndAt, lastOnlineAt: confirmedEndAt, offlineSince: null, statusBeforeOffline: null }),
      },
      select: { id: true },
    });
    await tx.chairEvent.create({
      data: {
        chairId: input.chairId,
        sessionId: input.sessionId,
        eventType: 'END_CONFIRMED',
        fromStatus: 'MAYBE_FINISHED',
        toStatus: input.preserveOffline ? 'OFFLINE' : 'IDLE',
        powerWatts: input.endPowerWatts,
        message: input.recoveryReason ?? null,
        createdAt: confirmedEndAt,
      },
      select: { id: true },
    });
    await tx.chairEvent.create({
      data: {
        chairId: input.chairId,
        sessionId: input.sessionId,
        eventType: 'SESSION_FINISHED',
        toStatus: input.preserveOffline ? 'OFFLINE' : 'IDLE',
        message:
          `${durationSeconds}s → ${expectedAmount == null ? 'à vérifier' : `${expectedAmount} MAD`}` +
          (mergedAnomaly ? ` [${mergedAnomaly}]` : '') +
          (input.recoveryReason ? ` (${input.recoveryReason})` : ''),
        createdAt: confirmedEndAt,
      },
      select: { id: true },
    });

    if (!input.skipCashSync && !skipCashForReview && pricing.expectedAmount != null) {
      await syncSessionCashLedgerInTx(tx, {
        sessionId: input.sessionId,
        previousCorrectedAmount: null,
        previousExpectedAmount: null,
        newCorrectedAmount: null,
        newExpectedAmount: pricing.expectedAmount,
        sessionFinancialAt: endedAt,
        reason: input.recoveryReason ?? null,
      });
    }
  });

  if (!input.skipCashSync && !skipCashForReview) {
    await syncShiftPrimeForSessionAfterCommit(input.sessionId);
  }

  const label = input.chairName ?? input.chairId.slice(-8);
  logger.info(
    `[session-finalize] ${label}: session ${input.sessionId.slice(-8)} FINISHED ` +
      `(${durationSeconds}s, ${expectedAmount == null ? 'unconfirmed estimate' : `${expectedAmount} MAD`}, recovery=${input.recoveryReason ?? 'normal'}` +
      (uncertain.requiresReview ? ', À vérifier' : '') +
      `)`,
  );

  return {
    durationSeconds,
    expectedAmount,
    billingStatus,
    anomalyType: mergedAnomaly,
  };
}

/** Mark session for manual review — no pricing/cash side effects. */
export async function markSessionNeedsReview(
  sessionId: string,
  chairId: string,
  reason: string,
): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const session = await tx.chairSession.findUnique({
      where: { id: sessionId },
      select: { anomalyType: true },
    });
    const anomaly = mergeAnomalyTypes(session?.anomalyType ?? null, 'STALE_NEEDS_REVIEW');
    await tx.chairSession.update({
      where: { id: sessionId },
      data: {
        status: 'UNCERTAIN',
        billingStatus: 'DISPUTED',
        anomalyType: anomaly,
        notes: reason,
      },
      select: { id: true },
    });
    await tx.chair.update({
      where: { id: chairId },
      data: {
        status: 'IDLE',
        currentSessionId: null,
        maybeFinishedSince: null,
        maybeActiveSince: null,
      },
      select: { id: true },
    });
  });
  logger.warn(`[session-finalize] session ${sessionId.slice(-8)} marked UNCERTAIN: ${reason}`);
}
