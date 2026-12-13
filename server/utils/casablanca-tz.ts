/**
 * Shared business-timezone helper (server + same logic on the web client).
 *
 * Morocco (Decree 2.26.530 / IANA tzdata 2026f): Africa/Casablanca stayed on
 * GMT+1 until 2026-09-20 02:00 local (= 2026-09-20T01:00:00Z), then returned
 * permanently to GMT (UTC+0), with no Ramadan switch.
 *
 * Node/ICU on Vercel and Fly often ship older tzdata and still report +01
 * after that instant. When `timeZone` is Africa/Casablanca we keep the
 * runtime IANA rules *before* the cutover (Ramadan GMT periods stay correct)
 * and force offset 0 from the cutover onward. Other APP_TIMEZONE values are
 * unchanged.
 */

export const CASABLANCA_ZONE = 'Africa/Casablanca';

/** First UTC instant at which Casablanca is permanently GMT (tzdata 2026f). */
export const CASABLANCA_PERMANENT_GMT_UTC_MS = Date.parse('2026-09-20T01:00:00.000Z');

export type ZonedParts = {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  /** 0 = Sunday … 6 = Saturday (same as Date#getUTCDay). */
  weekday: number;
};

export function isCasablancaZone(timeZone: string | undefined | null): boolean {
  return (timeZone ?? '').trim() === CASABLANCA_ZONE;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/** Runtime IANA offset (ms): wall-clock-as-UTC-numbers minus the real instant. */
function ianaOffsetMs(instantMs: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(instantMs));

  const get = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((p) => p.type === type)?.value ?? '0');

  const asUtcMs = Date.UTC(
    get('year'),
    get('month') - 1,
    get('day'),
    get('hour'),
    get('minute'),
    get('second'),
  );
  return asUtcMs - instantMs;
}

/**
 * Offset in ms between wall-clock numbers in `timeZone` and the UTC instant.
 * Independent of the host process timezone.
 */
export function getTimeZoneOffsetMs(instant: Date | number, timeZone: string): number {
  const ms = typeof instant === 'number' ? instant : instant.getTime();
  if (!Number.isFinite(ms)) return 0;
  const iana = ianaOffsetMs(ms, timeZone);
  if (isCasablancaZone(timeZone) && ms >= CASABLANCA_PERMANENT_GMT_UTC_MS) {
    return 0;
  }
  return iana;
}

export function getTimeZoneOffsetMinutes(instant: Date | number, timeZone: string): number {
  return Math.round(getTimeZoneOffsetMs(instant, timeZone) / 60_000);
}

export function zonedParts(instant: Date | number | string, timeZone: string): ZonedParts {
  const ms =
    typeof instant === 'number'
      ? instant
      : instant instanceof Date
        ? instant.getTime()
        : new Date(instant).getTime();
  const wall = new Date(ms + getTimeZoneOffsetMs(ms, timeZone));
  return {
    year: wall.getUTCFullYear(),
    month: wall.getUTCMonth() + 1,
    day: wall.getUTCDate(),
    hour: wall.getUTCHours(),
    minute: wall.getUTCMinutes(),
    second: wall.getUTCSeconds(),
    weekday: wall.getUTCDay(),
  };
}

/** YYYY-MM-DD of `at` in `timeZone`. */
export function getBusinessDate(timeZone: string, at: Date | number | string = new Date()): string {
  const p = zonedParts(at, timeZone);
  return `${p.year}-${pad2(p.month)}-${pad2(p.day)}`;
}

/** ISO weekday 1=Monday … 7=Sunday in `timeZone`. */
export function zonedIsoWeekday(at: Date | number, timeZone: string): number {
  const sun0 = zonedParts(at, timeZone).weekday;
  return sun0 === 0 ? 7 : sun0;
}

/** Wall-clock date/time in `timeZone` → UTC Date. */
export function zonedLocalToUtc(
  businessDate: string,
  hours: number,
  minutes: number,
  seconds: number,
  timeZone: string,
): Date {
  const [y, mo, d] = businessDate.split('-').map(Number);
  const asUtcNumbers = Date.UTC(y, (mo ?? 1) - 1, d ?? 1, hours, minutes, seconds);
  let utcMs = asUtcNumbers;
  const offset1 = getTimeZoneOffsetMs(utcMs, timeZone);
  utcMs = asUtcNumbers - offset1;
  const offset2 = getTimeZoneOffsetMs(utcMs, timeZone);
  if (offset2 !== offset1) utcMs = asUtcNumbers - offset2;
  return new Date(utcMs);
}

function addCalendarDaysUtc(yyyyMmDd: string, n: number): string {
  const [y, mo, d] = yyyyMmDd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, mo - 1, d + n));
  return dt.toISOString().slice(0, 10);
}

/** UTC bounds for a business calendar day (start inclusive, end exclusive). */
export function getDayBoundsUtc(
  businessDate: string,
  timeZone: string,
): { start: Date; end: Date } {
  const start = zonedLocalToUtc(businessDate, 0, 0, 0, timeZone);
  const end = zonedLocalToUtc(addCalendarDaysUtc(businessDate, 1), 0, 0, 0, timeZone);
  return { start, end };
}

export function getLocalSecondsSinceMidnight(now: Date, timeZone: string): number {
  const p = zonedParts(now, timeZone);
  return p.hour * 3600 + p.minute * 60 + p.second;
}

export function formatZonedClock(
  instant: Date | number | string,
  timeZone: string,
  withSeconds = false,
): string {
  const p = zonedParts(instant, timeZone);
  const base = `${pad2(p.hour)}:${pad2(p.minute)}`;
  return withSeconds ? `${base}:${pad2(p.second)}` : base;
}

export function formatZonedDateTime(
  instant: Date | number | string,
  timeZone: string,
  withYear = true,
): string {
  const p = zonedParts(instant, timeZone);
  const date = withYear
    ? `${pad2(p.day)}/${pad2(p.month)}/${p.year}`
    : `${pad2(p.day)}/${pad2(p.month)}`;
  return `${date} ${pad2(p.hour)}:${pad2(p.minute)}`;
}

/**
 * Date whose UTC fields equal the wall clock in `timeZone`.
 * Read with getUTCHours / getUTCDay / getUTCDate / getUTCMonth (host-independent).
 */
export function toWallClockUtcDate(instant: Date, timeZone: string): Date {
  return new Date(instant.getTime() + getTimeZoneOffsetMs(instant, timeZone));
}
