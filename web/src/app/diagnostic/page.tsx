'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  ArrowLeft,
  Activity,
  RefreshCw,
  Server,
  Wifi,
  WifiOff,
  Zap,
  AlertTriangle,
} from 'lucide-react';
import { AuthGuard } from '@/components/AuthGuard';
import { getDiagnostic, getMe, type AuthUser } from '@/lib/api';
import type { DiagnosticResponse } from '@/lib/types';
import { formatClockTime, formatDateTimeShort } from '@/lib/format';

function todayLocalYmd(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function statusFr(status: string): string {
  switch (status) {
    case 'IDLE':
      return 'Libre';
    case 'ACTIVE':
      return 'En séance';
    case 'MAYBE_ACTIVE':
      return 'Démarrage…';
    case 'MAYBE_FINISHED':
      return 'Fin en cours…';
    case 'OFFLINE':
      return 'Hors ligne';
    default:
      return status;
  }
}

function Section({
  title,
  icon,
  children,
}: {
  title: string;
  icon: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className="mb-5">
      <h2 className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-slate-400">
        {icon}
        {title}
      </h2>
      {children}
    </section>
  );
}

function DiagnosticContent() {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [from, setFrom] = useState(todayLocalYmd);
  const [to, setTo] = useState(todayLocalYmd);
  const [chairId, setChairId] = useState('');
  const [networkDays, setNetworkDays] = useState<7 | 30>(7);
  const [data, setData] = useState<DiagnosticResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await getDiagnostic({
        from,
        to,
        chairId: chairId || undefined,
        networkDays,
      });
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur de chargement');
      setData(null);
    } finally {
      setLoading(false);
    }
  }, [from, to, chairId, networkDays]);

  useEffect(() => {
    getMe().then(setUser).catch(() => {});
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-900 via-slate-800 to-slate-900 text-slate-100">
      <header className="sticky top-0 z-20 border-b border-white/10 bg-slate-900/95 backdrop-blur-md">
        <div className="mx-auto flex max-w-2xl items-center justify-between gap-2 px-3 py-3">
          <div className="flex min-w-0 items-center gap-2">
            <Link href="/" className="rounded-lg p-2 text-slate-400 hover:bg-white/10 hover:text-white">
              <ArrowLeft className="h-4 w-4" />
            </Link>
            <div className="min-w-0">
              <h1 className="truncate text-sm font-semibold text-white md:text-base">Diagnostic</h1>
              {user && <p className="truncate text-[11px] text-slate-400">{user.name}</p>}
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
        <section className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
          <label className="flex flex-col gap-1 text-[11px] text-slate-400">
            Du
            <input
              type="date"
              value={from}
              onChange={(e) => setFrom(e.target.value)}
              className="rounded-lg border border-white/10 bg-slate-950/60 px-2 py-2 text-sm text-white"
            />
          </label>
          <label className="flex flex-col gap-1 text-[11px] text-slate-400">
            Au
            <input
              type="date"
              value={to}
              onChange={(e) => setTo(e.target.value)}
              className="rounded-lg border border-white/10 bg-slate-950/60 px-2 py-2 text-sm text-white"
            />
          </label>
          <label className="flex flex-col gap-1 text-[11px] text-slate-400">
            Fauteuil
            <select
              value={chairId}
              onChange={(e) => setChairId(e.target.value)}
              className="rounded-lg border border-white/10 bg-slate-950/60 px-2 py-2 text-sm text-white"
            >
              <option value="">Tous</option>
              {(data?.chairs ?? []).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-[11px] text-slate-400">
            Réseau
            <select
              value={networkDays}
              onChange={(e) => setNetworkDays(Number(e.target.value) === 30 ? 30 : 7)}
              className="rounded-lg border border-white/10 bg-slate-950/60 px-2 py-2 text-sm text-white"
            >
              <option value={7}>7 jours</option>
              <option value={30}>30 jours</option>
            </select>
          </label>
        </section>

        {error && (
          <p className="mb-3 rounded-lg border border-rose-500/30 bg-rose-950/40 px-3 py-2 text-sm text-rose-200">
            {error}
          </p>
        )}

        {loading && !data && (
          <p className="py-12 text-center text-sm text-slate-400">Chargement…</p>
        )}

        {data && (
          <>
            <Section title="État des fauteuils" icon={<Activity className="h-3.5 w-3.5" />}>
              <ul className="space-y-2">
                {data.chairs.map((c) => (
                  <li
                    key={c.id}
                    className="rounded-xl border border-white/5 bg-white/[0.03] px-3 py-2.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-white">{c.name}</span>
                      <span
                        className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold ring-1 ${
                          c.isOnline
                            ? 'bg-emerald-500/15 text-emerald-300 ring-emerald-500/30'
                            : 'bg-rose-500/15 text-rose-300 ring-rose-500/30'
                        }`}
                      >
                        {c.isOnline ? <Wifi className="h-3 w-3" /> : <WifiOff className="h-3 w-3" />}
                        {c.isOnline ? 'En ligne' : 'Hors ligne'}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-slate-400">
                      {statusFr(c.status)}
                      {' · '}
                      {c.currentPowerWatts != null
                        ? `${c.currentPowerWatts.toFixed(1)} W`
                        : '— W'}
                      {' · Relais '}
                      {c.relayIsOn == null ? '?' : c.relayIsOn ? 'ON' : 'OFF'}
                    </p>
                    <p className="text-[11px] text-slate-500">
                      Vu : {c.lastSeenAt ? formatDateTimeShort(c.lastSeenAt) : '—'}
                      {c.activeSession
                        ? ` · Séance depuis ${formatClockTime(c.activeSession.startedAt)}`
                        : ''}
                    </p>
                  </li>
                ))}
              </ul>
            </Section>

            <Section title="Santé serveur / poller" icon={<Server className="h-3.5 w-3.5" />}>
              <div className="rounded-xl border border-white/5 bg-white/[0.03] px-3 py-2.5 text-sm">
                <p>
                  Dernière vérif. :{' '}
                  <span className="text-slate-200">
                    {data.poller.lastPollAt
                      ? formatDateTimeShort(data.poller.lastPollAt)
                      : 'aucune'}
                  </span>
                </p>
                <p className="mt-1 text-xs text-slate-400">
                  Dernier démarrage serveur : {formatDateTimeShort(data.poller.processStartedAt)} (
                  {Math.floor(data.poller.uptimeSeconds / 3600)} h{' '}
                  {Math.floor((data.poller.uptimeSeconds % 3600) / 60)} min)
                </p>
                {data.poller.gaps.length === 0 ? (
                  <p className="mt-2 text-xs text-emerald-400">Aucun trou de vérification récent</p>
                ) : (
                  <ul className="mt-2 space-y-1">
                    {data.poller.gaps.slice(0, 5).map((g) => (
                      <li key={g.id} className="text-xs text-amber-300">
                        {formatDateTimeShort(g.at)} — trou de {g.gapLabel ?? '?'}
                      </li>
                    ))}
                  </ul>
                )}
                {data.poller.heartbeats.length > 0 && (
                  <p className="mt-2 text-[11px] text-slate-500">
                    Dernier battement enregistré :{' '}
                    {formatDateTimeShort(data.poller.heartbeats[0]!.at)}
                  </p>
                )}
              </div>
            </Section>

            <Section
              title={`Réseau Wi-Fi (${data.network.days} j)`}
              icon={<WifiOff className="h-3.5 w-3.5" />}
            >
              <ul className="space-y-2">
                {data.network.chairs.map((n) => (
                  <li
                    key={n.chairId}
                    className="flex items-center justify-between gap-2 rounded-xl border border-white/5 bg-white/[0.03] px-3 py-2 text-sm"
                  >
                    <span className="font-medium text-white">{n.chairName}</span>
                    <span className="text-right text-xs text-slate-400">
                      {n.offlineCount} coupure{n.offlineCount > 1 ? 's' : ''}
                      <br />
                      total {n.totalOfflineLabel} · max {n.longestOfflineLabel}
                    </span>
                  </li>
                ))}
              </ul>
            </Section>

            <Section title="Séances à anomalie" icon={<AlertTriangle className="h-3.5 w-3.5" />}>
              {data.anomalies.length === 0 ? (
                <p className="text-sm text-slate-500">Aucune anomalie sur la période.</p>
              ) : (
                <ul className="space-y-2">
                  {data.anomalies.map((a) => (
                    <li
                      key={a.id}
                      className="rounded-xl border border-amber-500/20 bg-amber-950/20 px-3 py-2.5"
                    >
                      <p className="text-sm text-slate-100">
                        <span className="font-semibold">{a.chairName}</span>
                        {' · '}
                        {formatDateTimeShort(a.startedAt)}
                        {a.durationSeconds != null
                          ? ` · ${Math.round(a.durationSeconds / 60)} min`
                          : ''}
                      </p>
                      <p className="mt-1 text-xs text-amber-200">{a.causeProbable}</p>
                    </li>
                  ))}
                </ul>
              )}
            </Section>

            <Section title="Chronologie des événements" icon={<Zap className="h-3.5 w-3.5" />}>
              {data.timeline.length === 0 ? (
                <p className="text-sm text-slate-500">Aucun événement.</p>
              ) : (
                <ul className="space-y-1.5">
                  {data.timeline.slice(0, 80).map((e) => (
                    <li
                      key={e.id}
                      className="rounded-lg border border-white/5 bg-white/[0.02] px-3 py-2 text-xs"
                    >
                      <span className="font-semibold text-slate-300">
                        {formatClockTime(e.at)}
                      </span>
                      <span className="text-slate-500"> — </span>
                      <span className="text-slate-200">{e.chairName}</span>
                      <span className="text-slate-500"> · </span>
                      <span className="text-slate-100">{e.labelFr}</span>
                      {e.powerWatts != null && (
                        <span className="text-slate-500"> ({e.powerWatts.toFixed(0)} W)</span>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </Section>

            <p className="mt-6 text-center text-[11px] text-slate-500">
              Lecture seule — réservé au propriétaire · pour l’historique simple voir{' '}
              <Link href="/historique" className="text-slate-300 underline">
                Historique des opérations
              </Link>
            </p>
          </>
        )}
      </main>
    </div>
  );
}

export default function DiagnosticPage() {
  return (
    <AuthGuard allowedRoles={['OWNER']} wrongRolePath="/">
      <DiagnosticContent />
    </AuthGuard>
  );
}
