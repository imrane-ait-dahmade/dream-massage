import {
  CASABLANCA_ZONE,
  getBusinessDate,
  getTimeZoneOffsetMinutes,
} from './casablanca-tz';

/** Format a dirham amount: "1 380 DH" */
export function formatDH(amount: number): string {
  return `${Math.round(amount).toLocaleString('fr-FR')} DH`;
}

/**
 * Format elapsed seconds as mm:ss or h:mm:ss.
 * Display-only — backend is the source of truth for session duration.
 */
export function formatElapsed(totalSeconds: number): string {
  const h = Math.floor(totalSeconds / 3600);
  const m = Math.floor((totalSeconds % 3600) / 60);
  const s = totalSeconds % 60;
  const mm = String(m).padStart(2, '0');
  const ss = String(s).padStart(2, '0');
  if (h > 0) return `${h}:${mm}:${ss}`;
  return `${mm}:${ss}`;
}

// ── Server clock ───────────────────────────────────────────────────────────────
// Elapsed timers use the server clock: staff phones may have a wrong local time.

let serverClockOffsetMs = 0;

/** Record server time measured by a request sent at requestStartMs and answered at requestEndMs. */
export function setServerClock(serverNowIso: string, requestStartMs: number, requestEndMs: number): void {
  const serverMs = new Date(serverNowIso).getTime();
  if (!Number.isFinite(serverMs)) return;
  serverClockOffsetMs = serverMs - (requestStartMs + requestEndMs) / 2;
}

/** Current epoch ms per the server clock (device clock until the first sync). */
export function serverNowMs(): number {
  return Date.now() + serverClockOffsetMs;
}

// ── Business time (Morocco) ────────────────────────────────────────────────────
// Never use the phone timezone. Prefer server GET /api/time transitions; otherwise
// casablanca-tz.ts (2026f GMT cutover) so display does not depend on ICU tzdata.

const FALLBACK_TIME_ZONE = CASABLANCA_ZONE;
const TRANSITIONS_STORAGE_KEY = 'dm.businessTimeTransitions.v2026f';

export interface UtcOffsetTransition {
  at: number;
  offsetMinutes: number;
}

function isValidTransitions(value: unknown): value is UtcOffsetTransition[] {
  return (
    Array.isArray(value) &&
    value.length > 0 &&
    value.every(
      (t) =>
        t &&
        typeof t === 'object' &&
        Number.isFinite((t as UtcOffsetTransition).at) &&
        Number.isFinite((t as UtcOffsetTransition).offsetMinutes),
    )
  );
}

function loadCachedTransitions(): UtcOffsetTransition[] | null {
  if (typeof window === 'undefined') return null;
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(TRANSITIONS_STORAGE_KEY) ?? 'null');
    return isValidTransitions(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

let offsetTransitions: UtcOffsetTransition[] | null = loadCachedTransitions();

export function hasBusinessTimeTransitions(): boolean {
  return !!offsetTransitions?.length;
}

export function setBusinessTimeTransitions(transitions: unknown): void {
  if (!isValidTransitions(transitions)) return;
  offsetTransitions = [...transitions].sort((a, b) => a.at - b.at);
  try {
    window.localStorage.setItem(TRANSITIONS_STORAGE_KEY, JSON.stringify(offsetTransitions));
  } catch {
    // storage unavailable (private mode) — in-memory value still applies
  }
}

function offsetMinutesAt(ms: number): number | null {
  if (!offsetTransitions?.length) return null;
  let offset = offsetTransitions[0]!.offsetMinutes;
  for (const t of offsetTransitions) {
    if (t.at > ms) break;
    offset = t.offsetMinutes;
  }
  return offset;
}

function businessOffsetMinutes(ms: number): number {
  return offsetMinutesAt(ms) ?? getTimeZoneOffsetMinutes(ms, FALLBACK_TIME_ZONE);
}

function formatBusinessTime(input: string | number | Date, withSeconds = false): string {
  const ms = input instanceof Date ? input.getTime() : new Date(input).getTime();
  if (!Number.isFinite(ms)) return '—';
  const offset = businessOffsetMinutes(ms);
  const wall = new Date(ms + offset * 60_000);
  const hh = String(wall.getUTCHours()).padStart(2, '0');
  const mm = String(wall.getUTCMinutes()).padStart(2, '0');
  if (!withSeconds) return `${hh}:${mm}`;
  const ss = String(wall.getUTCSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

function formatBusinessDateTime(input: string | number | Date, withYear: boolean): string {
  const ms = input instanceof Date ? input.getTime() : new Date(input).getTime();
  if (!Number.isFinite(ms)) return '—';
  const offset = businessOffsetMinutes(ms);
  const wall = new Date(ms + offset * 60_000);
  const d = String(wall.getUTCDate()).padStart(2, '0');
  const mo = String(wall.getUTCMonth() + 1).padStart(2, '0');
  const hh = String(wall.getUTCHours()).padStart(2, '0');
  const mm = String(wall.getUTCMinutes()).padStart(2, '0');
  const date = withYear ? `${d}/${mo}/${wall.getUTCFullYear()}` : `${d}/${mo}`;
  return `${date} ${hh}:${mm}`;
}

/** Format an ISO date string to HH:mm */
export function formatTimeHHMM(isoString: string): string {
  return formatBusinessTime(isoString);
}

/** Format seconds as compact duration: "2h05m" or "45m" */
export function formatDuration(totalSeconds: number): string {
  const h = Math.floor(totalSeconds / 3600);
  const m = Math.floor((totalSeconds % 3600) / 60);
  if (h > 0) return `${h}h${String(m).padStart(2, '0')}m`;
  return `${m}m`;
}

/** Format an ISO string to HH:mm (returns "—" if null) */
export function formatTime(isoString: string | null | undefined): string {
  if (!isoString) return '—';
  return formatBusinessTime(isoString);
}

/** HH:mm or HH:mm:ss for a Date or ISO string, in business time. */
export function formatClockTime(input: Date | string, withSeconds = false): string {
  return formatBusinessTime(input, withSeconds);
}

/** Format an ISO string to date + time (fr-FR). */
export function formatDateTime(isoString: string | null | undefined): string {
  if (!isoString) return '—';
  return formatBusinessDateTime(isoString, true);
}

/** Short date + time without year: "24/09 14:05". */
export function formatDateTimeShort(isoString: string | null | undefined): string {
  if (!isoString) return '—';
  return formatBusinessDateTime(isoString, false);
}

/** Cash amounts with up to 2 decimals: "1 250,50 DH" */
export function formatCashDH(amount: number): string {
  return `${Number(amount).toLocaleString('fr-FR', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  })} DH`;
}

/**
 * Calendar YYYY-MM-DD in the business timezone (Africa/Casablanca by default).
 * Used for Historique day headings — must match displayed clock times, not UTC.
 */
export function businessDateYmd(
  input: Date | string | number = new Date(),
  timeZone: string = FALLBACK_TIME_ZONE,
): string {
  const ms =
    input instanceof Date
      ? input.getTime()
      : typeof input === 'number'
        ? input
        : new Date(input).getTime();
  if (!Number.isFinite(ms)) return '—';

  const offset = offsetMinutesAt(ms);
  if (offset != null) {
    const shifted = new Date(ms + offset * 60_000);
    const y = shifted.getUTCFullYear();
    const m = String(shifted.getUTCMonth() + 1).padStart(2, '0');
    const d = String(shifted.getUTCDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  return getBusinessDate(timeZone, ms);
}
