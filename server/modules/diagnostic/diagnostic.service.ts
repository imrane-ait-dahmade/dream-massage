/**
 * OWNER Diagnostic — read-only snapshot to distinguish Shelly / Wi-Fi / server / power / app.
 */
import { prisma } from '../../prisma';
import { getTimezone, getDayBoundsUtc } from '../../utils/time';
import { addCalendarDays, todayBusinessDate } from '../dashboard/date-range';
import { getAllChairMem, isRuntimeHydrated } from '../chairs/chair-runtime-cache';
import { getLastShellySyncAt } from '../../jobs/shelly-sync.job';
import {
  aggregateNetworkStats,
  buildOfflineIntervals,
  chairEventLabelFr,
  countSimultaneousLowPowerChairs,
  formatDurationFr,
  probableCauseFromAnomaly,
} from './diagnostic.logic';

const PROCESS_STARTED_AT = new Date();

const ANOMALY_FRAGMENTS = [
  'NO_OPEN_SHIFT',
  'OFFLINE_DURING_SESSION',
  'OFFLINE_ENERGY_RECONSTRUCTED',
  'LATE_DETECTION',
  'LATE_START_RECONSTRUCTED',
  'MAX_DURATION_EXCEEDED',
  'STALE_RECOVERY',
  'ATTACHED_LATE',
  'TOO_SHORT',
  'TOO_LONG',
];

const TIMELINE_TYPES = [
  'START_DETECTED',
  'START_CONFIRMED',
  'START_CANCELLED',
  'SESSION_STARTED',
  'LOW_POWER_DETECTED',
  'POWER_RECOVERED',
  'END_CONFIRMED',
  'SESSION_FINISHED',
  'DEVICE_OFFLINE',
  'DEVICE_ONLINE',
  'SESSION_BLOCKED_NO_SHIFT',
  'SESSION_ATTACHED_TO_SHIFT',
];

export type DiagnosticQuery = {
  from?: string;
  to?: string;
  chairId?: string;
  networkDays?: 7 | 30;
};

function resolveDayRange(from?: string, to?: string): { gte: Date; lt: Date; from: string; to: string } {
  const tz = getTimezone();
  const today = todayBusinessDate(tz);
  const f = from && /^\d{4}-\d{2}-\d{2}$/.test(from) ? from : today;
  let t = to && /^\d{4}-\d{2}-\d{2}$/.test(to) ? to : f;
  if (t < f) t = f;
  return {
    from: f,
    to: t,
    gte: getDayBoundsUtc(f, tz).start,
    lt: getDayBoundsUtc(addCalendarDays(t, 1), tz).start,
  };
}

