import { elapsedSeconds, nowISO, getTimezone, getBusinessDate, toWallClockUtcDate } from '../../utils/time';
import { prisma } from '../../prisma';
import { SESSION_OPERATIONAL_WHERE } from '../archive/archive-filters';
import { cacheGet, cacheSet, cacheInvalidate } from '../../utils/memory-cache';
import { usageMetrics } from '../../utils/usage-metrics';
import {
  withDbCircuit,
  DbUnavailableError,
  allowDbAttempt,
} from '../../utils/db-circuit-breaker';
import { getAllChairMem, isRuntimeHydrated } from '../chairs/chair-runtime-cache';
import { env } from '../../config/env';
import { logger } from '../../utils/logger';
import { buildDateRangeFilter, resolvePresetDates } from './date-range';
import { d2, sessionRevenue, type MetricsSession } from './session-metrics.logic';

export type ChairStatus =
  | 'IDLE'
  | 'MAYBE_ACTIVE'
  | 'ACTIVE'
  | 'MAYBE_FINISHED'
  | 'OFFLINE'
  | 'ERROR'
  | 'MAINTENANCE';

export interface ChairState {
  id: string;
  name: string;
  displayName: string | null;
  status: ChairStatus;
  powerWatts: number;
  isOnline: boolean;
  sessionStartedAt: string | null;
  elapsedSeconds: number;
  warning: string | null;
}

export interface OpenShift {
  id: string;
  staffMemberName: string;
  startedAt: string;
}

export interface DashboardState {
  serverTime: string;
  connection: 'mock' | 'live';
  todayStats: {
    expectedRevenue: number;
    sessionsCount: number;
    activeChairs: number;
    offlineChairs: number;
  };
  openShift: OpenShift | null;
  chairs: ChairState[];
}

/** Full payload cache (non-hydrated path / short REST bursts). */
const STATE_CACHE_KEY = 'dashboard:state';
/** DB-backed revenue + open shift — kept DASHBOARD_META_CACHE_TTL_MS, dropped on invalidation or day change. */
const META_CACHE_KEY = 'dashboard:db-meta';

type DashboardDbMeta = {
  expectedRevenue: number;
  sessionsCount: number;
  openShift: OpenShift | null;
  /** Start of the "today" window the totals were computed for. */
  dayStartMs: number;
};

function todayStartDate(): Date {
  const todayStart = new Date();
  todayStart.setHours(0, 0, 0, 0);
  return todayStart;
}

function warningFor(status: ChairStatus): string | null {
  if (status === 'MAYBE_FINISHED') return 'Possible end detected';
  if (status === 'OFFLINE') return 'Device unreachable';
  if (status === 'ERROR') return 'Device error';
  return null;
}

export class DashboardService {
  /**
   * Returns live dashboard state.
   * When chair runtime is hydrated: chairs always from memory (no Prisma);
   * today revenue / open shift from a longer meta cache (invalidated on transitions).
   * Throws DbUnavailableError when DB is down — never a fake empty dashboard.
   */
  async getState(): Promise<DashboardState> {
    if (isRuntimeHydrated()) {
      return this._stateFromMemory();
    }

    const cached = cacheGet<DashboardState>(STATE_CACHE_KEY);
    if (cached) {
      usageMetrics.incr('cacheHits');
      return cached;
    }
    usageMetrics.incr('cacheMisses');

    try {
      const state = await withDbCircuit(() => this._dbState());
      cacheSet(STATE_CACHE_KEY, state, env.DASHBOARD_CACHE_TTL_MS);
      return state;
    } catch (err) {
      if (err instanceof DbUnavailableError) throw err;
      console.error('[dashboard] DB read failed:', err instanceof Error ? err.message : String(err));
      throw new DbUnavailableError('Database temporarily unavailable', 60);
    }
  }

  invalidateCache(): void {
    cacheInvalidate(STATE_CACHE_KEY);
    cacheInvalidate(META_CACHE_KEY);
  }

  private _memoryChairs(): ChairState[] {
    return getAllChairMem().map((c) => {
      const status = c.status as ChairStatus;
      return {
        id: c.id,
        name: c.name,
        displayName: c.displayName,
        status,
        powerWatts: c.currentPowerWatts ?? 0,
        isOnline: c.isOnline,
        sessionStartedAt: c.session ? c.session.startedAt.toISOString() : null,
        elapsedSeconds: c.session ? elapsedSeconds(c.session.startedAt) : 0,
        warning: warningFor(status),
      };
    });
  }

