'use client';

import { useState } from 'react';
import { CheckCircle, X } from 'lucide-react';
import type { CashChangeRequest } from '@/lib/types';
import {
  ApiError,
  approveCashChangeRequest,
  rejectCashChangeRequest,
} from '@/lib/api';
import { formatDH } from '@/lib/format';
import { amountDiff, formatAmountDiff } from '@/lib/cash-change';

type Mode = 'approve' | 'reject';

interface Props {
  request: CashChangeRequest;
  mode: Mode;
  onClose: () => void;
  onSuccess: () => void;
}

export function CashChangeReviewModal({ request, mode, onClose, onSuccess }: Props) {
  const [reviewNote, setReviewNote] = useState('');
  const [confirming, setConfirming] = useState(mode === 'reject');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const diff = amountDiff(request.originalBalance, request.desiredBalance);

  async function submit() {
    setSaving(true);
    setError(null);
    try {
      if (mode === 'approve') {
        await approveCashChangeRequest(request.id, {
          reviewNote: reviewNote.trim() || undefined,
        });
      } else {
        await rejectCashChangeRequest(request.id, {
          reviewNote: reviewNote.trim() || undefined,
        });
      }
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
      <div className="fixed inset-0 z-40 bg-black/60 backdrop-blur-sm" onClick={onClose} />
      <div className="fixed inset-x-4 top-1/2 z-50 max-h-[90vh] -translate-y-1/2 overflow-y-auto rounded-2xl border border-slate-700 bg-slate-900 shadow-2xl sm:inset-x-auto sm:left-1/2 sm:w-full sm:max-w-lg sm:-translate-x-1/2">
        <div className="flex items-center justify-between border-b border-slate-700 px-5 py-4">
          <h2 className="font-bold text-white">
            {mode === 'approve' ? 'Valider la correction' : 'Refuser la correction'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-white/10 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 px-5 py-4">
          {done ? (
            <div className="flex flex-col items-center gap-2 py-8 text-emerald-400">
              <CheckCircle className="h-10 w-10" />
              <p className="font-semibold">
                {mode === 'approve' ? 'Solde mis à jour' : 'Demande refusée'}
              </p>
            </div>
          ) : (
            <>
              <div className="rounded-xl border border-slate-700 bg-slate-800/60 px-4 py-3 text-sm">
                <p className="font-medium text-white">{request.cashAccount.name}</p>
                <p className="mt-1 text-slate-400">
                  Demandé par {request.requestedBy?.name ?? '—'}
                </p>
                <div className="mt-3 grid grid-cols-2 gap-2">
                  <div>
                    <p className="text-[11px] uppercase tracking-wide text-slate-500">
                      Solde demandé
                    </p>
                    <p className="text-lg font-bold tabular-nums text-white">
                      {formatDH(request.desiredBalance)}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] uppercase tracking-wide text-slate-500">
                      Solde à la demande
                    </p>
                    <p className="text-lg font-bold tabular-nums text-slate-300">
                      {formatDH(request.originalBalance)}
                    </p>
                  </div>
                </div>
                <p className="mt-2 text-xs text-slate-400">
                  Écart :{' '}
                  <span className={diff >= 0 ? 'text-emerald-400' : 'text-red-400'}>
                    {formatAmountDiff(diff)}
                  </span>
                  {' · '}
                  Solde actuel caisse : {formatDH(request.cashAccount.currentBalance)}
                </p>
                <p className="mt-3 text-slate-300">
                  <span className="text-slate-500">Raison : </span>
                  {request.reason}
                </p>
              </div>

              <label className="block">
                <span className="mb-1 block text-xs font-medium text-slate-400">
                  Note de revue (optionnel)
                </span>
                <textarea
                  value={reviewNote}
                  onChange={(e) => setReviewNote(e.target.value)}
                  rows={2}
                  className="w-full rounded-xl border border-slate-600 bg-slate-800 px-3 py-2 text-sm text-white outline-none focus:border-emerald-500"
                />
              </label>

              {error && <p className="text-sm font-medium text-red-400">{error}</p>}

              {mode === 'approve' && !confirming ? (
                <button
                  type="button"
                  onClick={() => setConfirming(true)}
                  className="w-full rounded-xl bg-emerald-600 px-4 py-3 text-sm font-semibold text-white hover:bg-emerald-500"
                >
                  Continuer vers la validation
                </button>
              ) : (
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void submit()}
                  className={`w-full rounded-xl px-4 py-3 text-sm font-semibold text-white disabled:opacity-60 ${
                    mode === 'approve'
                      ? 'bg-emerald-600 hover:bg-emerald-500'
                      : 'bg-red-600 hover:bg-red-500'
                  }`}
                >
                  {saving
                    ? 'Traitement…'
                    : mode === 'approve'
                      ? 'Confirmer — appliquer le nouveau solde'
                      : 'Confirmer le refus'}
                </button>
              )}
            </>
          )}
        </div>
      </div>
    </>
  );
}
