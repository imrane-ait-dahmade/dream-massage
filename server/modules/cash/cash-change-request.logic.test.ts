/**
 * Unit tests for cash balance correction request pure rules.
 * Run: npm run test:cash-change-request
 */
import assert from 'node:assert/strict';
import {
  assertCashAccountEligible,
  assertCashRequestNotStale,
  assertDesiredBalanceIsDifferent,
  assertNoPendingCashRequest,
  assertRequestStillPending,
  round2,
  validateDesiredBalance,
  validateOptionalReviewNote,
  validateReason,
} from './cash-change-request.logic';

function test(name: string, fn: () => void) {
  try {
    fn();
    console.log(`  ✓ ${name}`);
  } catch (err) {
    console.error(`  ✗ ${name}`);
    throw err;
  }
}

console.log('cash-change-request.logic');

test('validateReason rejects empty', () => {
  const r = validateReason('   ');
  assert.equal(r.ok, false);
  if (!r.ok) assert.equal(r.error.status, 400);
});

test('validateReason accepts trimmed reason', () => {
  const r = validateReason('  comptage physique  ');
  assert.equal(r.ok, true);
  if (r.ok) assert.equal(r.value, 'comptage physique');
});

test('validateOptionalReviewNote allows null/empty', () => {
  assert.equal(validateOptionalReviewNote(null).ok, true);
  assert.equal(validateOptionalReviewNote('').ok, true);
});

test('validateDesiredBalance rejects negative', () => {
  const r = validateDesiredBalance(-1);
  assert.equal(r.ok, false);
  if (!r.ok) assert.equal(r.error.status, 400);
});

test('validateDesiredBalance rejects non-finite', () => {
  const r = validateDesiredBalance(Number.NaN);
  assert.equal(r.ok, false);
});

test('validateDesiredBalance rounds to 2 decimals', () => {
  const r = validateDesiredBalance(12.345);
  assert.equal(r.ok, true);
  if (r.ok) assert.equal(r.value, 12.35);
});

test('assertDesiredBalanceIsDifferent detects equality after round', () => {
  assert.ok(assertDesiredBalanceIsDifferent(10.001, 10));
  assert.equal(assertDesiredBalanceIsDifferent(10, 20), null);
});

test('assertCashAccountEligible rejects missing/inactive', () => {
  assert.equal(assertCashAccountEligible(null)?.status, 404);
  assert.equal(
    assertCashAccountEligible({
      id: 'a',
      isActive: false,
      currentBalance: 0,
      updatedAt: new Date(),
      staffMemberId: null,
    })?.status,
    409,
  );
});

test('assertNoPendingCashRequest blocks second PENDING', () => {
  const err = assertNoPendingCashRequest({ id: 'r1', status: 'PENDING' });
  assert.equal(err?.status, 409);
  assert.equal(assertNoPendingCashRequest(null), null);
});

test('assertRequestStillPending', () => {
  assert.equal(assertRequestStillPending('PENDING'), null);
  assert.equal(assertRequestStillPending('APPROVED')?.status, 409);
});

test('assertCashRequestNotStale compares balances only', () => {
  assert.equal(
    assertCashRequestNotStale({
      originalBalance: 8286,
      currentBalance: 8286,
    }),
    null,
  );
  assert.equal(
    assertCashRequestNotStale({
      originalBalance: 8286,
      currentBalance: 8286.001,
    }),
    null,
  );
  assert.equal(
    assertCashRequestNotStale({
      originalBalance: 8286,
      currentBalance: 8000,
    })?.status,
    409,
  );
});

test('round2', () => {
  assert.equal(round2(12.345), 12.35);
  assert.equal(round2(10), 10);
});

console.log('all cash-change-request.logic tests passed');
