/**
 * Learning-gain estimation and time-to-mastery forecasting.
 *
 * A 2D Kalman filter tracks [mastery, velocity] so a single noisy test day
 * does not look like a collapse: the measurement only updates mastery, while
 * the velocity component accumulates the trend across observations.
 *
 *   x_k = F x_{k-1} + w,  F = [[1, dt], [0, 1]]
 *   z_k = H x_k + v,      H = [1, 0]
 *
 * The forecast half couples that with an absorbing Markov chain over mastery
 * phases. With Q the transient block and N = (I - Q)^-1, the expected number
 * of sessions before mastery is t = N 1 and absorption probabilities are
 * B = N R - all computed from a state payload under 150 bytes.
 */

const STATE_BYTES = 5 * 4;
const STATE_PREFIX = 'k1.';

export interface GrowthState {
  mastery: number;
  velocity: number;
  /** Covariance entries of the symmetric 2x2 matrix. */
  p00: number;
  p01: number;
  p11: number;
}

export interface GrowthOptions {
  /** Process-noise intensity for the white-noise-acceleration model. */
  processNoise?: number;
  /** Observation variance (test-day noise, guessing, fatigue). */
  measurementNoise?: number;
}

export function initialGrowthState(mastery = 0.5): GrowthState {
  return { mastery: Number.isFinite(mastery) ? mastery : 0.5, velocity: 0, p00: 1, p01: 0, p11: 0.25 };
}

/** x' = F x ; P' = F P F^T + Q with Q from continuous white-noise acceleration. */
export function kalmanPredict(state: GrowthState, dtDays: number, options: GrowthOptions = {}): GrowthState {
  const dt = Math.max(0, Number(dtDays) || 0);
  const q = Math.max(1e-9, Number(options.processNoise ?? 0.02));
  const mastery = state.mastery + state.velocity * dt;
  const velocity = state.velocity;
  const p00 = state.p00 + 2 * dt * state.p01 + dt * dt * state.p11 + (q * dt * dt * dt) / 3;
  const p01 = state.p01 + dt * state.p11 + (q * dt * dt) / 2;
  const p11 = state.p11 + q * dt;
  return { mastery, velocity, p00, p01, p11 };
}

/** Scalar observation of mastery: K = P H^T / (H P H^T + R). */
export function kalmanUpdate(state: GrowthState, observation: number, measurementNoise = 0.25): GrowthState {
  const r = Math.max(1e-9, Number(measurementNoise) || 0.25);
  const innovation = Number(observation) - state.mastery;
  const s = state.p00 + r;
  const k0 = state.p00 / s;
  const k1 = state.p01 / s;
  const mastery = state.mastery + k0 * innovation;
  const velocity = state.velocity + k1 * innovation;
  const p00 = (1 - k0) * state.p00;
  const p01 = (1 - k0) * state.p01;
  const p11 = state.p11 - k1 * state.p01;
  return { mastery, velocity, p00, p01, p11 };
}

