import { env } from '../config/env';
import {
  getBusinessDate as zonedBusinessDate,
  getDayBoundsUtc as zonedDayBoundsUtc,
  getLocalSecondsSinceMidnight as zonedLocalSeconds,
  getTimeZoneOffsetMs,
  zonedLocalToUtc as zonedLocalToUtcHelper,
} from './casablanca-tz';

export {
  formatZonedClock,
  getTimeZoneOffsetMinutes,
  getTimeZoneOffsetMs,
  toWallClockUtcDate,
  zonedIsoWeekday,
  zonedParts,
} from './casablanca-tz';

export function nowISO(): string {
  return new Date().toISOString();
}

export function elapsedSeconds(since: Date): number {
  return Math.floor((Date.now() - since.getTime()) / 1000);
}

export function formatDuration(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  if (h > 0) return `${h}h ${m}m ${s}s`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

export function getTimezone(): string {
  return env.APP_TIMEZONE;
}

/** YYYY-MM-DD in the configured business timezone for an instant (default: now). */
export function getBusinessDate(
  tz: string = env.APP_TIMEZONE,
  at: Date = new Date(),
): string {
  return zonedBusinessDate(tz, at);
}

export interface UtcOffsetTransition {
  /** UTC instant (ms) from which `offsetMinutes` applies. */
  at: number;
  offsetMinutes: number;
}

/**
 * UTC offset periods for `timeZone` over [now - pastDays, now + futureDays].
 * Lets clients with outdated tz databases display business time using the
 * server helper (Casablanca 2026f GMT cutover included).
 */
export function getUtcOffsetTransitions(
  timeZone: string = env.APP_TIMEZONE,
  now: Date = new Date(),
  pastDays = 400,
  futureDays = 60,
): UtcOffsetTransition[] {
  const stepMs = 6 * 3600 * 1000;
  const minuteMs = 60 * 1000;
  const offsetMin = (ms: number) => Math.round(getTimeZoneOffsetMs(new Date(ms), timeZone) / minuteMs);

  const start = Math.floor((now.getTime() - pastDays * 24 * 3600 * 1000) / minuteMs) * minuteMs;
  const end = now.getTime() + futureDays * 24 * 3600 * 1000;

  const transitions: UtcOffsetTransition[] = [{ at: start, offsetMinutes: offsetMin(start) }];
  let prevMs = start;
  let prevOffset = transitions[0]!.offsetMinutes;

  for (let t = start + stepMs; t <= end; t += stepMs) {
    const current = offsetMin(t);
    if (current !== prevOffset) {
      let loMin = prevMs / minuteMs;
      let hiMin = t / minuteMs;
      while (hiMin - loMin > 1) {
        const midMin = Math.floor((loMin + hiMin) / 2);
        if (offsetMin(midMin * minuteMs) === prevOffset) loMin = midMin;
        else hiMin = midMin;
      }
      transitions.push({ at: hiMin * minuteMs, offsetMinutes: current });
      prevOffset = current;
    }
    prevMs = t;
  }
  return transitions;
}

const TRANSITIONS_CACHE_TTL_MS = 6 * 3600 * 1000;
let transitionsCache: { timeZone: string; computedAt: number; value: UtcOffsetTransition[] } | null =
  null;

export function getCachedUtcOffsetTransitions(
  timeZone: string = env.APP_TIMEZONE,
): UtcOffsetTransition[] {
  const nowMs = Date.now();
  if (
    transitionsCache &&
    transitionsCache.timeZone === timeZone &&
    nowMs - transitionsCache.computedAt < TRANSITIONS_CACHE_TTL_MS
  ) {
    return transitionsCache.value;
  }
  const value = getUtcOffsetTransitions(timeZone, new Date(nowMs));
  transitionsCache = { timeZone, computedAt: nowMs, value };
  return value;
}

export function zonedLocalToUtc(
  businessDate: string,
  hours: number,
  minutes: number,
  seconds: number = 0,
  timeZone: string = env.APP_TIMEZONE,
): Date {
  return zonedLocalToUtcHelper(businessDate, hours, minutes, seconds, timeZone);
}

/** UTC bounds for a business calendar day (start inclusive, end exclusive). */
export function getDayBoundsUtc(
  businessDate: string,
  tz: string = env.APP_TIMEZONE,
): { start: Date; end: Date } {
  return zonedDayBoundsUtc(businessDate, tz);
}

/** Local HH:mm on a business calendar day → UTC Date. */
export function buildScheduledDatetime(businessDate: string, hhmm: string, tz: string): Date {
  const [hStr, mStr] = hhmm.split(':');
  const h = parseInt(hStr ?? '0', 10);
  const m = parseInt(mStr ?? '0', 10);
  return zonedLocalToUtc(businessDate, h, m, 0, tz);
}

/** Seconds since local midnight in the given timezone. */
export function getLocalSecondsSinceMidnight(now: Date, tz: string): number {
  return zonedLocalSeconds(now, tz);
}

/**
 * Milliseconds until the next aligned clock boundary in APP_TIMEZONE.
 * `intervalMinutes` must divide 60 (e.g. 15 → :00/:15/:30/:45, 30 → :00/:30).
 */
export function msUntilNextAlignedSlot(
  intervalMinutes: number,
  now: Date = new Date(),
  tz: string = env.APP_TIMEZONE,
): number {
  const minutes = Math.max(1, Math.floor(intervalMinutes));
  const sec = getLocalSecondsSinceMidnight(now, tz);
  const interval = minutes * 60;
  const nextSlot = (Math.floor(sec / interval) + 1) * interval;
  const waitSec = nextSlot >= 24 * 3600 ? interval : nextSlot - sec;
  return Math.max(1_000, waitSec * 1000);
}

/** Milliseconds until the next :00, :15, :30, or :45 boundary in APP_TIMEZONE. */
export function msUntilNextQuarterHour(now: Date = new Date(), tz: string = env.APP_TIMEZONE): number {
  return msUntilNextAlignedSlot(15, now, tz);
}
