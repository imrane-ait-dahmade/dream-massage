/**
 * Pure business rules for cash balance correction requests.
 * Run: npm run test:cash-change-request
 */

export const CASH_CHANGE_REASON_MAX_LENGTH = 500;
export const CASH_CHANGE_REVIEW_NOTE_MAX_LENGTH = 500;

export type CashAccountSnapshot = {
  id: string;
  isActive: boolean;
  currentBalance: number;
  updatedAt: Date;
  staffMemberId: string | null;
};

export type PendingCashRequestCheck = {
  id: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
};

export type HttpBusinessError = {
  status: 400 | 403 | 404 | 409;
  message: string;
};

export function normalizeReason(raw: string | undefined | null): string {
  return (raw ?? '').trim();
}

export function validateReason(
  raw: string | undefined | null,
  fieldName = 'reason',
): { ok: true; value: string } | { ok: false; error: HttpBusinessError } {
  const value = normalizeReason(raw);
  if (!value) {
    return {
      ok: false,
      error: { status: 400, message: `${fieldName} est obligatoire.` },
    };
  }
  if (value.length > CASH_CHANGE_REASON_MAX_LENGTH) {
    return {
      ok: false,
      error: {
        status: 400,
        message: `${fieldName} ne peut pas dépasser ${CASH_CHANGE_REASON_MAX_LENGTH} caractères.`,
      },
    };
  }
  return { ok: true, value };
}

export function validateOptionalReviewNote(
  raw: string | undefined | null,
): { ok: true; value: string | null } | { ok: false; error: HttpBusinessError } {
  if (raw == null) return { ok: true, value: null };
  const value = raw.trim();
  if (!value) return { ok: true, value: null };
  if (value.length > CASH_CHANGE_REVIEW_NOTE_MAX_LENGTH) {
    return {
      ok: false,
      error: {
        status: 400,
        message: `reviewNote ne peut pas dépasser ${CASH_CHANGE_REVIEW_NOTE_MAX_LENGTH} caractères.`,
      },
    };
  }
  return { ok: true, value };
}

/** Round to 2 decimal places (centimes). */
export function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function validateDesiredBalance(
  raw: unknown,
): { ok: true; value: number } | { ok: false; error: HttpBusinessError } {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) {
    return {
      ok: false,
      error: { status: 400, message: 'Le nouveau solde est invalide.' },
    };
  }
  if (raw < 0) {
    return {
      ok: false,
      error: { status: 400, message: 'Le nouveau solde ne peut pas être négatif.' },
    };
  }
  return { ok: true, value: round2(raw) };
}

export function assertDesiredBalanceIsDifferent(
  currentBalance: number,
  desiredBalance: number,
): HttpBusinessError | null {
  if (round2(currentBalance) === round2(desiredBalance)) {
    return {
      status: 409,
      message: 'Le solde demandé est identique au solde actuel de la caisse.',
    };
  }
  return null;
}

export function assertCashAccountEligible(
  account: CashAccountSnapshot | null,
): HttpBusinessError | null {
  if (!account) {
    return { status: 404, message: 'Caisse introuvable' };
  }
  if (!account.isActive) {
    return { status: 409, message: 'Cette caisse est inactive.' };
  }
  return null;
}

export function assertNoPendingCashRequest(
  existing: PendingCashRequestCheck | null,
): HttpBusinessError | null {
  if (existing && existing.status === 'PENDING') {
    return {
      status: 409,
      message: 'Une demande de correction est déjà en attente pour cette caisse.',
    };
  }
  return null;
}

export function assertRequestStillPending(
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | string,
): HttpBusinessError | null {
  if (status !== 'PENDING') {
    return {
      status: 409,
      message: 'Cette demande a déjà été traitée.',
    };
  }
  return null;
}

/**
 * Stale if the till's updatedAt moved since the request was created
 * (any balance mutation or assignment change bumps updatedAt).
 */
export function assertCashRequestNotStale(input: {
  cashAccountUpdatedAtAtRequest: Date | null | undefined;
  currentUpdatedAt: Date;
}): HttpBusinessError | null {
  if (!input.cashAccountUpdatedAtAtRequest) {
    return {
      status: 409,
      message: 'Cette demande est obsolète (snapshot manquant).',
    };
  }
  if (input.cashAccountUpdatedAtAtRequest.getTime() !== input.currentUpdatedAt.getTime()) {
    return {
      status: 409,
      message:
        'La caisse a changé depuis cette demande. Refusez-la et demandez une nouvelle correction.',
    };
  }
  return null;
}
