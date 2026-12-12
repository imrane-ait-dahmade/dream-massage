/**
 * Pure helpers: reconstruct session boundaries from Shelly aenergy.by_minute.
 *
 * Gen2 Switch/PM status exposes only the last 3 complete minutes:
 *   by_minute[0] = mWh in the minute preceding minute_ts
 *   by_minute[1] = two minutes before minute_ts
 *   by_minute[2] = three minutes before minute_ts
 * Avg watts for a bucket ≈ mWh * 60 / 1000.
 */

export type EnergyMinuteSample = {
  /** UTC ms at the START of that complete minute. */
  minuteStartMs: number;
  /** Average active power during that minute (W). */
  avgPowerWatts: number;
  mWh: number;
};

export type AenergyPayload = {
  by_minute?: number[];
  minute_ts?: number;
  total?: number;
};

/** Convert Shelly aenergy payload into chronological samples (oldest → newest). */
export function parseAenergyMinutes(aenergy: AenergyPayload | null | undefined): EnergyMinuteSample[] {
  if (!aenergy?.by_minute?.length || aenergy.minute_ts == null) return [];
  const minuteTsSec = aenergy.minute_ts;
  // minute_ts is start of the CURRENT (incomplete) minute; by_minute[0] is the previous one.
  const samples: EnergyMinuteSample[] = [];
  for (let i = aenergy.by_minute.length - 1; i >= 0; i -= 1) {
    const mWh = Number(aenergy.by_minute[i] ?? 0);
    const minuteStartMs = (minuteTsSec - (i + 1) * 60) * 1000;
    samples.push({
      minuteStartMs,
      mWh,
      avgPowerWatts: Math.round((mWh * 60) / 1000 * 10) / 10,
    });
  }
  return samples;
}

/** End of a complete minute bucket (exclusive upper bound → use as endedAt). */
export function minuteEndMs(sample: EnergyMinuteSample): number {
  return sample.minuteStartMs + 60_000;
}

/** Last minute (newest) where average power was at/above threshold. */
export function findLastHighPowerMinute(
  samples: EnergyMinuteSample[],
  thresholdWatts: number,
): EnergyMinuteSample | null {
  for (let i = samples.length - 1; i >= 0; i -= 1) {
    const s = samples[i]!;
    if (s.avgPowerWatts >= thresholdWatts) return s;
  }
  return null;
}

/** First minute (oldest) where average power was at/above threshold. */
export function findFirstHighPowerMinute(
  samples: EnergyMinuteSample[],
  thresholdWatts: number,
): EnergyMinuteSample | null {
  for (const s of samples) {
    if (s.avgPowerWatts >= thresholdWatts) return s;
  }
  return null;
}

/**
 * Infer session end after an offline gap using energy history.
 * Returns null when history cannot support a confident end.
 */
export function reconstructEndFromEnergy(input: {
  samples: EnergyMinuteSample[];
  stopThresholdWatts: number;
  /** Prefer start threshold for "was running" — slightly higher than stop. */
  runningThresholdWatts: number;
  startedAtMs: number;
  offlineSinceMs: number | null;
  reconnectMs: number;
}): { endedAtMs: number; confidence: 'high' | 'low' } | null {
  if (input.samples.length === 0) return null;

  const lastHigh = findLastHighPowerMinute(input.samples, input.runningThresholdWatts);
  if (lastHigh) {
    const endedAtMs = minuteEndMs(lastHigh);
    if (endedAtMs < input.startedAtMs) return null;
    if (endedAtMs > input.reconnectMs) return null;
    // High confidence when the transition into low power is visible in the 3-min window.
    const newer = input.samples.filter((s) => s.minuteStartMs > lastHigh.minuteStartMs);
    const allNewerLow = newer.every((s) => s.avgPowerWatts < input.runningThresholdWatts);
    return {
      endedAtMs,
      confidence: allNewerLow && newer.length > 0 ? 'high' : 'low',
    };
  }

  // All visible minutes are low — session ended at or before the oldest sample.
  const oldest = input.samples[0]!;
  const endedAtMs = oldest.minuteStartMs; // start of oldest low minute ≈ end of prior activity
  if (endedAtMs < input.startedAtMs) return null;
  return { endedAtMs, confidence: 'low' };
}

/**
 * Infer session start after a poller gap using energy history.
 * Only useful when the rise into high power is still inside the 3-min window.
 */
export function reconstructStartFromEnergy(input: {
  samples: EnergyMinuteSample[];
  runningThresholdWatts: number;
  detectedAtMs: number;
  gapStartedMs: number | null;
}): { startedAtMs: number; confidence: 'high' | 'low' } | null {
  if (input.samples.length === 0) return null;
  const firstHigh = findFirstHighPowerMinute(input.samples, input.runningThresholdWatts);
  if (!firstHigh) return null;
  const startedAtMs = firstHigh.minuteStartMs;
  if (startedAtMs > input.detectedAtMs) return null;
  if (input.gapStartedMs != null && startedAtMs < input.gapStartedMs - 60_000) {
    // Outside what we can see — do not invent a far-back start.
    return null;
  }
  const older = input.samples.filter((s) => s.minuteStartMs < firstHigh.minuteStartMs);
  const riseVisible = older.some((s) => s.avgPowerWatts < input.runningThresholdWatts);
  return {
    startedAtMs,
    confidence: riseVisible ? 'high' : 'low',
  };
}
