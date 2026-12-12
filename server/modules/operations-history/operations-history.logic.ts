/**
 * Pure mapping: raw operational facts → short plain-French sentences for the owner.
 * No event codes, watts, or JSON in the output text.
 */

export type OpsIconKind =
  | 'ok'
  | 'wifi'
  | 'server'
  | 'power'
  | 'no_shift'
  | 'review'
  | 'shift'
  | 'edit';

export type OpsSeverity = 'info' | 'warning' | 'problem';

export type OpsHistoryItem = {
  id: string;
  atMs: number;
  chairName: string | null;
  text: string;
  icon: OpsIconKind;
  severity: OpsSeverity;
};

export type RawChairOpsEvent = {
  id: string;
  atMs: number;
  chairId?: string;
  chairName: string;
  eventType: string;
  message: string | null;
  sessionId?: string | null;
  /** Prior offline start for DEVICE_ONLINE pairing (ms). */
  offlineSinceMs?: number | null;
  /** Session fields when joined. */
  durationSeconds?: number | null;
  expectedAmount?: number | null;
  anomalyType?: string | null;
};

const START_EVENT_TYPES = new Set([
  'START_DETECTED',
  'START_CONFIRMED',
  'SESSION_STARTED',
]);
const END_EVENT_TYPES = new Set(['END_CONFIRMED', 'SESSION_FINISHED']);

/** Start detect → confirm is usually seconds; keep a small buffer for late paths. */
export const START_CLUSTER_MS = 3 * 60_000;
/** Collapse flapping Wi-Fi offline/online bursts on the same chair. */
export const WIFI_CLUSTER_MS = 2 * 60_000;

function chairKey(ev: RawChairOpsEvent): string {
  return ev.chairId || ev.chairName || 'unknown';
}

function startRank(eventType: string): number {
  if (eventType === 'SESSION_STARTED') return 3;
  if (eventType === 'START_CONFIRMED') return 2;
  if (eventType === 'START_DETECTED') return 1;
  return 0;
}

function endRank(eventType: string): number {
  if (eventType === 'SESSION_FINISHED') return 2;
  if (eventType === 'END_CONFIRMED') return 1;
  return 0;
}

function preferStart(a: RawChairOpsEvent, b: RawChairOpsEvent): RawChairOpsEvent {
  const ra = startRank(a.eventType);
  const rb = startRank(b.eventType);
  if (ra !== rb) return ra > rb ? a : b;
  // Prefer the later confirmation time when ranks tie.
  return a.atMs >= b.atMs ? a : b;
}

function preferEnd(a: RawChairOpsEvent, b: RawChairOpsEvent): RawChairOpsEvent {
  const ra = endRank(a.eventType);
  const rb = endRank(b.eventType);
  if (ra !== rb) return ra > rb ? a : b;
  return a.atMs >= b.atMs ? a : b;
}

export type RawShiftOpsEvent = {
  id: string;
  atMs: number;
  kind: 'opened' | 'closed';
  staffName: string;
  automatic: boolean;
};

export type RawPlanChangeOpsEvent = {
  id: string;
  atMs: number;
  staffName: string;
  originalDurationSeconds: number | null;
  requestedDurationSeconds: number | null;
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  chairName?: string | null;
};

export type RawReviewSessionOpsEvent = {
  id: string;
  atMs: number;
  chairName: string;
  anomalyType: string | null;
};

export type RawPollerGapOpsEvent = {
  id: string;
  atMs: number;
  gapMs: number;
};

function minutesLabel(totalSeconds: number): string {
  const secs = Math.max(0, Math.round(totalSeconds));
  if (secs < 60) return `${secs} s`;
  const mins = Math.round(secs / 60);
  return `${mins} min`;
}

function amountLabel(amount: number | null | undefined): string | null {
  if (amount == null || !Number.isFinite(amount)) return null;
  return `${Math.round(amount)} DH`;
}

function durationPhrase(seconds: number | null | undefined): string | null {
  if (seconds == null || !Number.isFinite(seconds) || seconds < 0) return null;
  return `séance ${minutesLabel(seconds)}`;
}

