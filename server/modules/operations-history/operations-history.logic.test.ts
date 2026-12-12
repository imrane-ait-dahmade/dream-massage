import assert from 'node:assert/strict';
import {
  mergeAndSortOpsItems,
  narrateChairEvent,
  narratePlanChangeEvent,
  narratePollerGap,
  narrateReviewSession,
  narrateShiftEvent,
  selectChairEventsForHistory,
} from './operations-history.logic';

function testStartAndStop(): void {
  const start = narrateChairEvent({
    id: '1',
    atMs: 1,
    chairName: 'F1',
    eventType: 'SESSION_STARTED',
    message: null,
  });
  assert.equal(start?.text, 'F1 a démarré');
  assert.equal(start?.icon, 'ok');

  const stop = narrateChairEvent({
    id: '2',
    atMs: 2,
    chairName: 'F1',
    eventType: 'SESSION_FINISHED',
    message: null,
    durationSeconds: 600,
    expectedAmount: 40,
  });
  assert.equal(stop?.text, 'F1 s’est arrêtée — séance 10 min — 40 DH');
}

function testWifiGap(): void {
  const off = narrateChairEvent({
    id: '3',
    atMs: Date.parse('2025-10-29T20:54:00Z'),
    chairName: 'F2',
    eventType: 'DEVICE_OFFLINE',
    message: null,
  });
  assert.equal(off?.text, 'La prise de F2 a perdu le Wi-Fi');
  assert.equal(off?.icon, 'wifi');

  const on = narrateChairEvent({
    id: '4',
    atMs: Date.parse('2025-10-29T21:13:00Z'),
    chairName: 'F2',
    eventType: 'DEVICE_ONLINE',
    message: null,
    offlineSinceMs: Date.parse('2025-10-29T20:54:00Z'),
  });
  assert.match(on?.text ?? '', /revenue \(coupure de 19 min\)/);
}

function testShiftAndPlan(): void {
  const open = narrateShiftEvent({
    id: 's1',
    atMs: 1,
    kind: 'opened',
    staffName: 'Wiam',
    automatic: false,
  });
  assert.equal(open.text, 'Wiam a ouvert son shift');

  const autoClose = narrateShiftEvent({
    id: 's2',
    atMs: 2,
    kind: 'closed',
    staffName: 'Wiam',
    automatic: true,
  });
  assert.equal(autoClose.text, 'Shift fermé automatiquement');

  const plan = narratePlanChangeEvent({
    id: 'p1',
    atMs: 3,
    staffName: 'Wiam',
    originalDurationSeconds: 300,
    requestedDurationSeconds: 600,
    status: 'APPROVED',
  });
  assert.equal(plan.text, 'Wiam a demandé une modification (5 min → 10 min), approuvée');
}

function testProblems(): void {
  const gap = narratePollerGap({ id: 'g1', atMs: 10, gapMs: 4 * 60_000 });
  assert.equal(gap.text, 'Le serveur n’a rien vérifié pendant 4 min');
  assert.equal(gap.icon, 'server');

  const review = narrateReviewSession({
    id: 'r1',
    atMs: 11,
    chairName: 'F2',
    anomalyType: 'OFFLINE_DURING_SESSION',
  });
  assert.equal(review.text, 'Séance à vérifier : la prise était hors ligne');

  const noShift = narrateChairEvent({
    id: '5',
    atMs: 12,
    chairName: 'F3',
    eventType: 'SESSION_BLOCKED_NO_SHIFT',
    message: null,
  });
  assert.equal(noShift?.icon, 'no_shift');
}

function testDedupeAndSort(): void {
  const picked = selectChairEventsForHistory([
    {
      id: 'a',
      atMs: 1,
      chairName: 'F1',
      eventType: 'START_DETECTED',
      message: null,
      sessionId: 'sess1',
    },
    {
      id: 'b',
      atMs: 2,
      chairName: 'F1',
      eventType: 'SESSION_STARTED',
      message: null,
      sessionId: 'sess1',
    },
    {
      id: 'c',
      atMs: 3,
      chairName: 'F1',
      eventType: 'END_CONFIRMED',
      message: null,
      sessionId: 'sess1',
    },
    {
      id: 'd',
      atMs: 4,
      chairName: 'F1',
      eventType: 'SESSION_FINISHED',
      message: null,
      sessionId: 'sess1',
      durationSeconds: 600,
      expectedAmount: 40,
    },
  ]);
  assert.equal(picked.length, 2);
  assert.ok(picked.some((e) => e.eventType === 'SESSION_STARTED'));
  assert.ok(picked.some((e) => e.eventType === 'SESSION_FINISHED'));

  const items = mergeAndSortOpsItems([
    { id: '1', atMs: 100, chairName: null, text: 'old', icon: 'ok', severity: 'info' },
    { id: '2', atMs: 200, chairName: null, text: 'new', icon: 'ok', severity: 'info' },
  ]);
  assert.equal(items[0]?.text, 'new');
}

function testNoRawCodesInOutput(): void {
  const texts = [
    narrateChairEvent({
      id: 'x',
      atMs: 1,
      chairName: 'F1',
      eventType: 'DEVICE_OFFLINE',
      message: 'DEVICE_OFFLINE raw',
    })?.text,
    narrateReviewSession({
      id: 'y',
      atMs: 2,
      chairName: 'F2',
      anomalyType: 'OFFLINE_DURING_SESSION,TOO_LONG',
    }).text,
  ];
  for (const t of texts) {
    assert.ok(t);
    assert.doesNotMatch(t!, /DEVICE_OFFLINE|OFFLINE_DURING_SESSION|TOO_LONG|JSON|W\b/);
  }
}

testStartAndStop();
testWifiGap();
testShiftAndPlan();
testProblems();
testDedupeAndSort();
testNoRawCodesInOutput();
console.log('operations-history.logic.test.ts: ok');
