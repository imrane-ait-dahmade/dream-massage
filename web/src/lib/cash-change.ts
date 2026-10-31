import type { CashChangeRequest, CashChangeRequestStatus } from './types';

export function cashChangeStatusLabel(status: CashChangeRequestStatus): string {
  switch (status) {
    case 'PENDING':
      return 'En attente';
    case 'APPROVED':
      return 'Validée';
    case 'REJECTED':
      return 'Refusée';
    default:
      return status;
  }
}

export function cashChangeStatusClass(status: CashChangeRequestStatus): string {
  switch (status) {
    case 'PENDING':
      return 'bg-amber-100 text-amber-800 border-amber-200';
    case 'APPROVED':
      return 'bg-emerald-100 text-emerald-800 border-emerald-200';
    case 'REJECTED':
      return 'bg-red-100 text-red-800 border-red-200';
    default:
      return 'bg-stone-100 text-stone-700 border-stone-200';
  }
}

export function amountDiff(from: number, to: number): number {
  return Math.round((to - from) * 100) / 100;
}

export function formatAmountDiff(diff: number): string {
  const sign = diff > 0 ? '+' : '';
  return `${sign}${diff.toFixed(2)} DH`;
}

export function validateCashChangeReason(raw: string): string | null {
  const v = raw.trim();
  if (!v) return 'La raison est obligatoire.';
  if (v.length > 500) return 'La raison ne peut pas dépasser 500 caractères.';
  return null;
}

export function parseDesiredBalanceInput(
  raw: string,
): { ok: true; value: number } | { ok: false; error: string } {
  const trimmed = raw.trim().replace(',', '.');
  if (!trimmed) return { ok: false, error: 'Indiquez le nouveau solde.' };
  const n = Number(trimmed);
  if (!Number.isFinite(n)) return { ok: false, error: 'Solde invalide.' };
  if (n < 0) return { ok: false, error: 'Le solde ne peut pas être négatif.' };
  return { ok: true, value: Math.round(n * 100) / 100 };
}

export function balanceDiffLabel(request: CashChangeRequest): string {
  return formatAmountDiff(amountDiff(request.originalBalance, request.desiredBalance));
}