/** Prefer plan-like minutes in copy (5 / 10 / 15…) when close. */
export function formatPlanMinutes(seconds: number | null | undefined): string | null {
  if (seconds == null || !Number.isFinite(seconds) || seconds <= 0) return null;
  const mins = Math.round(seconds / 60);
  return `${mins} min`;
}

function reviewReasonFr(anomalyType: string | null): string {
  const parts = (anomalyType ?? '')
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.some((p) => p.includes('OFFLINE'))) {
    return 'Séance à vérifier : la prise était hors ligne';
  }
  if (parts.some((p) => p.includes('LATE'))) {
    return 'Séance à vérifier : démarrage détecté en retard';
  }
  if (parts.some((p) => p === 'NO_OPEN_SHIFT' || p.includes('NO_SHIFT'))) {
    return 'Séance à vérifier : aucun shift n’était ouvert';
  }
  if (parts.some((p) => p.includes('MAX_DURATION'))) {
    return 'Séance à vérifier : durée anormalement longue';
  }
  return 'Séance à vérifier';
}

function startNarration(chair: string, anomalyType: string | null | undefined): {
  text: string;
  icon: OpsIconKind;
  severity: OpsSeverity;
} {
  const parts = (anomalyType ?? '')
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);
  const late = parts.some((p) => p.includes('LATE'));
  const noShift = parts.some((p) => p === 'NO_OPEN_SHIFT' || p.includes('NO_SHIFT'));

  if (noShift && late) {
    return {
      text: `${chair} a démarré (confirmé en retard) — aucun shift n’était ouvert`,
      icon: 'no_shift',
      severity: 'problem',
    };
  }
  if (noShift) {
    return {
      text: `${chair} a démarré mais aucun shift n’était ouvert`,
      icon: 'no_shift',
      severity: 'problem',
    };
  }
  if (late) {
    return {
      text: `${chair} a démarré (confirmé en retard)`,
      icon: 'ok',
      severity: 'warning',
    };
  }
  return { text: `${chair} a démarré`, icon: 'ok', severity: 'info' };
}

export function narrateChairEvent(ev: RawChairOpsEvent): OpsHistoryItem | null {
  const chair = ev.chairName || 'Fauteuil';

  switch (ev.eventType) {
    case 'START_DETECTED':
    case 'START_CONFIRMED':
    case 'SESSION_STARTED': {
      const narr = startNarration(chair, ev.anomalyType);
      return {
        id: ev.id,
        atMs: ev.atMs,
        chairName: chair,
        text: narr.text,
        icon: narr.icon,
        severity: narr.severity,
      };
    }

    case 'SESSION_FINISHED':
    case 'END_CONFIRMED': {
      const bits = [`${chair} s’est arrêtée`];
      const dur = durationPhrase(ev.durationSeconds ?? null);
      if (dur) bits.push(dur);
      const amt = amountLabel(ev.expectedAmount ?? null);
      if (amt) bits.push(amt);
      const review =
        ev.anomalyType &&
        /OFFLINE|LATE|NO_OPEN_SHIFT|MAX_DURATION|UNCERTAIN/i.test(ev.anomalyType);
      return {
        id: ev.id,
        atMs: ev.atMs,
        chairName: chair,
        text: bits.join(' — '),
        icon: review ? 'review' : 'ok',
        severity: review ? 'warning' : 'info',
      };
    }

    case 'DEVICE_OFFLINE':
      return {
        id: ev.id,
        atMs: ev.atMs,
        chairName: chair,
        text: `La prise de ${chair} a perdu le Wi-Fi`,
        icon: 'wifi',
        severity: 'problem',
      };

    case 'DEVICE_ONLINE': {
      let text = `La prise de ${chair} est revenue`;
      if (ev.offlineSinceMs != null && ev.offlineSinceMs < ev.atMs) {
        const gapMin = Math.max(1, Math.round((ev.atMs - ev.offlineSinceMs) / 60_000));
        text += ` (coupure de ${gapMin} min)`;
      }
      return {
        id: ev.id,
        atMs: ev.atMs,
        chairName: chair,
        text,
        icon: 'wifi',
        severity: 'warning',
      };
    }

    case 'SESSION_BLOCKED_NO_SHIFT':
      return {
        id: ev.id,
        atMs: ev.atMs,
        chairName: chair,
        text: `${chair} a démarré mais aucun shift n’était ouvert`,
        icon: 'no_shift',
        severity: 'problem',
      };

    case 'SESSION_ATTACHED_TO_SHIFT':
      return {
        id: ev.id,
        atMs: ev.atMs,
        chairName: chair,
        text: `Séance de ${chair} rattachée au shift`,
        icon: 'shift',
        severity: 'info',
      };

    default:
      return null;
  }
}

