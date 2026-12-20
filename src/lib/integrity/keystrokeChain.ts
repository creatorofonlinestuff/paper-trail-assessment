/**
 * TypeScript fallback for the Rust/Wasm integrity engine.
 *
 * The algorithms mirror `rust-integrity/src/lib.rs`; a shared fixed vector in
 * the tests keeps both implementations honest.
 */

export interface KeystrokeSample {
  addedChars: number;
  removedChars: number;
  elapsedMs: number;
  /**
   * True when the text came from a deterministic hardware remap (a broken key
   * substituted by a spare one). These samples are whitelisted from biometric
   * drift scoring: the substitution is mechanical, not a change of author.
   */
  remapped?: boolean;
}

export interface AnomalyReport {
  score: number;
  pasteBurst: boolean;
  cadenceAnomaly: boolean;
  burstRatio: number;
  charsPerSecond: number;
  remappedSamples: number;
}

export const GENESIS_HASH = '00'.repeat(32);

function bytesToHex(bytes: Uint8Array): string {
  return [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

function hexToBytes(hex: string): Uint8Array {
  const clean = String(hex || '').replace(/[^0-9a-f]/gi, '');
  const bytes = new Uint8Array(Math.floor(clean.length / 2));
  for (let index = 0; index < bytes.length; index += 1) {
    bytes[index] = Number.parseInt(clean.slice(index * 2, index * 2 + 2), 16);
  }
  return bytes;
}

/** SHA-256(previous_state_bytes || snapshot_utf8). */
export async function chainStep(previousHex: string, snapshot: string): Promise<string> {
  const previous = hexToBytes(previousHex);
  const payload = new TextEncoder().encode(String(snapshot));
  const combined = new Uint8Array(previous.length + payload.length);
  combined.set(previous, 0);
  combined.set(payload, previous.length);
  const digest = await crypto.subtle.digest('SHA-256', combined);
  return bytesToHex(new Uint8Array(digest));
}

export async function buildChain(snapshots: string[]): Promise<string[]> {
  let previous = GENESIS_HASH;
  const chain: string[] = [];
  for (const snapshot of snapshots || []) {
    previous = await chainStep(previous, snapshot);
    chain.push(previous);
  }
  return chain;
}

export async function verifyChain(snapshots: string[], expected: string[]): Promise<boolean> {
  if (!Array.isArray(expected) || snapshots.length !== expected.length) return false;
  const chain = await buildChain(snapshots);
  return chain.every((hash, index) => hash === expected[index]);
}

function coefficientOfVariation(values: number[]): number {
  if (!values.length) return 0;
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  if (mean <= Number.EPSILON) return 0;
  const variance = values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length;
  return Math.sqrt(variance) / mean;
}

export function scoreAnomaly(samples: KeystrokeSample[]): AnomalyReport {
  const list = (samples || []).filter(
    (sample) => sample && Number.isFinite(sample.addedChars) && Number.isFinite(sample.elapsedMs),
  );
  const hardware = list.filter((sample) => !sample.remapped);
  const remappedSamples = list.length - hardware.length;
  const totalAdded = list.reduce((sum, sample) => sum + Math.max(0, sample.addedChars), 0);
  const totalMs = list.reduce((sum, sample) => sum + Math.max(0, sample.elapsedMs), 0);
  if (totalAdded === 0) {
    return {
      score: 0,
      pasteBurst: false,
      cadenceAnomaly: false,
      burstRatio: 0,
      charsPerSecond: 0,
      remappedSamples,
    };
  }
  // Hardware remaps are deterministic single-key substitutions: they can not be
  // paste bursts and must not skew the cadence distribution.
  const burstChars = hardware
    .filter((sample) => sample.addedChars >= 60 && sample.elapsedMs <= 250)
    .reduce((sum, sample) => sum + sample.addedChars, 0);
  const burstRatio = burstChars / totalAdded;
  const pasteBurst = burstChars > 0;

  const speeds = hardware
    .filter((sample) => sample.elapsedMs > 50 && sample.addedChars > 0)
    .map((sample) => sample.addedChars / (sample.elapsedMs / 1000));
  const cv = coefficientOfVariation(speeds);
  const cadenceAnomaly = speeds.length >= 4 && cv > 1.8;
  const cadenceComponent = speeds.length >= 4 ? Math.min(30, cv * 10) : 0;
  const score = Math.min(100, Math.min(70, burstRatio * 100) + cadenceComponent);

  return {
    score: Math.round(score * 10) / 10,
    pasteBurst,
    cadenceAnomaly,
    burstRatio: Math.round(burstRatio * 1000) / 1000,
    charsPerSecond: Math.round((totalAdded / (Math.max(1, totalMs) / 1000)) * 100) / 100,
    remappedSamples,
  };
}
