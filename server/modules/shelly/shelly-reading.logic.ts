import type { ShellyDeviceResult, ShellyReading } from './shelly.types';

/** A missing or invalid sample is not zero watts. Only finite, nonnegative readings
 * may participate in billing transitions. Cloud connectivity alone is insufficient. */
export function normalizeShellyReading(chairName: string, deviceId: string, entry?: ShellyDeviceResult): ShellyReading {
  const unavailable: ShellyReading = { chairName, deviceId, isOnline: false, powerWatts: null, relayIsOn: null, aenergy: null };
  if (!entry || entry.online !== 1) return unavailable;
  const ds = entry.status;
  const meter = ds?.meters?.[0];
  const raw = meter?.is_valid === false ? undefined : meter?.power ?? ds?.['switch:0']?.apower ?? ds?.['pm1:0']?.apower;
  const watts = typeof raw === 'number' && Number.isFinite(raw) && raw >= 0 ? raw : null;
  return {
    chairName, deviceId, isOnline: true, powerWatts: watts,
    relayIsOn: ds?.relays?.[0]?.ison ?? ds?.['switch:0']?.output ?? null,
    aenergy: ds?.['switch:0']?.aenergy ?? ds?.['pm1:0']?.aenergy ?? null,
  };
}
