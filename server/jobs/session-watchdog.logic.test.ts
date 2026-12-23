import assert from 'node:assert/strict';
import { createIdleAwareWatchdog, getWatchdogIdleIntervalMs } from './session-watchdog.logic';

async function main() {
  let now = 0;
  let calls = 0;
  let result = { candidateCount: 0, recovered: 0 };
  let fail = false;
  const runtime = { hydrated: true, reconciliationRequested: false, hasCandidates: false };
  const watchdog = createIdleAwareWatchdog({
    now: () => now, getRuntime: () => runtime, idleIntervalMs: 900_000,
    scan: async () => { calls++; if (fail) throw new Error('DB unavailable'); return result; },
  });
  // Boot scan, then 14 silent minute ticks; bounded DB safety scan at minute 15.
  await watchdog.tick();
  for (now = 60_000; now < 900_000; now += 60_000) assert.equal(await watchdog.tick(), null);
  assert.equal(calls, 1);
  await watchdog.tick(); assert.equal(calls, 2);
  // A newly active chair or reconcile request overrides the idle proof immediately.
  now += 60_000; runtime.hasCandidates = true; result = { candidateCount: 1, recovered: 0 };
  await watchdog.tick(); assert.equal(calls, 3);
  now += 60_000; runtime.hasCandidates = false;
  await watchdog.tick(); assert.equal(calls, 4); // could be disabled or stale DB-only candidate
  result = { candidateCount: 1, recovered: 1 };
  now += 60_000; await watchdog.tick(); assert.equal(calls, 5); // recovered is not proof of no remaining candidate
  result = { candidateCount: 0, recovered: 0 };
  now += 60_000; await watchdog.tick(); assert.equal(calls, 6);
  now += 60_000; runtime.reconciliationRequested = true;
  await watchdog.tick(); assert.equal(calls, 7);
  now += 60_000; runtime.reconciliationRequested = false; runtime.hydrated = false;
  await watchdog.tick(); assert.equal(calls, 8);
  // Failed scan invalidates last empty proof; retry promptly rather than suppressing.
  now += 60_000; fail = true;
  await assert.rejects(watchdog.tick()); assert.equal(calls, 9);
  runtime.hydrated = true; fail = false; now += 60_000;
  await watchdog.tick(); assert.equal(calls, 10);
  now += 60_000; watchdog.reset(); await watchdog.tick(); assert.equal(calls, 11);
  now -= 1; await watchdog.tick(); assert.equal(calls, 12); // clock backwards: fail safe
  assert.equal(getWatchdogIdleIntervalMs('0'), 0);
  assert.equal(getWatchdogIdleIntervalMs('999999999'), 900_000);
  assert.equal(getWatchdogIdleIntervalMs('invalid'), 900_000);
  console.log('✓ watchdog boot, idle scan reduction, active, disabled/DB-only, recovery, reconcile, unhydrated, failure, reset and clock rollback');
}
main().catch((error: unknown) => { console.error(error); process.exitCode = 1; });
