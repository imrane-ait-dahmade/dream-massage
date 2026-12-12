'use client';

import Link from 'next/link';
import { Settings, LogOut, Wifi, WifiOff, RefreshCw, ClipboardList, Wallet, History, Activity } from 'lucide-react';
import type { AuthUser } from '@/lib/api';
import type { ConnectionStatus } from '@/hooks/useDashboard';
import { formatClockTime } from '@/lib/format';

interface Props {
  user: AuthUser | null;
  connStatus: ConnectionStatus;
  lastUpdated: Date | null;
  onLogout: () => void;
  pendingPlanChangeCount?: number;
  pendingCashChangeCount?: number;
}

export function DashboardHeader({
  user,
  connStatus,
  lastUpdated,
  onLogout,
  pendingPlanChangeCount = 0,
  pendingCashChangeCount = 0,
}: Props) {
  return (
    <>
      {/* Sticky navbar */}
      <header className="sticky top-0 z-20 border-b border-white/10 bg-slate-900/95 backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-2 px-2 py-1.5 md:gap-3 md:px-4 md:py-3">
          {/* Logo + title */}
          <div className="flex items-center gap-2">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/logo.png" alt="Dream Care" className="h-7 w-auto md:h-8" />
            <div className="flex items-baseline gap-1.5">
              <span className="text-sm font-bold text-white md:text-base">Dream Care</span>
              {user && (
                <span className="hidden rounded-full bg-blue-500/20 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-blue-300 ring-1 ring-blue-500/30 md:inline-flex">
                  {user.role === 'OWNER' ? 'Owner' : 'Admin'}
                </span>
              )}
            </div>
          </div>

          {/* Right actions */}
          <div className="flex items-center gap-0.5 md:gap-1">
            {user?.role === 'OWNER' && (
              <>
                <Link
                  href="/historique"
                  className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-white/10 hover:text-white md:p-2"
                  title="Historique des opérations"
                >
                  <History className="h-4 w-4" />
                </Link>
                <Link
                  href="/diagnostic"
                  className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-white/10 hover:text-white md:p-2"
                  title="Diagnostic"
                >
                  <Activity className="h-4 w-4" />
                </Link>
              </>
            )}

            <Link
              href={pendingCashChangeCount > 0 ? '/cash-change-requests' : '/caisses'}
              className="relative rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-white/10 hover:text-white md:p-2"
              title={
                pendingCashChangeCount > 0
                  ? 'Corrections de caisse en attente'
                  : 'Caisses'
              }
            >
              <Wallet className="h-4 w-4" />
              {pendingCashChangeCount > 0 && (
                <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-amber-500 px-1 text-[9px] font-bold text-slate-900">
                  {pendingCashChangeCount > 9 ? '9+' : pendingCashChangeCount}
                </span>
              )}
            </Link>

            <Link
              href="/plan-change-requests"
              className="relative rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-white/10 hover:text-white md:p-2"
              title="Demandes de modification"
            >
              <ClipboardList className="h-4 w-4" />
              {pendingPlanChangeCount > 0 && (
                <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-amber-500 px-1 text-[9px] font-bold text-slate-900">
                  {pendingPlanChangeCount > 9 ? '9+' : pendingPlanChangeCount}
                </span>
              )}
            </Link>

            <Link
              href="/settings"
              className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-white/10 hover:text-white md:p-2"
              title="Paramétrages"
            >
              <Settings className="h-4 w-4" />
            </Link>

            <ConnectionPill status={connStatus} lastUpdated={lastUpdated} />

            <button
              onClick={onLogout}
              className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-white/10 hover:text-white md:p-2"
              title="Déconnexion"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>
      </header>
    </>
  );
}

function ConnectionPill({
  status,
  lastUpdated,
}: {
  status: ConnectionStatus;
  lastUpdated: Date | null;
}) {
  if (status === 'connected') {
    return (
      <div className="flex items-center gap-1.5 rounded-full bg-emerald-500/15 px-2.5 py-1 text-xs font-semibold text-emerald-400 ring-1 ring-emerald-500/25">
        <Wifi className="h-3 w-3" />
        <span className="hidden sm:block">Connecté</span>
      </div>
    );
  }
  if (status === 'connecting') {
    return (
      <div className="flex items-center gap-1.5 rounded-full bg-blue-500/15 px-2.5 py-1 text-xs font-semibold text-blue-400 ring-1 ring-blue-500/25">
        <RefreshCw className="h-3 w-3 animate-spin" />
        <span className="hidden sm:block">Connexion…</span>
      </div>
    );
  }
  if (status === 'unavailable') {
    return (
      <div className="flex items-center gap-1.5 rounded-full bg-amber-500/15 px-2.5 py-1 text-xs font-semibold text-amber-300 ring-1 ring-amber-500/25">
        <WifiOff className="h-3 w-3" />
        <span className="hidden sm:block">Indisponible</span>
      </div>
    );
  }
  return (
    <div
      className="flex items-center gap-1.5 rounded-full bg-red-500/15 px-2.5 py-1 text-xs font-semibold text-red-400 ring-1 ring-red-500/25"
      title={
        lastUpdated
          ? `Dernière MAJ : ${formatClockTime(lastUpdated, true)}`
          : undefined
      }
    >
      <WifiOff className="h-3 w-3" />
      <span className="hidden sm:block">Déconnecté</span>
    </div>
  );
}
