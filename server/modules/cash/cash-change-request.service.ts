import { Prisma } from '@prisma/client';
import { prisma } from '../../prisma';
import type { AuthUser } from '../auth/auth.service';
import { cashService } from './cash.service';
import { assertUserCanAccessCashAccount } from './cash-access.service';
import {
  assertCashAccountEligible,
  assertCashRequestNotStale,
  assertDesiredBalanceIsDifferent,
  assertNoPendingCashRequest,
  assertRequestStillPending,
  validateDesiredBalance,
  validateOptionalReviewNote,
  validateReason,
  type CashAccountSnapshot,
} from './cash-change-request.logic';

function toNum(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

function httpError(status: number, message: string): Error & { status: number } {
  return Object.assign(new Error(message), { status });
}

function mapAccountSnapshot(a: {
  id: string;
  isActive: boolean;
  currentBalance: Prisma.Decimal | number;
  updatedAt: Date;
  staffMemberId: string | null;
}): CashAccountSnapshot {
  return {
    id: a.id,
    isActive: a.isActive,
    currentBalance: toNum(a.currentBalance),
    updatedAt: a.updatedAt,
    staffMemberId: a.staffMemberId,
  };
}

const REQUEST_INCLUDE = {
  cashAccount: {
    select: {
      id: true,
      code: true,
      name: true,
      currentBalance: true,
      staffMemberId: true,
      staffMember: { select: { id: true, name: true } },
    },
  },
  requestedBy: { select: { id: true, name: true, role: true } },
  reviewedBy: { select: { id: true, name: true, role: true } },
  appliedMovement: {
    select: {
      id: true,
      type: true,
      amount: true,
      balanceBefore: true,
      balanceAfter: true,
      createdAt: true,
    },
  },
} as const;

function mapRequestResponse(row: {
  id: string;
  cashAccountId: string;
  requestedByUserId: string | null;
  reviewedByUserId: string | null;
  originalBalance: Prisma.Decimal | number;
  desiredBalance: Prisma.Decimal | number;
  reason: string;
  status: string;
  reviewNote: string | null;
  reviewedAt: Date | null;
  cashAccountUpdatedAtAtRequest: Date;
  appliedMovementId: string | null;
  createdAt: Date;
  updatedAt: Date;
  cashAccount: {
    id: string;
    code: string;
    name: string;
    currentBalance: Prisma.Decimal | number;
    staffMemberId: string | null;
    staffMember: { id: string; name: string } | null;
  };
  requestedBy: { id: string; name: string; role: string } | null;
  reviewedBy: { id: string; name: string; role: string } | null;
  appliedMovement: {
    id: string;
    type: string;
    amount: Prisma.Decimal | number;
    balanceBefore: Prisma.Decimal | number;
    balanceAfter: Prisma.Decimal | number;
    createdAt: Date;
  } | null;
}) {
  return {
    id: row.id,
    cashAccountId: row.cashAccountId,
    requestedByUserId: row.requestedByUserId,
    reviewedByUserId: row.reviewedByUserId,
    originalBalance: toNum(row.originalBalance),
    desiredBalance: toNum(row.desiredBalance),
    reason: row.reason,
    status: row.status as 'PENDING' | 'APPROVED' | 'REJECTED',
    reviewNote: row.reviewNote,
    reviewedAt: row.reviewedAt?.toISOString() ?? null,
    cashAccountUpdatedAtAtRequest: row.cashAccountUpdatedAtAtRequest.toISOString(),
    appliedMovementId: row.appliedMovementId,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    cashAccount: {
      id: row.cashAccount.id,
      code: row.cashAccount.code,
      name: row.cashAccount.name,
      currentBalance: toNum(row.cashAccount.currentBalance),
      staffMemberId: row.cashAccount.staffMemberId,
      staffMemberName: row.cashAccount.staffMember?.name ?? null,
    },
    requestedBy: row.requestedBy
      ? { id: row.requestedBy.id, name: row.requestedBy.name, role: row.requestedBy.role }
      : null,
    reviewedBy: row.reviewedBy
      ? { id: row.reviewedBy.id, name: row.reviewedBy.name, role: row.reviewedBy.role }
      : null,
    appliedMovement: row.appliedMovement
      ? {
          id: row.appliedMovement.id,
          type: row.appliedMovement.type,
          amount: toNum(row.appliedMovement.amount),
          balanceBefore: toNum(row.appliedMovement.balanceBefore),
          balanceAfter: toNum(row.appliedMovement.balanceAfter),
          createdAt: row.appliedMovement.createdAt.toISOString(),
        }
      : null,
  };
}

export const cashChangeRequestService = {
  async createRequest(
    cashAccountId: string,
    input: { desiredBalance: number; reason: string },
    actor: AuthUser,
  ) {
    if (actor.role !== 'ASSISTANT') {
      throw httpError(403, 'Seuls les assistants peuvent créer une demande de correction de caisse.');
    }

    await assertUserCanAccessCashAccount(actor, cashAccountId);

    const reasonResult = validateReason(input.reason, 'reason');
    if (!reasonResult.ok) throw httpError(reasonResult.error.status, reasonResult.error.message);

    const balanceResult = validateDesiredBalance(input.desiredBalance);
    if (!balanceResult.ok) throw httpError(balanceResult.error.status, balanceResult.error.message);

    const created = await prisma.$transaction(async (tx) => {
      const account = await tx.cashAccount.findUnique({ where: { id: cashAccountId } });
      const snap = account ? mapAccountSnapshot(account) : null;
      const eligibility = assertCashAccountEligible(snap);
      if (eligibility) throw httpError(eligibility.status, eligibility.message);

      const sameErr = assertDesiredBalanceIsDifferent(snap!.currentBalance, balanceResult.value);
      if (sameErr) throw httpError(sameErr.status, sameErr.message);

      const pending = await tx.cashChangeRequest.findFirst({
        where: { cashAccountId, status: 'PENDING' },
        select: { id: true, status: true },
      });
      const pendingErr = assertNoPendingCashRequest(pending);
      if (pendingErr) throw httpError(pendingErr.status, pendingErr.message);

      try {
        return await tx.cashChangeRequest.create({
          data: {
            cashAccountId,
            requestedByUserId: actor.id,
            originalBalance: snap!.currentBalance,
            desiredBalance: balanceResult.value,
            reason: reasonResult.value,
            status: 'PENDING',
            cashAccountUpdatedAtAtRequest: snap!.updatedAt,
          },
          include: REQUEST_INCLUDE,
        });
      } catch (err) {
        if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
          throw httpError(
            409,
            'Une demande de correction est déjà en attente pour cette caisse.',
          );
        }
        throw err;
      }
    });

    return mapRequestResponse(created);
  },

  async listRequests(filters: {
    status?: 'PENDING' | 'APPROVED' | 'REJECTED';
    cashAccountId?: string;
    requestedByUserId?: string;
    limit?: number;
  }) {
    const take = Math.min(Math.max(filters.limit ?? 50, 1), 200);
    const rows = await prisma.cashChangeRequest.findMany({
      where: {
        ...(filters.status ? { status: filters.status } : {}),
        ...(filters.cashAccountId ? { cashAccountId: filters.cashAccountId } : {}),
        ...(filters.requestedByUserId ? { requestedByUserId: filters.requestedByUserId } : {}),
      },
      include: REQUEST_INCLUDE,
      orderBy: { createdAt: 'desc' },
      take,
    });
    return rows.map(mapRequestResponse);
  },

  async getRequestById(requestId: string) {
    const row = await prisma.cashChangeRequest.findUnique({
      where: { id: requestId },
      include: REQUEST_INCLUDE,
    });
    if (!row) return null;
    return mapRequestResponse(row);
  },

  async approveRequest(
    requestId: string,
    input: { reviewNote?: string },
    actor: AuthUser,
  ) {
    if (actor.role !== 'OWNER' && actor.role !== 'ADMIN') {
      throw httpError(403, 'Forbidden — OWNER or ADMIN role required');
    }

    const noteResult = validateOptionalReviewNote(input.reviewNote);
    if (!noteResult.ok) throw httpError(noteResult.error.status, noteResult.error.message);

    const result = await prisma.$transaction(async (tx) => {
      const existing = await tx.cashChangeRequest.findUnique({
        where: { id: requestId },
      });
      if (!existing) throw httpError(404, 'Demande introuvable');

      const pendingErr = assertRequestStillPending(existing.status);
      if (pendingErr) throw httpError(pendingErr.status, pendingErr.message);

      const account = await tx.cashAccount.findUnique({ where: { id: existing.cashAccountId } });
      const snap = account ? mapAccountSnapshot(account) : null;
      const eligibility = assertCashAccountEligible(snap);
      if (eligibility) throw httpError(eligibility.status, eligibility.message);

      const staleErr = assertCashRequestNotStale({
        cashAccountUpdatedAtAtRequest: existing.cashAccountUpdatedAtAtRequest,
        currentUpdatedAt: snap!.updatedAt,
      });
      if (staleErr) throw httpError(staleErr.status, staleErr.message);

      const desired = toNum(existing.desiredBalance);
      const sameErr = assertDesiredBalanceIsDifferent(snap!.currentBalance, desired);
      if (sameErr) throw httpError(sameErr.status, sameErr.message);

      const claimed = await tx.cashChangeRequest.updateMany({
        where: { id: requestId, status: 'PENDING' },
        data: {
          status: 'APPROVED',
          reviewedByUserId: actor.id,
          reviewedAt: new Date(),
          reviewNote: noteResult.value,
        },
      });
      if (claimed.count !== 1) {
        throw httpError(409, 'Cette demande a déjà été traitée.');
      }

      const adjustResult = await cashService.adjust(
        {
          cashAccountId: existing.cashAccountId,
          desiredBalance: desired,
          reason: existing.reason,
          createdById: actor.id,
          staffMemberId: snap!.staffMemberId,
        },
        tx,
      );

      await tx.cashChangeRequest.update({
        where: { id: requestId },
        data: { appliedMovementId: adjustResult.movement.id },
      });

      return tx.cashChangeRequest.findUniqueOrThrow({
        where: { id: requestId },
        include: REQUEST_INCLUDE,
      });
    });

    return mapRequestResponse(result);
  },

  async rejectRequest(
    requestId: string,
    input: { reviewNote?: string },
    actor: AuthUser,
  ) {
    if (actor.role !== 'OWNER' && actor.role !== 'ADMIN') {
      throw httpError(403, 'Forbidden — OWNER or ADMIN role required');
    }

    const noteResult = validateOptionalReviewNote(input.reviewNote);
    if (!noteResult.ok) throw httpError(noteResult.error.status, noteResult.error.message);

    const result = await prisma.$transaction(async (tx) => {
      const existing = await tx.cashChangeRequest.findUnique({
        where: { id: requestId },
        include: REQUEST_INCLUDE,
      });
      if (!existing) throw httpError(404, 'Demande introuvable');

      const pendingErr = assertRequestStillPending(existing.status);
      if (pendingErr) throw httpError(pendingErr.status, pendingErr.message);

      const claimed = await tx.cashChangeRequest.updateMany({
        where: { id: requestId, status: 'PENDING' },
        data: {
          status: 'REJECTED',
          reviewedByUserId: actor.id,
          reviewedAt: new Date(),
          reviewNote: noteResult.value,
        },
      });
      if (claimed.count !== 1) {
        throw httpError(409, 'Cette demande a déjà été traitée.');
      }

      return tx.cashChangeRequest.findUniqueOrThrow({
        where: { id: requestId },
        include: REQUEST_INCLUDE,
      });
    });

    return mapRequestResponse(result);
  },
};