export function narrateShiftEvent(ev: RawShiftOpsEvent): OpsHistoryItem {
  const name = ev.staffName || 'Une assistante';
  if (ev.kind === 'opened') {
    return {
      id: `shift-open-${ev.id}`,
      atMs: ev.atMs,
      chairName: null,
      text: ev.automatic
        ? `Shift ouvert automatiquement pour ${name}`
        : `${name} a ouvert son shift`,
      icon: 'shift',
      severity: 'info',
    };
  }
  return {
    id: `shift-close-${ev.id}`,
    atMs: ev.atMs,
    chairName: null,
    text: ev.automatic
      ? 'Shift fermé automatiquement'
      : `${name} a fermé son shift`,
    icon: 'shift',
    severity: 'info',
  };
}

export function narratePlanChangeEvent(ev: RawPlanChangeOpsEvent): OpsHistoryItem {
  const name = ev.staffName || 'Une assistante';
  const from = formatPlanMinutes(ev.originalDurationSeconds);
  const to = formatPlanMinutes(ev.requestedDurationSeconds);
  const change =
    from && to ? ` (${from} → ${to})` : to ? ` (→ ${to})` : '';
  let statusFr = '';
  if (ev.status === 'APPROVED') statusFr = ', approuvée';
  else if (ev.status === 'REJECTED') statusFr = ', refusée';
  else statusFr = ' — en attente';

  return {
    id: `plan-${ev.id}`,
    atMs: ev.atMs,
    chairName: ev.chairName ?? null,
    text: `${name} a demandé une modification${change}${statusFr}`,
    icon: 'edit',
    severity: ev.status === 'REJECTED' ? 'warning' : 'info',
  };
}

export function narrateReviewSession(ev: RawReviewSessionOpsEvent): OpsHistoryItem {
  return {
    id: `review-${ev.id}`,
    atMs: ev.atMs,
    chairName: ev.chairName,
    text: reviewReasonFr(ev.anomalyType),
    icon: 'review',
    severity: 'warning',
  };
}

export function narratePollerGap(ev: RawPollerGapOpsEvent): OpsHistoryItem {
  const mins = Math.max(1, Math.round(ev.gapMs / 60_000));
  return {
    id: `poller-${ev.id}`,
    atMs: ev.atMs,
    chairName: null,
    text: `Le serveur n’a rien vérifié pendant ${mins} min`,
    icon: 'server',
    severity: 'problem',
  };
}

/**
 * Deduplicate noisy chair events for the owner feed.
 *
 * Prod writes START_DETECTED + START_CONFIRMED with sessionId=null, then
 * SESSION_STARTED with the real session id — session-only grouping used to emit
 * three identical « a démarré » lines. Cluster by chair + time as well.
 *
 * Stops: SESSION_FINISHED preferred over END_CONFIRMED (usually same sessionId).
 * Wi-Fi: collapse rapid offline/online repeats on the same chair.
 */
