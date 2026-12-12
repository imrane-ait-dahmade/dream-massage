/**
 * Pure rules for resolving which OPEN shift a new ChairSession should attach to.
 * Shop-wide: at most one OPEN shift when self-start / mono-shift mode is active.
 */

export type OpenShiftResolveResult = {
  shiftId: string | null;
  anomalyType: string | null;
};

export function resolveOpenShiftForSession(
  openShiftIds: string[],
): OpenShiftResolveResult {
  if (openShiftIds.length === 0) {
    return { shiftId: null, anomalyType: 'NO_OPEN_SHIFT' };
  }
  if (openShiftIds.length === 1) {
    return { shiftId: openShiftIds[0]!, anomalyType: null };
  }
  return { shiftId: null, anomalyType: 'MULTIPLE_OPEN_SHIFTS' };
}

export function buildShiftAlreadyOpenMessage(staffName: string, shiftTypeLabel: string): string {
  return `Un shift est déjà actif : ${staffName} — ${shiftTypeLabel}.`;
}

/**
 * Only block when attribution is ambiguous (multiple OPEN shifts).
 * NO_OPEN_SHIFT must NEVER block: always create the session from the first
 * detection and flag it — otherwise massages during shift gaps are shortened
 * when the next shift opens and the chair is re-detected.
 */
export function shouldBlockFinancialSessionCreation(
  selfStartEnabled: boolean,
  resolved: OpenShiftResolveResult,
): boolean {
  if (!selfStartEnabled) return false;
  return resolved.anomalyType === 'MULTIPLE_OPEN_SHIFTS';
}

/** Orphan ACTIVE sessions (shiftId null) can be attached when a single shift opens. */
export function shouldAttachOrphanSessionToShift(input: {
  sessionShiftId: string | null;
  sessionStatus: string;
  openShiftId: string;
}): boolean {
  if (input.sessionStatus !== 'ACTIVE') return false;
  if (input.sessionShiftId != null && input.sessionShiftId !== '') return false;
  return input.openShiftId.length > 0;
}
