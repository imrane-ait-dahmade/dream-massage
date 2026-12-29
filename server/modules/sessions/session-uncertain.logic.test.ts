import assert from 'node:assert/strict';
import {
  applyUncertainBilling,
  isUncertainAnomaly,
  nearestPlanDuration,
  plausiblePlanEndedAt,
} from './session-uncertain.logic';

const plans = [
  { id: '5', durationSeconds: 300 },
  { id: '10', durationSeconds: 600 },
  { id: '15', durationSeconds: 900 },
];

assert.equal(nearestPlanDuration(plans, 580)?.id, '10');
assert.equal(isUncertainAnomaly('OFFLINE_DURING_SESSION'), true);
assert.equal(isUncertainAnomaly('TOO_SHORT'), false);

const ended = plausiblePlanEndedAt({
  startedAtMs: 1_000_000,
  reconnectMs: 1_000_000 + 20 * 60_000,
  offlineSinceMs: 1_000_000 + 4 * 60_000,
  plans,
});
assert.ok(ended);
assert.equal(ended!.planDurationSeconds, 300);

const billing = applyUncertainBilling({
  anomalyType: 'LATE_DETECTION',
  billingStatus: 'CALCULATED',
  pricingAnomalyType: null,
});
assert.equal(billing.billingStatus, 'PENDING');
assert.equal(billing.requiresReview, true);

console.log('session-uncertain.logic.test.ts: ok');

assert.equal(isUncertainAnomaly('OFFLINE_DURING_SESSION,STALE_RECOVERY'), true);
assert.equal(isUncertainAnomaly('NO_OPEN_SHIFT, LATE_DETECTION,TOO_SHORT'), true);
assert.equal(applyUncertainBilling({anomalyType:'OFFLINE_DURING_SESSION,STALE_RECOVERY',billingStatus:'CALCULATED',pricingAnomalyType:null}).requiresReview,true);
