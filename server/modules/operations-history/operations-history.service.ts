/**
 * Owner-facing chronological operations feed (plain French narratives).
 * Read-only aggregation of chair events, shifts, plan changes, reviews, poller gaps.
 */
import { prisma } from '../../prisma';
import { getTimezone, getDayBoundsUtc, getBusinessDate } from '../../utils/time';
import {
  isValidBusinessDate,
  addCalendarDays,
  todayBusinessDate,
} from '../dashboard/date-range';
import {
  mergeAndSortOpsItems,
  narrateChairEvent,
  narratePlanChangeEvent,
  narratePollerGap,
  narrateReviewSession,
  narrateShiftEvent,
  selectChairEventsForHistory,
  type OpsHistoryItem,
  type RawChairOpsEvent,
} from './operations-history.logic';

const CHAIR_EVENT_TYPES = [
  'SESSION_STARTED',
  'START_CONFIRMED',
  'START_DETECTED',
  'SESSION_FINISHED',
  'END_CONFIRMED',
  'DEVICE_OFFLINE',
  'DEVICE_ONLINE',
  'SESSION_BLOCKED_NO_SHIFT',
  'SESSION_ATTACHED_TO_SHIFT',
] as const;

const REVIEW_ANOMALY_FRAGMENTS = [
  'OFFLINE_DURING_SESSION',
  'OFFLINE_ENERGY_RECONSTRUCTED',
  'LATE_DETECTION',
  'LATE_START_RECONSTRUCTED',
  'NO_OPEN_SHIFT',
  'MAX_DURATION_EXCEEDED',
];

export type OperationsHistoryQuery = {
  from?: string; // YYYY-MM-DD
  to?: string;
  chairId?: string;
  limit?: number;
};

export type OperationsHistoryResponse = {
  items: Array<OpsHistoryItem & { at: string; dayKey: string }>;
  from: string;
  to: string;
  /** Business timezone used for dayKey / from-to bounds (e.g. Africa/Casablanca). */
  timezone: string;
  chairs: Array<{ id: string; name: string }>;
};

function resolveRange(query: OperationsHistoryQuery): { from: string; to: string; gte: Date; lt: Date } {
  const tz = getTimezone();
  const today = todayBusinessDate(tz);
  const from = isValidBusinessDate(query.from) ? query.from : today;
  const to = isValidBusinessDate(query.to) ? query.to : from;
  const ordered = from <= to ? { from, to } : { from: to, to: from };
  const gte = getDayBoundsUtc(ordered.from, tz).start;
  const lt = getDayBoundsUtc(addCalendarDays(ordered.to, 1), tz).start;
  return { ...ordered, gte, lt };
}

function toAmount(value: unknown): number | null {
  if (value == null) return null;
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : null;
}

