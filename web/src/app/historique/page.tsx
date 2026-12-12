'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import {
  ArrowLeft,
  ClipboardList,
  Pencil,
  RefreshCw,
  Server,
  ShieldAlert,
  UserRound,
  WifiOff,
  ZapOff,
  CircleCheck,
} from 'lucide-react';
import { AuthGuard } from '@/components/AuthGuard';
import { getMe, getOperationsHistory, logout, type AuthUser } from '@/lib/api';
import type { OperationsHistoryItem, OpsIconKind, OpsSeverity } from '@/lib/types';
import { businessDateYmd, formatClockTime } from '@/lib/format';

/** Today’s calendar date in Africa/Casablanca (matches server from/to bounds). */
function todayBusinessYmd(): string {
  return businessDateYmd(new Date());
}

function IconBadge({ icon, severity }: { icon: OpsIconKind; severity: OpsSeverity }) {
  const tone =
    severity === 'problem'
      ? 'bg-rose-500/15 text-rose-300 ring-rose-500/30'
      : severity === 'warning'
        ? 'bg-amber-500/15 text-amber-300 ring-amber-500/30'
        : 'bg-emerald-500/15 text-emerald-300 ring-emerald-500/30';

  const Cmp =
    icon === 'wifi'
      ? WifiOff
      : icon === 'server'
        ? Server
        : icon === 'power'
          ? ZapOff
          : icon === 'no_shift'
            ? ShieldAlert
            : icon === 'review'
              ? ShieldAlert
              : icon === 'shift'
                ? UserRound
                : icon === 'edit'
                  ? Pencil
                  : CircleCheck;

  return (
    <span
      className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full ring-1 ${tone}`}
      aria-hidden
    >
      <Cmp className="h-4 w-4" />
    </span>
  );
}

function HistoriqueContent() {
  const router = useRouter();
  const [user, setUser] = useState<AuthUser | null>(null);
  const [from, setFrom] = useState(todayBusinessYmd);
  const [to, setTo] = useState(todayBusinessYmd);
  const [chairId, setChairId] = useState('');
  const [chairs, setChairs] = useState<Array<{ id: string; name: string }>>([]);
  const [items, setItems] = useState<OperationsHistoryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await getOperationsHistory({
        from,
        to,
        chairId: chairId || undefined,
        limit: 250,
      });
      setItems(res.items ?? []);
      setChairs(res.chairs ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur de chargement');
      setItems([]);
    } finally {
      setLoading(false);
    }
  }, [from, to, chairId]);

  useEffect(() => {
    getMe().then(setUser).catch(() => {});
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const dayGroups = useMemo(() => {
    const groups: Array<{ label: string; rows: OperationsHistoryItem[] }> = [];
    const map = new Map<string, OperationsHistoryItem[]>();
    for (const item of items) {
      // Prefer server dayKey (APP_TIMEZONE); fall back to Casablanca on the client.
      const key =
        item.dayKey && /^\d{4}-\d{2}-\d{2}$/.test(item.dayKey)
          ? item.dayKey
          : businessDateYmd(item.at);
      const list = map.get(key) ?? [];
      list.push(item);
      map.set(key, list);
    }
    for (const [key, rows] of map) {
      const [y, m, d] = key.split('-');
      groups.push({ label: `${d}/${m}/${y}`, rows });
    }
    return groups;
  }, [items]);

  async function handleLogout() {
    await logout();
    router.replace('/login');
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-900 via-slate-800 to-slate-900 text-slate-100">
      <header className="sticky top-0 z-20 border-b border-white/10 bg-slate-900/95 backdrop-blur-md">
        <div className="mx-auto flex max-w-2xl items-center justify-between gap-2 px-3 py-3">
          <div className="flex items-center gap-2 min-w-0">
            <Link
              href="/"
              className="rounded-lg p-2 text-slate-400 hover:bg-white/10 hover:text-white"
              title="Retour"
            >
              <ArrowLeft className="h-4 w-4" />
            </Link>
            <div className="min-w-0">
              <h1 className="truncate text-sm font-semibold text-white md:text-base">
                Historique des opérations
              </h1>
              {user && (
                <p className="truncate text-[11px] text-slate-400">{user.name}</p>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={() => void load()}
            className="rounded-lg p-2 text-slate-400 hover:bg-white/10 hover:text-white"
            title="Actualiser"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </header>

      <main className="mx-auto max-w-2xl px-3 py-4 pb-16">
        <section className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-3">
          <label className="col-span-1 flex flex-col gap-1 text-[11px] text-slate-400">
            Du
            <input
              type="date"
              value={from}
              onChange={(e) => setFrom(e.target.value)}
              className="rounded-lg border border-white/10 bg-slate-950/60 px-2 py-2 text-sm text-white"
            />
          </label>
          <label className="col-span-1 flex flex-col gap-1 text-[11px] text-slate-400">
            Au
            <input
              type="date"
              value={to}
              onChange={(e) => setTo(e.target.value)}
              className="rounded-lg border border-white/10 bg-slate-950/60 px-2 py-2 text-sm text-white"
            />
          </label>
          <label className="col-span-2 flex flex-col gap-1 text-[11px] text-slate-400 sm:col-span-1">
            Fauteuil
            <select
              value={chairId}
              onChange={(e) => setChairId(e.target.value)}
              className="rounded-lg border border-white/10 bg-slate-950/60 px-2 py-2 text-sm text-white"
            >
              <option value="">Tous</option>
              {chairs.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
        </section>

        {error && (
          <p className="mb-3 rounded-lg border border-rose-500/30 bg-rose-950/40 px-3 py-2 text-sm text-rose-200">
            {error}
          </p>
        )}

        {loading && items.length === 0 && (
          <p className="py-12 text-center text-sm text-slate-400">Chargement…</p>
        )}

        {!loading && items.length === 0 && !error && (
          <p className="py-12 text-center text-sm text-slate-400">
            Aucune opération sur cette période.
          </p>
        )}

        <ul className="space-y-6">
          {dayGroups.map((group) => (
            <li key={group.label}>
              <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
                {group.label}
              </h2>
              <ul className="space-y-2">
                {group.rows.map((row) => (
                  <li
                    key={row.id}
                    className="flex gap-3 rounded-xl border border-white/5 bg-white/[0.03] px-3 py-2.5"
                  >
                    <IconBadge icon={row.icon} severity={row.severity} />
                    <div className="min-w-0 flex-1">
                      <p className="text-sm leading-snug text-slate-100">
                        <span className="font-semibold text-slate-300">
                          {formatClockTime(row.at)}
                        </span>
                        <span className="text-slate-500"> — </span>
                        {row.text}
                      </p>
                    </div>
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>

        <p className="mt-8 flex items-center justify-center gap-1.5 text-[11px] text-slate-500">
          <ClipboardList className="h-3 w-3" />
          Lecture seule — réservé au propriétaire
        </p>

        <button
          type="button"
          onClick={() => void handleLogout()}
          className="mt-4 w-full rounded-lg border border-white/10 py-2 text-xs text-slate-400 hover:bg-white/5"
        >
          Déconnexion
        </button>
      </main>
    </div>
  );
}

export default function HistoriquePage() {
  return (
    <AuthGuard allowedRoles={['OWNER', 'ADMIN']} wrongRolePath="/assistant">
      <HistoriqueContent />
    </AuthGuard>
  );
}
