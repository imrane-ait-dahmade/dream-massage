'use client';

import { useState } from 'react';
import { CheckCircle, X } from 'lucide-react';
import { ApiError, createCashChangeRequest } from '@/lib/api';
import { formatDH } from '@/lib/format';
import {
  amountDiff,
  formatAmountDiff,
  parseDesiredBalanceInput,
  validateCashChangeReason,
} from '@/lib/cash-change';

interface Props {
  cashAccountId: string;
  cashAccountName: string;
  currentBalance: number;
  onClose: () => void;
  onSuccess: () => void;
}

export function AssistantCashChangeRequestModal({
  cashAccountId,
  cashAccountName,
  currentBalance,
  onClose,
  onSuccess,
}: Props) {
  const [desiredRaw, setDesiredRaw] = useState('');
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const parsed = parseDesiredBalanceInput(desiredRaw);
  const previewDiff =
    parsed.ok ? amountDiff(currentBalance, parsed.value) : null;

  async function handleSubmit() {
    const reasonMsg = validateCashChangeReason(reason);
    if (reasonMsg) {
      setFieldError(reasonMsg);
      return;
    }
    const balance = parseDesiredBalanceInput(desiredRaw);
    if (!balance.ok) {
      setFieldError(balance.error);
      return;
    }
    if (balance.value === Math.round(currentBalance * 100) / 100) {
      setFieldError('Le nouveau solde doit être différent du solde actuel.');
      return;
    }

    setSaving(true);
    setError(null);
    setFieldError(null);
    try {
      await createCashChangeRequest(cashAccountId, {
        desiredBalance: balance.value,
        reason: reason.trim(),
      });
      setDone(true);
      window.setTimeout(() => {
        onSuccess();
        onClose();
      }, 700);
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : (err as Error).message;
      setError(msg);
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <div className="fixed inset-0 z-40 bg-black/50 backdrop-blur-sm" onClick={onClose} />
      <div className="fixed inset-x-4 top-1/2 z-50 max-h-[90vh] -translate-y-1/2 overflow-y-auto rounded-2xl border border-stone-200 bg-white shadow-2xl sm:inset-x-auto sm:left-1/2 sm:w-full sm:max-w-md sm:-translate-x-1/2">
        <div className="flex items-center justify-between border-b border-stone-100 px-5 py-4">
          <h2 className="font-bold text-stone-900">Corriger ma caisse</h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-stone-400 hover:bg-stone-100 hover:text-stone-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 px-5 py-4">
          {done ? (
            <div className="flex flex-col items-center gap-2 py-8 text-emerald-700">
              <CheckCircle className="h-10 w-10" />
              <p className="font-semibold">Demande envoyée</p>
              <p className="text-sm text-stone-500">En attente de validation owner.</p>
            </div>
          ) : (
            <>
              <p className="text-sm text-stone-600">
                {cashAccountName} — indiquez le solde réel compté. Le solde ne
                changera qu&apos;après validation.
              </p>

              <div className="rounded-xl bg-stone-50 px-3 py-2 text-sm">
                <span className="text-stone-500">Solde actuel</span>
                <p className="text-lg font-bold tabular-nums text-stone-900">
                  {formatDH(currentBalance)}
                </p>
              </div>

              <label className="block">
                <span className="mb-1 block text-xs font-medium text-stone-600">
                  Nouveau solde (DH)
                </span>
                <input
                  type="text"
                  inputMode="decimal"
                  value={desiredRaw}
                  onChange={(e) => setDesiredRaw(e.target.value)}
                  className="w-full rounded-xl border border-stone-200 px-3 py-2.5 text-sm outline-none focus:border-amber-400 focus:ring-2 focus:ring-amber-100"
                  placeholder="ex. 850"
                />
              </label>

              {previewDiff != null && previewDiff !== 0 && (
                <p className="text-xs text-stone-500">
                  Écart :{' '}
                  <span
                    className={
                      previewDiff > 0 ? 'font-semibold text-emerald-700' : 'font-semibold text-red-700'
                    }
                  >
                    {formatAmountDiff(previewDiff)}
                  </span>
                </p>
              )}

              <label className="block">
                <span className="mb-1 block text-xs font-medium text-stone-600">
                  Raison
                </span>
                <textarea
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  rows={3}
                  className="w-full rounded-xl border border-stone-200 px-3 py-2.5 text-sm outline-none focus:border-amber-400 focus:ring-2 focus:ring-amber-100"
                  placeholder="Ex. comptage physique en fin de service"
                />
              </label>

              {(fieldError || error) && (
                <p className="text-sm font-medium text-red-600">{fieldError || error}</p>
              )}

              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSubmit()}
                className="w-full rounded-xl bg-amber-600 px-4 py-3 text-sm font-semibold text-white hover:bg-amber-700 disabled:opacity-60"
              >
                {saving ? 'Envoi…' : 'Envoyer la demande'}
              </button>
            </>
          )}
        </div>
      </div>
    </>
  );
}
