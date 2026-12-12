import type { ShellyAenergy } from '../shelly/shelly.types';

export interface PowerReading {
  powerWatts: number;
  isOnline: boolean;
  relayIsOn?: boolean;
  recordedAt?: Date;
  /** Gen2+ per-minute energy — optional; used after poller/offline gaps. */
  aenergy?: ShellyAenergy | null;
  /** Previous successful Shelly poll (for late-start detection). */
  lastPollSuccessAt?: Date | null;
}
