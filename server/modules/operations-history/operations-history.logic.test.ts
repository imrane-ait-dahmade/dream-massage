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
import { getBusinessDate } from '../../utils/time';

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

  const late = narrateChairEvent({
    id: '1b',
    atMs: 1,
    chairName: 'F5',
    eventType: 'SESSION_STARTED',
    message: null,
    anomalyType: 'LATE_DETECTION',
  });
  assert.equal(late?.text, 'F5 a démarré (confirmé en retard)');
  assert.equal(late?.severity, 'warning');

  const noShift = narrateChairEvent({
    id: '1c',
    atMs: 1,
    chairName: 'F3',
    eventType: 'SESSION_STARTED',
    message: null,
    anomalyType: 'NO_OPEN_SHIFT',
  });
  assert.equal(noShift?.text, 'F3 a démarré mais aucun shift n’était ouvert');
  assert.equal(noShift?.icon, 'no_shift');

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

/**
 * Prod pattern: START_DETECTED + START_CONFIRMED without sessionId, SESSION_STARTED with sessionId.
 * Owner must see a single « a démarré » line.
 */
function testProdTripleStartCollapse(): void {
  const t0 = Date.parse('2026-12-12T18:06:11.252Z');
  const t1 = Date.parse('2026-12-12T18:06:21.191Z');
  const picked = selectChairEventsForHistory([
    {
      id: 'det',
      atMs: t0,
      chairId: 'c5',
      chairName: 'F5',
      eventType: 'START_DETECTED',
      message: null,
      sessionId: null,
    },
    {
      id: 'conf',
      atMs: t1,
      chairId: 'c5',
      chairName: 'F5',
      eventType: 'START_CONFIRMED',
      message: null,
      sessionId: null,
    },
    {
      id: 'start',
      atMs: t1,
      chairId: 'c5',
      chairName: 'F5',
      eventType: 'SESSION_STARTED',
      message: null,
      sessionId: 'sess-f5',
    },
  ]);
  assert.equal(picked.length, 1);
  assert.equal(picked[0]?.eventType, 'SESSION_STARTED');
  assert.equal(picked[0]?.id, 'start');

  const texts = picked.map((e) => narrateChairEvent(e)?.text);
  assert.deepEqual(texts, ['F5 a démarré']);
}

function testDedupeStopsAndWifi(): void {
  const picked = selectChairEventsForHistory([
    {
      id: 'a',
      atMs: 1,
      chairId: 'c1',
      chairName: 'F1',
      eventType: 'START_DETECTED',
      message: null,
      sessionId: 'sess1',
    },
    {
      id: 'b',
      atMs: 2,
      chairId: 'c1',
      chairName: 'F1',
      eventType: 'SESSION_STARTED',
      message: null,
      sessionId: 'sess1',
    },
    {
      id: 'c',
      atMs: 3,
      chairId: 'c1',
      chairName: 'F1',
      eventType: 'END_CONFIRMED',
      message: null,
      sessionId: 'sess1',
    },
    {
      id: 'd',
      atMs: 4,
      chairId: 'c1',
      chairName: 'F1',
      eventType: 'SESSION_FINISHED',
      message: null,
      sessionId: 'sess1',
      durationSeconds: 600,
      expectedAmount: 40,
    },
    {
      id: 'off1',
      atMs: 100_000,
      chairId: 'c2',
      chairName: 'F2',
      eventType: 'DEVICE_OFFLINE',
      message: null,
    },
    {
      id: 'off2',
      atMs: 100_000 + 30_000,
      chairId: 'c2',
      chairName: 'F2',
      eventType: 'DEVICE_OFFLINE',
      message: null,
    },
    {
      id: 'on1',
      atMs: 200_000,
      chairId: 'c2',
      chairName: 'F2',
      eventType: 'DEVICE_ONLINE',
      message: null,
      offlineSinceMs: 100_000,
    },
  ]);
  assert.equal(picked.filter((e) => START_EVENT_OR_END(e)).length, 2);
  assert.ok(picked.some((e) => e.eventType === 'SESSION_STARTED'));
  assert.ok(picked.some((e) => e.eventType === 'SESSION_FINISHED'));
  assert.equal(picked.filter((e) => e.eventType === 'DEVICE_OFFLINE').length, 1);
  assert.equal(picked.filter((e) => e.eventType === 'DEVICE_OFFLINE')[0]?.id, 'off1');
  assert.equal(picked.filter((e) => e.eventType === 'DEVICE_ONLINE').length, 1);

  const items = mergeAndSortOpsItems([
    { id: '1', atMs: 100, chairName: null, text: 'old', icon: 'ok', severity: 'info' },
    { id: '2', atMs: 200, chairName: null, text: 'new', icon: 'ok', severity: 'info' },
  ]);
  assert.equal(items[0]?.text, 'new');
}

function START_EVENT_OR_END(e: { eventType: string }): boolean {
  return (
    e.eventType === 'SESSION_STARTED' ||
    e.eventType === 'SESSION_FINISHED' ||
    e.eventType === 'START_DETECTED' ||
    e.eventType === 'START_CONFIRMED' ||
    e.eventType === 'END_CONFIRMED'
  );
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

function testCasablancaDayKey(): void {
  // After 2026-09-20 Casablanca is GMT: 23:30 UTC is still 12 Dec locally.
  const gmt = new Date('2026-12-12T23:30:00.000Z');
  assert.equal(getBusinessDate('Africa/Casablanca', gmt), '2026-12-12');
  assert.equal(gmt.toISOString().slice(0, 10), '2026-12-12');

  // Before the decree, late 2025 is still UTC+1: 23:58 UTC is 00:58 next day.
  const winter2025 = new Date('2025-12-11T23:58:00.000Z');
  assert.equal(getBusinessDate('Africa/Casablanca', winter2025), '2025-12-12');
  assert.equal(winter2025.toISOString().slice(0, 10), '2025-12-11');
}

testStartAndStop();
testWifiGap();
testShiftAndPlan();
testProblems();
testProdTripleStartCollapse();
testDedupeStopsAndWifi();
testNoRawCodesInOutput();
testCasablancaDayKey();
console.log('operations-history.logic.test.ts: ok');