export class DiagnosticService {
  async getSnapshot(query: DiagnosticQuery = {}) {
    const now = new Date();
    const nowMs = now.getTime();
    const range = resolveDayRange(query.from, query.to);
    const networkDays = query.networkDays === 30 ? 30 : 7;
    const networkFrom = addCalendarDays(todayBusinessDate(), -networkDays + 1);
    const networkGte = getDayBoundsUtc(networkFrom, getTimezone()).start;

    const chairsDb = await prisma.chair.findMany({
      where: { isEnabled: true },
      select: {
        id: true,
        name: true,
        displayName: true,
        status: true,
        isOnline: true,
        currentPowerWatts: true,
        relayIsOn: true,
        currentSessionId: true,
        lastOnlineAt: true,
        lastSyncedAt: true,
        offlineSince: true,
        sessions: {
          where: { status: 'ACTIVE' },
          take: 1,
          orderBy: { startedAt: 'desc' },
          select: { id: true, startedAt: true, anomalyType: true },
        },
      },
      orderBy: { name: 'asc' },
    });

    const memById = isRuntimeHydrated()
      ? new Map(getAllChairMem().map((c) => [c.id, c]))
      : new Map();

    const chairs = chairsDb.map((c) => {
      const mem = memById.get(c.id);
      const power = mem?.currentPowerWatts ?? c.currentPowerWatts;
      const isOnline = mem?.isOnline ?? c.isOnline;
      const relayIsOn = mem?.relayIsOn ?? c.relayIsOn;
      const lastSeen = mem?.lastSyncedAt ?? c.lastSyncedAt ?? c.lastOnlineAt;
      const active = c.sessions[0] ?? null;
      return {
        id: c.id,
        name: c.name,
        displayName: c.displayName,
        status: mem?.status ?? c.status,
        isOnline,
        lastSeenAt: lastSeen?.toISOString() ?? null,
        currentPowerWatts: power,
        relayIsOn,
        offlineSince: (mem?.offlineSince ?? c.offlineSince)?.toISOString() ?? null,
        activeSession: active
          ? {
              id: active.id,
              startedAt: active.startedAt.toISOString(),
              anomalyType: active.anomalyType,
            }
          : null,
      };
    });

    const chairFilter = query.chairId ? { chairId: query.chairId } : {};

    const [timelineRows, networkEvents, pollerLogs, anomalySessions, recentLowPower] =
      await Promise.all([
        prisma.chairEvent.findMany({
          where: {
            createdAt: { gte: range.gte, lt: range.lt },
            eventType: { in: TIMELINE_TYPES },
            ...chairFilter,
          },
          select: {
            id: true,
            chairId: true,
            sessionId: true,
            eventType: true,
            message: true,
            powerWatts: true,
            createdAt: true,
            chair: { select: { name: true } },
          },
          orderBy: { createdAt: 'desc' },
          take: 300,
        }),
        prisma.chairEvent.findMany({
          where: {
            createdAt: { gte: networkGte },
            eventType: { in: ['DEVICE_OFFLINE', 'DEVICE_ONLINE'] },
          },
          select: { chairId: true, eventType: true, createdAt: true },
          orderBy: { createdAt: 'asc' },
          take: 5000,
        }),
        prisma.deviceLog.findMany({
          where: {
            createdAt: { gte: networkGte },
            eventType: { in: ['POLLER_GAP', 'POLLER_HEARTBEAT'] },
          },
          select: {
            id: true,
            eventType: true,
            message: true,
            rawData: true,
            createdAt: true,
            severity: true,
          },
          orderBy: { createdAt: 'desc' },
          take: 200,
        }),
        prisma.chairSession.findMany({
          where: {
            OR: [
              { endedAt: { gte: range.gte, lt: range.lt } },
              { startedAt: { gte: range.gte, lt: range.lt }, status: 'ACTIVE' },
            ],
            anomalyType: { not: null },
            ...chairFilter,
          },
          select: {
            id: true,
            chairId: true,
            startedAt: true,
            endedAt: true,
            durationSeconds: true,
            anomalyType: true,
            billingStatus: true,
            status: true,
            chair: { select: { name: true } },
          },
          orderBy: { startedAt: 'desc' },
          take: 100,
        }),
        prisma.chairEvent.findMany({
          where: {
            createdAt: { gte: range.gte, lt: range.lt },
            eventType: { in: ['LOW_POWER_DETECTED', 'DEVICE_OFFLINE', 'END_CONFIRMED', 'SESSION_FINISHED'] },
          },
          select: { chairId: true, eventType: true, createdAt: true },
          orderBy: { createdAt: 'asc' },
          take: 2000,
        }),
      ]);

    const timeline = timelineRows.map((e) => ({
      id: e.id,
      at: e.createdAt.toISOString(),
      chairId: e.chairId,
      chairName: e.chair.name,
      eventType: e.eventType,
      labelFr: chairEventLabelFr(e.eventType),
      powerWatts: e.powerWatts,
      message: e.message,
      sessionId: e.sessionId,
    }));

    const intervals = buildOfflineIntervals(
      networkEvents.map((e) => ({
        chairId: e.chairId,
        eventType: e.eventType,
        atMs: e.createdAt.getTime(),
      })),
      nowMs,
    );
    const chairIds = chairsDb.map((c) => c.id);
    const networkStats = aggregateNetworkStats(intervals, chairIds).map((s) => {
      const name = chairsDb.find((c) => c.id === s.chairId)?.name ?? s.chairId;
      return {
        chairId: s.chairId,
        chairName: name,
        offlineCount: s.offlineCount,
        totalOfflineMs: s.totalOfflineMs,
        totalOfflineLabel: formatDurationFr(s.totalOfflineMs),
        longestOfflineMs: s.longestOfflineMs,
        longestOfflineLabel: formatDurationFr(s.longestOfflineMs),
      };
    });

    const lowPowerEvents = recentLowPower.map((e) => ({
      chairId: e.chairId,
      eventType: e.eventType,
      atMs: e.createdAt.getTime(),
    }));

    const anomalies = anomalySessions
      .filter((s) => {
        const a = s.anomalyType ?? '';
        return ANOMALY_FRAGMENTS.some((f) => a.includes(f));
      })
      .map((s) => {
        const atMs = (s.endedAt ?? s.startedAt).getTime();
        const sim = countSimultaneousLowPowerChairs(lowPowerEvents, atMs);
        const cause = probableCauseFromAnomaly(s.anomalyType, {
          simultaneousLowPowerChairCount: sim,
        });
        return {
          id: s.id,
          chairId: s.chairId,
          chairName: s.chair.name,
          startedAt: s.startedAt.toISOString(),
          endedAt: s.endedAt?.toISOString() ?? null,
          durationSeconds: s.durationSeconds,
          anomalyType: s.anomalyType,
          billingStatus: s.billingStatus,
          status: s.status,
          causeProbable: cause.labelFr,
          causeKind: cause.kind,
        };
      });

    const lastSync = getLastShellySyncAt();
    const poller = {
      lastPollAt: lastSync?.toISOString() ?? null,
      processStartedAt: PROCESS_STARTED_AT.toISOString(),
      uptimeSeconds: Math.floor(process.uptime()),
      gaps: pollerLogs
        .filter((l) => l.eventType === 'POLLER_GAP')
        .map((l) => {
          const raw = l.rawData as { gapMs?: number } | null;
          const gapMs = typeof raw?.gapMs === 'number' ? raw.gapMs : null;
          return {
            id: l.id,
            at: l.createdAt.toISOString(),
            gapMs,
            gapLabel: gapMs != null ? formatDurationFr(gapMs) : null,
            message: l.message,
          };
        }),
      heartbeats: pollerLogs
        .filter((l) => l.eventType === 'POLLER_HEARTBEAT')
        .slice(0, 40)
        .map((l) => ({
          id: l.id,
          at: l.createdAt.toISOString(),
          message: l.message,
        })),
    };

    return {
      generatedAt: now.toISOString(),
      from: range.from,
      to: range.to,
      networkDays,
      chairs,
      timeline,
      network: {
        days: networkDays,
        from: networkFrom,
        chairs: networkStats,
      },
      poller,
      anomalies,
    };
  }
}

export const diagnosticService = new DiagnosticService();
