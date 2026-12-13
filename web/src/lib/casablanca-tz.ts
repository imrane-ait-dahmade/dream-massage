/**
 * Keep in sync with server/utils/casablanca-tz.ts — same rules, no Node-only APIs.
 *
 * Morocco (Decree 2.26.530 / IANA tzdata 2026f): Africa/Casablanca stayed on
 * GMT+1 until 2026-09-20 02:00 local (= 2026-09-20T01:00:00Z), then returned
 * permanently to GMT (UTC+0). Browsers and the Vercel Node ICU often still
 * report +01 after that. Override only for Africa/Casablanca; other zones
 * use runtime IANA. Before the cutover, keep IANA (Ramadan GMT stays right).
 */

export const CASABLANCA_ZONE = 'Africa/Casablanca';

export const CASABLANCA_PERMANENT_GMT_UTC_MS = Date.parse('2026-09-20T01:00:00.000Z');

export type ZonedParts = {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  weekday: number;
};

export function isCasablancaZone(timeZone: string | undefined | null): boolean {
  return (timeZone ?? '').trim() === CASABLANCA_ZONE;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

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

export function getBusinessDate(timeZone: string, at: Date | number | string = new Date()): string {
  const p = zonedParts(at, timeZone);
  return `${p.year}-${pad2(p.month)}-${pad2(p.day)}`;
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
