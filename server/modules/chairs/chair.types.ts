import type { ShellyAenergy } from '../shelly/shelly.types';

export interface PowerReading {
  powerWatts: number | null;
  isOnline: boolean;
  relayIsOn?: boolean;
  recordedAt?: Date;
  /** Gen2+ per-minute energy — optional; used after poller/offline gaps. */
  aenergy?: ShellyAenergy | null;
  /** Previous successful Shelly poll (for late-start detection). */
  lastPollSuccessAt?: Date | null;
}

export type ValidPowerReading = PowerReading & { powerWatts: number; isOnline: true };

export function isValidPowerReading(reading: PowerReading): reading is ValidPowerReading {
  return reading.isOnline === true && typeof reading.powerWatts === 'number' && Number.isFinite(reading.powerWatts) && reading.powerWatts >= 0;
}