  /** Hydrated path: live chairs from memory; Prisma only for cached today/shift meta. */
  private async _stateFromMemory(): Promise<DashboardState> {
    const chairs = this._memoryChairs();
    const activeChairs = chairs.filter((c) => c.status === 'ACTIVE').length;
    const offlineChairs = chairs.filter((c) => c.status === 'OFFLINE').length;

    let meta = cacheGet<DashboardDbMeta>(META_CACHE_KEY);
    if (meta && meta.dayStartMs !== todayStartDate().getTime()) meta = undefined;
    if (meta) {
      usageMetrics.incr('cacheHits');
      return {
        serverTime: nowISO(),
        connection: 'live',
        todayStats: {
          expectedRevenue: meta.expectedRevenue,
          sessionsCount: meta.sessionsCount,
          activeChairs,
          offlineChairs,
        },
        openShift: meta.openShift,
        chairs,
      };
    }

    usageMetrics.incr('cacheMisses');

    if (!allowDbAttempt()) {
      return {
        serverTime: nowISO(),
        connection: 'live',
        todayStats: {
          expectedRevenue: 0,
          sessionsCount: 0,
          activeChairs,
          offlineChairs,
        },
        openShift: null,
        chairs,
      };
    }

    try {
      meta = await withDbCircuit(() => this._fetchDbMeta());
      cacheSet(META_CACHE_KEY, meta, env.DASHBOARD_META_CACHE_TTL_MS);
      return {
        serverTime: nowISO(),
        connection: 'live',
        todayStats: {
          expectedRevenue: meta.expectedRevenue,
          sessionsCount: meta.sessionsCount,
          activeChairs,
          offlineChairs,
        },
        openShift: meta.openShift,
        chairs,
      };
    } catch (err) {
      if (err instanceof DbUnavailableError) throw err;
      console.error('[dashboard] DB read failed:', err instanceof Error ? err.message : String(err));
      throw new DbUnavailableError('Database temporarily unavailable', 60);
    }
  }

  private async _fetchDbMeta(): Promise<DashboardDbMeta> {
    usageMetrics.incr('dbReads', 2);
    usageMetrics.incr('dashboardDbHits');
    const hits = usageMetrics.snapshot().dashboardDbHits;
    logger.info(`[dashboard] DB hit for getState meta (dashboardDbHits=${hits})`);
    return this._queryDbMeta();
  }

  private async _dbState(): Promise<DashboardState> {
    usageMetrics.incr('dbReads', 3);
    usageMetrics.incr('dashboardDbHits');
    const hits = usageMetrics.snapshot().dashboardDbHits;
    logger.info(`[dashboard] DB hit for full getState (dashboardDbHits=${hits})`);

    const dbChairs = await prisma.chair.findMany({
      where: { isEnabled: true },
      orderBy: { name: 'asc' },
      select: {
        id: true,
        name: true,
        displayName: true,
        status: true,
        currentPowerWatts: true,
        isOnline: true,
        sessions: {
          where: { status: 'ACTIVE' },
          take: 1,
          orderBy: { startedAt: 'desc' },
          select: { startedAt: true },
        },
      },
    });

    const chairs = dbChairs.map((c) => {
      const session = c.sessions[0] ?? null;
      const status = c.status as ChairStatus;
      return {
        id: c.id,
        name: c.name,
        displayName: c.displayName,
        status,
        powerWatts: c.currentPowerWatts ?? 0,
        isOnline: c.isOnline,
        sessionStartedAt: session ? session.startedAt.toISOString() : null,
        elapsedSeconds: session ? elapsedSeconds(session.startedAt) : 0,
        warning: warningFor(status),
      };
    });

    const meta = await this._queryDbMeta();
    const activeChairs = chairs.filter((c) => c.status === 'ACTIVE').length;
    const offlineChairs = chairs.filter((c) => c.status === 'OFFLINE').length;

    return {
      serverTime: nowISO(),
      connection: 'live',
      todayStats: {
        expectedRevenue: meta.expectedRevenue,
        sessionsCount: meta.sessionsCount,
        activeChairs,
        offlineChairs,
      },
      openShift: meta.openShift,
      chairs,
    };
  }

  private async _queryDbMeta(): Promise<DashboardDbMeta> {
    const todayStart = todayStartDate();

    const todayAgg = await prisma.chairSession.aggregate({
      where: {
        ...SESSION_OPERATIONAL_WHERE,
        startedAt: { gte: todayStart },
        status: { notIn: ['CANCELLED'] },
      },
      _count: { _all: true },
      _sum: { expectedAmount: true },
    });

    const shiftRow = await prisma.shift.findFirst({
      where: { status: 'OPEN', endedAt: null },
      select: {
        id: true,
        startedAt: true,
        staffMember: { select: { name: true } },
      },
      orderBy: { startedAt: 'desc' },
    });

    return {
      expectedRevenue: Math.round(Number(todayAgg._sum.expectedAmount ?? 0) * 100) / 100,
      sessionsCount: todayAgg._count._all,
      openShift: shiftRow
        ? {
            id: shiftRow.id,
            staffMemberName: shiftRow.staffMember.name,
            startedAt: shiftRow.startedAt.toISOString(),
          }
        : null,
      dayStartMs: todayStart.getTime(),
    };
  }
}

