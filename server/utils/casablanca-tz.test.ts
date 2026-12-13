/**
 * Africa/Casablanca 2026f override — independent of the runtime tzdata.
 * Run: npx tsx utils/casablanca-tz.test.ts
 */
import assert from 'node:assert/strict';
import {
  CASABLANCA_PERMANENT_GMT_UTC_MS,
  CASABLANCA_ZONE,
  formatZonedClock,
  getBusinessDate,
  getDayBoundsUtc,
  getTimeZoneOffsetMinutes,
  zonedParts,
} from './casablanca-tz';

const TZ = CASABLANCA_ZONE;

function test(name: string, fn: () => void) {
  try {
    fn();
    console.log(`  ✓ ${name}`);
  } catch (err) {
    console.error(`  ✗ ${name}`);
    throw err;
  }
}

console.log('casablanca-tz 2026f');

test('2026-12-13T16:08:00Z displays 16:08 on 13 Dec (GMT, not +1)', () => {
  const at = new Date('2026-12-13T16:08:00.000Z');
  assert.equal(formatZonedClock(at, TZ), '16:08');
  const p = zonedParts(at, TZ);
  assert.equal(p.day, 13);
  assert.equal(p.month, 12);
  assert.equal(p.year, 2026);
  assert.equal(getBusinessDate(TZ, at), '2026-12-13');
  assert.equal(getTimeZoneOffsetMinutes(at, TZ), 0);
});

test('2026-09-19T12:00:00Z displays 13:00 (still GMT+1 before the decree)', () => {
  const at = new Date('2026-09-19T12:00:00.000Z');
  assert.ok(at.getTime() < CASABLANCA_PERMANENT_GMT_UTC_MS);
  assert.equal(formatZonedClock(at, TZ), '13:00');
  assert.equal(getBusinessDate(TZ, at), '2026-09-19');
});

test('day boundary: 2026-12-12T23:30:00Z belongs to 12 Dec, not 13', () => {
  const at = new Date('2026-12-12T23:30:00.000Z');
  assert.equal(getBusinessDate(TZ, at), '2026-12-12');
  assert.equal(formatZonedClock(at, TZ), '23:30');
  const p = zonedParts(at, TZ);
  assert.equal(p.day, 12);
});

test('date filter for 12 Dec covers 2026-12-12T00:00Z to 2026-12-13T00:00Z', () => {
  const { start, end } = getDayBoundsUtc('2026-12-12', TZ);
  assert.equal(start.toISOString(), '2026-12-12T00:00:00.000Z');
  assert.equal(end.toISOString(), '2026-12-13T00:00:00.000Z');
  const inside = new Date('2026-12-12T23:30:00.000Z');
  const nextMidnight = new Date('2026-12-13T00:00:00.000Z');
  assert.ok(inside >= start && inside < end);
  assert.ok(!(nextMidnight < end) && nextMidnight >= end);
});

test('cutover instant itself is GMT', () => {
  const at = new Date(CASABLANCA_PERMANENT_GMT_UTC_MS);
  assert.equal(getTimeZoneOffsetMinutes(at, TZ), 0);
  assert.equal(formatZonedClock(at, TZ), '01:00');
});

test('one second before cutover still uses IANA (+1 that night)', () => {
  const at = new Date(CASABLANCA_PERMANENT_GMT_UTC_MS - 1000);
  assert.equal(formatZonedClock(at, TZ), '01:59');
  assert.equal(getTimeZoneOffsetMinutes(at, TZ), 60);
});

test('other timezones are not overridden', () => {
  const at = new Date('2026-12-13T16:08:00.000Z');
  assert.equal(getTimeZoneOffsetMinutes(at, 'UTC'), 0);
  assert.equal(formatZonedClock(at, 'UTC'), '16:08');
  // Europe/Paris is CET (UTC+1) in December
  assert.equal(formatZonedClock(at, 'Europe/Paris'), '17:08');
});

console.log('casablanca-tz.test.ts: ok');
