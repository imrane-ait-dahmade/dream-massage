/**
 * Pure helpers for the OWNER Diagnostic page:
 * French event labels, probable-cause labels, offline/network aggregates.
 */

export type ProbableCauseKind =
  | 'wifi'
  | 'server'
  | 'no_shift'
  | 'power_cut'
  | 'chair_left_on'
  | 'late_detection'
  | 'app'
  | 'unknown';

export type ProbableCause = {
  kind: ProbableCauseKind;
  labelFr: string;
};

const EVENT_LABELS_FR: Record<string, string> = {
  START_DETECTED: 'Démarrage détecté',
  START_CONFIRMED: 'Démarrage confirmé',
  START_CANCELLED: 'Démarrage annulé',
  SESSION_STARTED: 'Séance démarrée',
  LOW_POWER_DETECTED: 'Puissance basse détectée',
  POWER_RECOVERED: 'Puissance revenue',
  END_CONFIRMED: 'Arrêt confirmé',
  SESSION_FINISHED: 'Séance terminée',
  DEVICE_OFFLINE: 'Prise hors ligne (Wi-Fi)',
  DEVICE_ONLINE: 'Prise revenue en ligne',
  SESSION_BLOCKED_NO_SHIFT: 'Bloqué : aucun shift ouvert',
  SESSION_ATTACHED_TO_SHIFT: 'Séance rattachée au shift',
  SESSION_PLAN_CHANGED: 'Plan modifié',
  SESSION_CORRECTED: 'Séance corrigée',
  POLLER_GAP: 'Trou de vérification serveur',
  POLLER_HEARTBEAT: 'Battement serveur OK',
};

export function chairEventLabelFr(eventType: string): string {
  return EVENT_LABELS_FR[eventType] ?? eventType.replace(/_/g, ' ').toLowerCase();
}

/** Map session anomaly codes → simple French probable cause. */
export function probableCauseFromAnomaly(
  anomalyType: string | null | undefined,
  opts?: { simultaneousLowPowerChairCount?: number },
): ProbableCause {
  const parts = (anomalyType ?? '')
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);

  if (opts?.simultaneousLowPowerChairCount != null && opts.simultaneousLowPowerChairCount >= 3) {
    return {
      kind: 'power_cut',
      labelFr: 'Coupure d’électricité probable (plusieurs fauteuils en même temps)',
    };
  }

  if (parts.some((p) => p.includes('OFFLINE'))) {
    return { kind: 'wifi', labelFr: 'Wi-Fi coupé (prise hors ligne pendant la séance)' };
  }
  if (parts.some((p) => p.includes('LATE'))) {
    return { kind: 'server', labelFr: 'Serveur en pause / vérification en retard' };
  }
  if (parts.some((p) => p === 'NO_OPEN_SHIFT' || p.includes('NO_SHIFT') || p === 'ATTACHED_LATE')) {
    return { kind: 'no_shift', labelFr: 'Pas de shift ouvert' };
  }
  if (parts.some((p) => p.includes('MAX_DURATION') || p.includes('STALE'))) {
    return { kind: 'chair_left_on', labelFr: 'Fauteuil resté allumé (arrêt non confirmé)' };
  }
  if (parts.some((p) => p === 'TOO_SHORT')) {
    return { kind: 'app', labelFr: 'Séance trop courte (règle de facturation)' };
  }
  if (parts.some((p) => p === 'TOO_LONG')) {
    return { kind: 'chair_left_on', labelFr: 'Séance plus longue que le plus grand forfait' };
  }
  if (parts.length === 0) {
    return { kind: 'unknown', labelFr: 'Cause non identifiée' };
  }
  return { kind: 'app', labelFr: 'Anomalie applicative' };
}

export type OfflineInterval = {
  chairId: string;
  startedAtMs: number;
  endedAtMs: number | null; // null = still offline
  durationMs: number | null;
};

/**
 * Pair DEVICE_OFFLINE → DEVICE_ONLINE chronologically per chair.
 * Events must be sorted ascending by createdAt.
 */
export function buildOfflineIntervals(
  events: Array<{ chairId: string; eventType: string; atMs: number }>,
  nowMs: number,
): OfflineInterval[] {
  const open = new Map<string, number>();
  const out: OfflineInterval[] = [];
  for (const ev of events) {
    if (ev.eventType === 'DEVICE_OFFLINE') {
      if (!open.has(ev.chairId)) open.set(ev.chairId, ev.atMs);
    } else if (ev.eventType === 'DEVICE_ONLINE') {
      const start = open.get(ev.chairId);
      if (start != null) {
        out.push({
          chairId: ev.chairId,
          startedAtMs: start,
          endedAtMs: ev.atMs,
          durationMs: Math.max(0, ev.atMs - start),
        });
        open.delete(ev.chairId);
      }
    }
  }
  for (const [chairId, startedAtMs] of open) {
    out.push({
      chairId,
      startedAtMs,
      endedAtMs: null,
      durationMs: Math.max(0, nowMs - startedAtMs),
    });
  }
  return out;
}

export type ChairNetworkStats = {
  chairId: string;
  offlineCount: number;
  totalOfflineMs: number;
  longestOfflineMs: number;
};

export function aggregateNetworkStats(
  intervals: OfflineInterval[],
  chairIds: string[],
): ChairNetworkStats[] {
  const by = new Map<string, ChairNetworkStats>();
  for (const id of chairIds) {
    by.set(id, { chairId: id, offlineCount: 0, totalOfflineMs: 0, longestOfflineMs: 0 });
  }
  for (const iv of intervals) {
    const rec = by.get(iv.chairId) ?? {
      chairId: iv.chairId,
      offlineCount: 0,
      totalOfflineMs: 0,
      longestOfflineMs: 0,
    };
    const dur = iv.durationMs ?? 0;
    rec.offlineCount += 1;
    rec.totalOfflineMs += dur;
    rec.longestOfflineMs = Math.max(rec.longestOfflineMs, dur);
    by.set(iv.chairId, rec);
  }
  return chairIds.map((id) => by.get(id)!);
}

/**
 * Count distinct chairs that had LOW_POWER / SESSION_FINISHED / end-like
 * events within a ±windowMs of `atMs` (electricity cut heuristic).
 */
export function countSimultaneousLowPowerChairs(
  events: Array<{ chairId: string; eventType: string; atMs: number }>,
  atMs: number,
  windowMs = 3_000,
): number {
  const relevant = new Set([
    'LOW_POWER_DETECTED',
    'END_CONFIRMED',
    'SESSION_FINISHED',
    'DEVICE_OFFLINE',
  ]);
  const chairs = new Set<string>();
  for (const ev of events) {
    if (!relevant.has(ev.eventType)) continue;
    if (Math.abs(ev.atMs - atMs) <= windowMs) chairs.add(ev.chairId);
  }
  return chairs.size;
}

export function formatDurationFr(ms: number): string {
  const sec = Math.round(ms / 1000);
  if (sec < 60) return `${sec} s`;
  const min = Math.round(sec / 60);
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m ? `${h} h ${m} min` : `${h} h`;
}