/** Runs predict/update over a student's chronological score observations. */
export function smoothGrowth(
  observations: ReadonlyArray<{ score: number; dtDays: number }>,
  options: GrowthOptions & { initial?: GrowthState } = {},
): GrowthState[] {
  let state = options.initial || initialGrowthState();
  const trajectory: GrowthState[] = [state];
  for (const observation of observations || []) {
    state = kalmanPredict(state, Math.max(0, Number(observation?.dtDays) || 0), options);
    state = kalmanUpdate(state, Number(observation?.score) || 0, options.measurementNoise);
    trajectory.push(state);
  }
  return trajectory;
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(text: string): Uint8Array {
  const padded = text.replace(/-/g, '+').replace(/_/g, '/');
  const binary = atob(padded + '='.repeat((4 - (padded.length % 4)) % 4));
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

/** 5 float32 values (20 bytes) -> ~28 characters, far below the 150-byte cap. */
export function encodeGrowthState(state: GrowthState): string {
  const buffer = new ArrayBuffer(STATE_BYTES);
  const view = new DataView(buffer);
  [state.mastery, state.velocity, state.p00, state.p01, state.p11].forEach((value, index) =>
    view.setFloat32(index * 4, Number(value) || 0, true),
  );
  return STATE_PREFIX + toBase64Url(new Uint8Array(buffer));
}

export function growthStateBytes(state: GrowthState): number {
  return encodeGrowthState(state).length;
}

export function decodeGrowthState(text: string | null | undefined): GrowthState | null {
  const raw = String(text ?? '');
  if (!raw.startsWith(STATE_PREFIX)) return null;
  try {
    const bytes = fromBase64Url(raw.slice(STATE_PREFIX.length));
    if (bytes.length !== STATE_BYTES) return null;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const [mastery, velocity, p00, p01, p11] = Array.from({ length: 5 }, (_, index) => view.getFloat32(index * 4, true));
    if (![mastery, velocity, p00, p01, p11].every(Number.isFinite)) return null;
    return { mastery, velocity, p00, p01, p11 };
  } catch {
    return null;
  }
}

/* --------------------------- absorbing Markov chain --------------------------- */

export interface AbsorbingMarkovForecast {
  /** N = (I - Q)^-1 */
  fundamental: number[][];
  /** Expected sessions until absorption from each transient state. */
  expectedSteps: number[];
  /** N R: probability of ending in each absorbing state. */
  absorption: number[][];
  /** Total probability of eventual absorption (must be 1). */
  absorptionProbabilities: number[];
}

function invertMatrix(matrix: number[][]): number[][] {
  const size = matrix.length;
  const augmented = matrix.map((row, index) => [
    ...row.map((value) => Number(value)),
    ...Array.from({ length: size }, (_, col) => (col === index ? 1 : 0)),
  ]);
  for (let pivot = 0; pivot < size; pivot += 1) {
    let best = pivot;
    for (let row = pivot + 1; row < size; row += 1) {
      if (Math.abs(augmented[row][pivot]) > Math.abs(augmented[best][pivot])) best = row;
    }
    if (Math.abs(augmented[best][pivot]) < 1e-12) throw new Error('The transient block is singular; mastery is not reachable.');
    if (best !== pivot) [augmented[pivot], augmented[best]] = [augmented[best], augmented[pivot]];
    const scale = augmented[pivot][pivot];
    for (let col = 0; col < size * 2; col += 1) augmented[pivot][col] /= scale;
    for (let row = 0; row < size; row += 1) {
      if (row === pivot) continue;
      const factor = augmented[row][pivot];
      if (factor === 0) continue;
      for (let col = 0; col < size * 2; col += 1) augmented[row][col] -= factor * augmented[pivot][col];
    }
  }
  return augmented.map((row) => row.slice(size).map((value) => Number(value.toFixed(12))));
}

/**
 * transition: square row-stochastic matrix. The first `transientStates` are
 * transient; the rest are absorbing (mastered, dropped, ...).
 */
export function absorbingMarkovForecast(transition: readonly number[][], transientStates: number): AbsorbingMarkovForecast {
  const size = transition.length;
  const transient = Math.max(1, Math.min(size - 1, Math.trunc(transientStates)));
  if (size < 2) throw new Error('An absorbing chain needs at least one transient and one absorbing state.');
  transition.forEach((row, index) => {
    if (row.length !== size) throw new Error(`Row ${index} must have ${size} entries.`);
    const sum = row.reduce((total, value) => total + Math.max(0, Number(value) || 0), 0);
    if (Math.abs(sum - 1) > 1e-6) throw new Error(`Row ${index} is not stochastic (sum ${sum}).`);
  });
  const q = Array.from({ length: transient }, (_, row) =>
    Array.from({ length: transient }, (_, col) => Number(transition[row][col]) || 0),
  );
  const r = Array.from({ length: transient }, (_, row) =>
    Array.from({ length: size - transient }, (_, col) => Number(transition[row][transient + col]) || 0),
  );
  const identity = Array.from({ length: transient }, (_, row) =>
    Array.from({ length: transient }, (_, col) => (row === col ? 1 : 0)),
  );
  const iMinusQ = identity.map((row, index) => row.map((value, col) => value - q[index][col]));
  const fundamental = invertMatrix(iMinusQ);
  const expectedSteps = fundamental.map((row) => Number(row.reduce((sum, value) => sum + value, 0).toFixed(6)));
  const absorption = fundamental.map((row) =>
    r[0].map((_, absorbing) =>
      Number(row.reduce((sum, value, index) => sum + value * r[index][absorbing], 0).toFixed(6)),
    ),
  );
  return {
    fundamental,
    expectedSteps,
    absorption,
    absorptionProbabilities: absorption.map((row) => Number(row.reduce((sum, value) => sum + value, 0).toFixed(6))),
  };
}