export interface RevenueStats {
  period: string;
  labels: string[];
  revenue: number[];
  sessions: number[];
  totalRevenue: number;
  totalSessions: number;
}

function toLocalDate(date: Date, tz: string): Date {
  return toWallClockUtcDate(date, tz);
}

const REVENUE_STATS_BATCH = 1000;

export class RevenueStatsService {
  async get(period: string): Promise<RevenueStats> {
    const cacheKey = `dashboard:revenue:${period}`;
    const cached = cacheGet<RevenueStats>(cacheKey);
    if (cached) return cached;

    const stats = await withDbCircuit(() => this._compute(period));
    cacheSet(cacheKey, stats, env.DASHBOARD_CACHE_TTL_MS);
    return stats;
  }

  private async _compute(period: string): Promise<RevenueStats> {
    usageMetrics.incr('dbReads');
    const tz = getTimezone();
    const today = getBusinessDate(tz);

    // Map chart period → same preset date range as home dashboard
    const preset =
      period === 'day' ? 'today' :
      period === 'week' ? 'week' :
      period === 'month' ? 'month' : 'year';
    const { from, to } = resolvePresetDates(preset, today);
    const { gte: startUTC, lt: endUTC } = buildDateRangeFilter(from, to, tz);

    let labels: string[];
    let bucketCount: number;
    let getBucket: (local: Date) => number;

    if (period === 'day') {
      bucketCount = 24;
      labels = Array.from({ length: 24 }, (_, i) => `${i.toString().padStart(2, '0')}h`);
      getBucket = (d) => d.getUTCHours();
    } else if (period === 'week') {
      bucketCount = 7;
      labels = ['Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam', 'Dim'];
      getBucket = (d) => (d.getUTCDay() + 6) % 7;
    } else if (period === 'month') {
      const [y, mo] = from.split('-').map(Number);
      const daysInMonth = new Date(Date.UTC(y, mo, 0)).getUTCDate();
      bucketCount = daysInMonth;
      labels = Array.from({ length: daysInMonth }, (_, i) => String(i + 1));
      getBucket = (d) => d.getUTCDate() - 1;
    } else {
      bucketCount = 12;
      labels = ['Jan', 'Fév', 'Mar', 'Avr', 'Mai', 'Juin', 'Juil', 'Aoû', 'Sep', 'Oct', 'Nov', 'Déc'];
      getBucket = (d) => d.getUTCMonth();
    }

    const revenue = new Array<number>(bucketCount).fill(0);
    const sessionCounts = new Array<number>(bucketCount).fill(0);

    // Stream all sessions in range — no silent total limit (previously take: 5000).
    let cursorId: string | undefined;
    for (;;) {
      const rows = await prisma.chairSession.findMany({
        where: {
          ...SESSION_OPERATIONAL_WHERE,
          startedAt: { gte: startUTC, lt: endUTC },
          status: { notIn: ['CANCELLED'] },
        },
        select: {
          id: true,
          startedAt: true,
          status: true,
          expectedAmount: true,
          correctedAmount: true,
        },
        orderBy: [{ startedAt: 'asc' }, { id: 'asc' }],
        take: REVENUE_STATS_BATCH,
        ...(cursorId ? { cursor: { id: cursorId }, skip: 1 } : {}),
      });
      if (rows.length === 0) break;

      for (const s of rows) {
        const local = toLocalDate(s.startedAt, tz);
        const bucket = getBucket(local);
        if (bucket >= 0 && bucket < bucketCount) {
          const metrics: MetricsSession = {
            id: s.id,
            chairId: '',
            shiftId: null,
            status: s.status,
            startedAt: s.startedAt,
            durationSeconds: null,
            expectedAmount: s.expectedAmount != null ? Number(s.expectedAmount) : null,
            correctedAmount: s.correctedAmount != null ? Number(s.correctedAmount) : null,
            anomalyType: null,
            billingStatus: 'CALCULATED',
            matchedPlanId: null,
            matchedPlanName: null,
          };
          revenue[bucket] += sessionRevenue(metrics);
          sessionCounts[bucket]++;
        }
      }

      cursorId = rows[rows.length - 1]!.id;
      if (rows.length < REVENUE_STATS_BATCH) break;
    }

    const roundedRevenue = revenue.map(d2);
    return {
      period,
      labels,
      revenue: roundedRevenue,
      sessions: sessionCounts,
      totalRevenue: d2(roundedRevenue.reduce((a, b) => a + b, 0)),
      totalSessions: sessionCounts.reduce((a, b) => a + b, 0),
    };
  }
}

export const dashboardService = new DashboardService();
export const revenueStatsService = new RevenueStatsService();
