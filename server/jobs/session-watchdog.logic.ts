/** Idle-aware scheduling, independent of the DB and runtime implementation. */
export const MAX_IDLE_SCAN_INTERVAL_MS = 15 * 60_000;

export function getWatchdogIdleIntervalMs(raw?: string): number {
  if (raw == null || !/^\d+$/.test(raw)) return MAX_IDLE_SCAN_INTERVAL_MS;
  const ms = Number(raw);
  if (!Number.isSafeInteger(ms)) return MAX_IDLE_SCAN_INTERVAL_MS;
  // 0 disables idle throttling; never allow the DB-wide scan gap beyond 15 min.
  return Math.min(MAX_IDLE_SCAN_INTERVAL_MS, ms);
}

type RuntimeSnapshot = {
  hydrated: boolean;
  reconciliationRequested: boolean;
  hasCandidates: boolean;
};
type ScanResult = { candidateCount: number; recovered: number };

export function createIdleAwareWatchdog(deps: {
  now: () => number;
  getRuntime: () => RuntimeSnapshot;
  scan: () => Promise<ScanResult | null>;
  idleIntervalMs: number;
}) {
  let confirmedEmptyAt: number | null = null;

  return {
    reset() { confirmedEmptyAt = null; },
    async tick(): Promise<ScanResult | null> {
      const now = deps.now();
      const snapshot = deps.getRuntime();
      // Memory is only a fast positive signal, never the sole proof of idle:
      // the persisted scan also covers disabled chairs and orphaned sessions.
      const runtimeIdle = snapshot.hydrated && !snapshot.reconciliationRequested && !snapshot.hasCandidates;
      if (runtimeIdle && confirmedEmptyAt !== null && now >= confirmedEmptyAt &&
          now - confirmedEmptyAt < deps.idleIntervalMs) {
        return null;
      }
      // Invalidate the prior empty proof before I/O, even if the next scan fails.
      confirmedEmptyAt = null;
      const result = await deps.scan();
      // Store the scan START instant (conservative on slow DB reads). A scan
      // that found candidates, even ones just recovered, stays on the fast path.
      if (result?.candidateCount === 0) confirmedEmptyAt = now;
      return result;
    },
  };
}
