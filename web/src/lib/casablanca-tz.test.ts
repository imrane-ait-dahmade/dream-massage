/**
 * Client copy of the Casablanca helper — same expectations as the server.
 * Run: npx tsx src/lib/casablanca-tz.test.ts (from web/)
 */
import assert from 'node:assert/strict';
import {
  formatZonedClock,
  getBusinessDate,
  getTimeZoneOffsetMinutes,
  zonedParts,
} from './casablanca-tz';
import { businessDateYmd, formatClockTime } from './format';

const TZ = 'Africa/Casablanca';

function test(name: string, fn: () => void) {
  try {
    fn();
    console.log(`  ✓ ${name}`);
  } catch (err) {
    console.error(`  ✗ ${name}`);
    throw err;
  }
}

console.log('web casablanca-tz / format');

test('formatClockTime 2026-12-13T16:08Z is 16:08 (not phone TZ, not +1)', () => {
  assert.equal(formatClockTime('2026-12-13T16:08:00.000Z'), '16:08');
  assert.equal(formatZonedClock('2026-12-13T16:08:00.000Z', TZ), '16:08');
});

test('2026-09-19T12:00Z is 13:00', () => {
  assert.equal(formatClockTime('2026-09-19T12:00:00.000Z'), '13:00');
});

test('businessDateYmd groups 23:30Z on 12 Dec 2026 as 2026-12-12', () => {
  assert.equal(businessDateYmd('2026-12-12T23:30:00.000Z'), '2026-12-12');
  assert.equal(getBusinessDate(TZ, '2026-12-12T23:30:00.000Z'), '2026-12-12');
  const p = zonedParts('2026-12-12T23:30:00.000Z', TZ);
  assert.equal(p.day, 12);
  assert.equal(p.hour, 23);
});

test('post-cutover offset is 0 even if Intl would say +1', () => {
  assert.equal(getTimeZoneOffsetMinutes(new Date('2026-12-13T16:08:00.000Z'), TZ), 0);
});

console.log('casablanca-tz.test.ts (web): ok');