export class OperationsHistoryService {
  async list(query: OperationsHistoryQuery = {}): Promise<OperationsHistoryResponse> {
    const tz = getTimezone();
    const { from, to, gte, lt } = resolveRange(query);
    const limit = Math.min(Math.max(query.limit ?? 200, 1), 500);
    const chairFilter = query.chairId ? { chairId: query.chairId } : {};

    const chairs = await prisma.chair.findMany({
      where: { isEnabled: true },
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
    });
    const chairNameById = new Map(chairs.map((c) => [c.id, c.name]));

    const [chairEvents, shiftsOpened, shiftsClosed, planChanges, reviewSessions, pollerGaps] =
      await Promise.all([
        prisma.chairEvent.findMany({
          where: {
            createdAt: { gte, lt },
            eventType: { in: [...CHAIR_EVENT_TYPES] },
            ...chairFilter,
          },
          select: {
            id: true,
            chairId: true,
            sessionId: true,
            eventType: true,
            message: true,
            createdAt: true,
            session: {
              select: {
                durationSeconds: true,
                expectedAmount: true,
                anomalyType: true,
              },
            },
          },
          orderBy: { createdAt: 'desc' },
          take: limit * 2,
        }),
        prisma.shift.findMany({
          where: { startedAt: { gte, lt } },
          select: {
            id: true,
            startedAt: true,
            openedAutomatically: true,
            staffMember: { select: { name: true } },
          },
          orderBy: { startedAt: 'desc' },
          take: limit,
        }),
        prisma.shift.findMany({
          where: { endedAt: { gte, lt, not: null } },
          select: {
            id: true,
            endedAt: true,
            closedAutomatically: true,
            staffMember: { select: { name: true } },
          },
          orderBy: { endedAt: 'desc' },
          take: limit,
        }),
        prisma.sessionPlanChangeRequest.findMany({
          where: {
            OR: [
              { createdAt: { gte, lt } },
              { reviewedAt: { gte, lt } },
            ],
            ...(query.chairId
              ? { session: { chairId: query.chairId } }
              : {}),
          },
          select: {
            id: true,
            createdAt: true,
            reviewedAt: true,
            status: true,
            originalDurationSeconds: true,
            requestedDurationSeconds: true,
            requestedBy: { select: { name: true, staffMember: { select: { name: true } } } },
            session: { select: { chairId: true, chair: { select: { name: true } } } },
          },
          orderBy: { createdAt: 'desc' },
          take: limit,
        }),
        prisma.chairSession.findMany({
          where: {
            endedAt: { gte, lt },
            billingStatus: 'PENDING',
            OR: REVIEW_ANOMALY_FRAGMENTS.map((frag) => ({
              anomalyType: { contains: frag },
            })),
            ...chairFilter,
          },
          select: {
            id: true,
            endedAt: true,
            anomalyType: true,
            chair: { select: { name: true } },
          },
          orderBy: { endedAt: 'desc' },
          take: limit,
        }),
        prisma.deviceLog.findMany({
          where: {
            createdAt: { gte, lt },
            eventType: 'POLLER_GAP',
            ...(query.chairId ? { chairId: query.chairId } : {}),
          },
          select: {
            id: true,
            createdAt: true,
            message: true,
            rawData: true,
          },
          orderBy: { createdAt: 'desc' },
          take: limit,
        }),
      ]);

    // Pair DEVICE_ONLINE with previous DEVICE_OFFLINE per chair (within result set).
    const offlineByChair = new Map<string, number>();
    const chronological = [...chairEvents].sort(
      (a, b) => a.createdAt.getTime() - b.createdAt.getTime(),
    );
    const offlineSinceByEventId = new Map<string, number | null>();
    for (const ev of chronological) {
      if (ev.eventType === 'DEVICE_OFFLINE') {
        offlineByChair.set(ev.chairId, ev.createdAt.getTime());
        offlineSinceByEventId.set(ev.id, null);
      } else if (ev.eventType === 'DEVICE_ONLINE') {
        offlineSinceByEventId.set(ev.id, offlineByChair.get(ev.chairId) ?? null);
        offlineByChair.delete(ev.chairId);
      }
    }

    const rawChair: RawChairOpsEvent[] = chairEvents.map((ev) => ({
      id: ev.id,
      atMs: ev.createdAt.getTime(),
      chairId: ev.chairId,
      chairName: chairNameById.get(ev.chairId) ?? ev.chairId.slice(0, 4),
      eventType: ev.eventType,
      message: ev.message,
      sessionId: ev.sessionId,
      offlineSinceMs: offlineSinceByEventId.get(ev.id) ?? null,
      durationSeconds: ev.session?.durationSeconds ?? null,
      expectedAmount: toAmount(ev.session?.expectedAmount),
      anomalyType: ev.session?.anomalyType ?? null,
    }));

    const items: OpsHistoryItem[] = [];

    for (const ev of selectChairEventsForHistory(rawChair)) {
      const item = narrateChairEvent(ev);
      if (item) items.push(item);
    }

    for (const s of shiftsOpened) {
      items.push(
        narrateShiftEvent({
          id: s.id,
          atMs: s.startedAt.getTime(),
          kind: 'opened',
          staffName: s.staffMember.name,
          automatic: s.openedAutomatically,
        }),
      );
    }

    for (const s of shiftsClosed) {
      if (!s.endedAt) continue;
      items.push(
        narrateShiftEvent({
          id: s.id,
          atMs: s.endedAt.getTime(),
          kind: 'closed',
          staffName: s.staffMember.name,
          automatic: s.closedAutomatically,
        }),
      );
    }

    for (const p of planChanges) {
      const staffName =
        p.requestedBy?.staffMember?.name ?? p.requestedBy?.name ?? 'Une assistante';
      const at = (p.status === 'PENDING' ? p.createdAt : p.reviewedAt ?? p.createdAt).getTime();
      items.push(
        narratePlanChangeEvent({
          id: p.id,
          atMs: at,
          staffName,
          originalDurationSeconds: p.originalDurationSeconds,
          requestedDurationSeconds: p.requestedDurationSeconds,
          status: p.status,
          chairName: p.session.chair.name,
        }),
      );
    }

    // Avoid duplicating review lines when SESSION_FINISHED already carries the anomaly.
    const finishedSessionIds = new Set(
      chairEvents.filter((e) => e.eventType === 'SESSION_FINISHED' && e.sessionId).map((e) => e.sessionId!),
    );
    for (const s of reviewSessions) {
      if (finishedSessionIds.has(s.id) && s.endedAt) {
        // Still add a dedicated review line — owner asked for explicit "à vérifier" copy.
      }
      if (!s.endedAt) continue;
      items.push(
        narrateReviewSession({
          id: s.id,
          atMs: s.endedAt.getTime(),
          chairName: s.chair.name,
          anomalyType: s.anomalyType,
        }),
      );
    }

    for (const g of pollerGaps) {
      const raw = g.rawData as { gapMs?: number } | null;
      const gapMs =
        typeof raw?.gapMs === 'number'
          ? raw.gapMs
          : Number((g.message ?? '').match(/(\d+)/)?.[1] ?? 0) * 60_000;
      if (!gapMs || gapMs < 60_000) continue;
      items.push(
        narratePollerGap({
          id: g.id,
          atMs: g.createdAt.getTime(),
          gapMs,
        }),
      );
    }

    const sorted = mergeAndSortOpsItems(items).slice(0, limit);

    return {
      from,
      to,
      timezone: tz,
      chairs,
      items: sorted.map((item) => ({
        ...item,
        at: new Date(item.atMs).toISOString(),
        // Group under the Casablanca (APP_TIMEZONE) calendar day, not UTC.
        dayKey: getBusinessDate(tz, new Date(item.atMs)),
      })),
    };
  }
}

export const operationsHistoryService = new OperationsHistoryService();
