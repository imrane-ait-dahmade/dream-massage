/**
 * Frontend helpers for cash balance correction requests.
 * Run via: npx tsx src/lib/cash-change.test.ts (from web/)
 */
import assert from 'node:assert/strict';
import {
  amountDiff,
  cashChangeStatusLabel,
  parseDesiredBalanceInput,
  validateCashChangeReason,
} from './cash-change';

function test(name: string, fn: () => void) {
  try {
    fn();
    console.log(`  ✓ ${name}`);
  } catch (err) {
    console.error(`  ✗ ${name}`);
    throw err;
  }
}

console.log('cash-change');

test('validateCashChangeReason', () => {
  assert.ok(validateCashChangeReason(''));
  assert.equal(validateCashChangeReason('ok'), null);
});

test('parseDesiredBalanceInput', () => {
  assert.equal(parseDesiredBalanceInput('12,5').ok, true);
  assert.equal(parseDesiredBalanceInput('-1').ok, false);
  assert.equal(parseDesiredBalanceInput('').ok, false);
});

test('amountDiff / labels', () => {
  assert.equal(amountDiff(100, 80), -20);
  assert.equal(cashChangeStatusLabel('PENDING'), 'En attente');
});

console.log('all cash-change tests passed');