export function selectChairEventsForHistory(events: RawChairOpsEvent[]): RawChairOpsEvent[] {
  const bySession = new Map<string, RawChairOpsEvent[]>();
  const standalone: RawChairOpsEvent[] = [];

  for (const ev of events) {
    const sid = ev.sessionId;
    if (sid) {
      const list = bySession.get(sid) ?? [];
      list.push(ev);
      bySession.set(sid, list);
    } else {
      standalone.push(ev);
    }
  }

  const picked: RawChairOpsEvent[] = [];

  for (const list of bySession.values()) {
    const start = list
      .filter((e) => START_EVENT_TYPES.has(e.eventType))
      .reduce<RawChairOpsEvent | null>((best, e) => (best ? preferStart(best, e) : e), null);
    const end = list
      .filter((e) => END_EVENT_TYPES.has(e.eventType))
      .reduce<RawChairOpsEvent | null>((best, e) => (best ? preferEnd(best, e) : e), null);
    const others = list.filter(
      (e) =>
        !START_EVENT_TYPES.has(e.eventType) &&
        !END_EVENT_TYPES.has(e.eventType) &&
        e.eventType !== 'LOW_POWER_DETECTED' &&
        e.eventType !== 'POWER_RECOVERED',
    );
    if (start) picked.push(start);
    if (end) picked.push(end);
    picked.push(...others);
  }

  // Absorb orphan START_DETECTED / START_CONFIRMED into a nearby SESSION_STARTED
  // on the same chair (they are written without sessionId in production).
  const sessionStarts = picked.filter((e) => e.eventType === 'SESSION_STARTED');
  const orphanStarts: RawChairOpsEvent[] = [];
  const restStandalone: RawChairOpsEvent[] = [];

  for (const ev of standalone) {
    if (!START_EVENT_TYPES.has(ev.eventType)) {
      restStandalone.push(ev);
      continue;
    }
    const covered = sessionStarts.some(
      (s) =>
        chairKey(s) === chairKey(ev) && Math.abs(s.atMs - ev.atMs) <= START_CLUSTER_MS,
    );
    if (covered) continue;
    orphanStarts.push(ev);
  }

  // Cluster remaining orphan starts on the same chair (false starts / missing SESSION_STARTED).
  orphanStarts.sort((a, b) => a.atMs - b.atMs || a.id.localeCompare(b.id));
  const startClusters: RawChairOpsEvent[] = [];
  for (const ev of orphanStarts) {
    const prev = startClusters[startClusters.length - 1];
    if (
      prev &&
      chairKey(prev) === chairKey(ev) &&
      Math.abs(ev.atMs - prev.atMs) <= START_CLUSTER_MS
    ) {
      startClusters[startClusters.length - 1] = preferStart(prev, ev);
    } else {
      startClusters.push(ev);
    }
  }
  picked.push(...startClusters);

  // Wi-Fi / other standalone: collapse rapid repeats per chair+type.
  restStandalone.sort((a, b) => a.atMs - b.atMs || a.id.localeCompare(b.id));
  const wifiKept: RawChairOpsEvent[] = [];
  for (const ev of restStandalone) {
    if (ev.eventType !== 'DEVICE_OFFLINE' && ev.eventType !== 'DEVICE_ONLINE') {
      wifiKept.push(ev);
      continue;
    }
    const prevIdx = [...wifiKept]
      .map((e, i) => ({ e, i }))
      .reverse()
      .find(
        ({ e }) => e.eventType === ev.eventType && chairKey(e) === chairKey(ev),
      )?.i;
    if (prevIdx != null) {
      const prev = wifiKept[prevIdx]!;
      if (Math.abs(ev.atMs - prev.atMs) <= WIFI_CLUSTER_MS) {
        if (ev.eventType === 'DEVICE_OFFLINE') {
          // Keep earliest offline in a flap.
          continue;
        }
        // Keep latest online; preserve offlineSince from the earlier one if present.
        wifiKept[prevIdx] = {
          ...ev,
          offlineSinceMs: prev.offlineSinceMs ?? ev.offlineSinceMs ?? null,
        };
        continue;
      }
    }
    wifiKept.push(ev);
  }
  picked.push(...wifiKept);

  return picked;
}

export function mergeAndSortOpsItems(items: OpsHistoryItem[]): OpsHistoryItem[] {
  return [...items].sort((a, b) => b.atMs - a.atMs || a.id.localeCompare(b.id));
}
