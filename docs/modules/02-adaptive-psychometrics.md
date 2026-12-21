# 02 · Adaptive Psychometrics & Math

> Code-complete blueprint for the deterministic math core: PCG64 randomness,
> Cuckoo deduplication, Glicko-2, 3PL/M-CIRT, DINA Q-matrix diagnosis, OMP
> compressed sensing, Kalman growth and FSRS decay.

## 1. Purpose & real-world problem solved

Every adaptive decision in Papertrail - which question comes next, which
variant a student sees, how confident a diagnosis is, when to review - must be
reproducible from a seed and cheap enough to run on a phone inside an exam.
This module is that engine: pure functions, no clocks, no network, no hidden
randomness. A paper carries one seed; every client reconstructs the exact same
question order, distractor order and diagram geometry.

It also keeps payloads small enough to sync and seal: Cuckoo fingerprints,
PQ/SimHash codes, CSR gradebooks and a 28-character Kalman state.

## 2. Architecture & data flow

```
seed (text/number/bigint)
        │
        ▼
   PCG64 stream ──────────────► variants, distractor order, diagram geometry
        │                      Cuckoo filter (seen items)
        ▼
 response data (correct/incorrect, marks)
        │
        ├─ 3PL / M-CIRT ──► ability θ, standard errors
        ├─ Glicko-2 ─────► rating, RD, volatility
        ├─ DINA ─────────► per-skill mastery bitmask + marginals
        ├─ OMP ──────────► sparse deficit profile from composite items
        ├─ Kalman ───────► [mastery, velocity] + absorbing-Markov forecast
        └─ FSRS ─────────► stability, difficulty, next review
```

## 3. Public TypeScript contracts & equations

```ts
export interface Pcg64Snapshot { state: string; inc: string; }
export class Pcg64 {
  constructor(seed?: bigint | number | string, sequence?: bigint | number);
  seed(seed: bigint | number | string, sequence?: bigint | number): this;
  nextUint64(): bigint;
  next(): number;                         // [0, 1)
  nextInt(bound: number | bigint): number; // unbiased, Lemire
  nextBetween(min: number, max: number): number;
  pick<T>(items: readonly T[]): T | undefined;
  shuffle<T>(items: readonly T[]): T[];
  fork(label?: string | number): Pcg64;
  clone(): Pcg64;
  snapshot(): Pcg64Snapshot;
  static fromSnapshot(snapshot: Pcg64Snapshot): Pcg64;
  get streamId(): bigint;
}

export interface Glicko2Player { rating: number; rd: number; volatility: number; }
export interface Glicko2Result { opponentRating: number; opponentRd: number; score: number; }

export interface Irt3PlItem { id: string; a: number; b: number; c: number; }

export interface MirtItem { id: string; a: number[]; d: number; c: number; }
export interface MirtEstimate {
  theta: number[]; standardErrors: number[]; iterations: number;
  converged: boolean; logLikelihood: number; aicc: number;
}

export interface DinaItem { id: string; q: number[]; guess: number; slip: number; }
export interface DinaDiagnosis {
  marginal: number[]; mapMask: bigint; mapProbability: number;
  profiles: number; exact: boolean; missingSkills: number[]; itemMask: bigint[];
}

export interface OmpResult { x: number[]; support: number[]; residualNorm: number; iterations: number; converged: boolean; }

export interface GrowthState { mastery: number; velocity: number; p00: number; p01: number; p11: number; }

export type FsrsRating = 'again' | 'hard' | 'good' | 'easy';
export interface FsrsCard { stability: number; difficulty: number; reps: number; lapses: number; lastReviewMs: number | null; dueMs: number | null; }
```

**Governing equations**

- PCG64 state: `s' = (s · M + inc) mod 2¹²⁸` with
  `M = 0x2360ed051fc65da44385df649fccf645`; output XSL-RR:
  `out = rotr64((s' >> 64) ⊕ (s' & (2⁶⁴−1)), s' >> 122)`.
- Uniform double: `u = (nextUint64() >> 11) / 2⁵³`.
- Lemire bounded int: `p = nextUint64() · n`; accept `p >> 64` when the low
  64 bits clear the rejection threshold `(2⁶⁴ − n) mod n`.
- Cuckoo alternate bucket: `i₂ = i₁ ⊕ hash(fingerprint)`.
- Glicko-2: `g(φ) = 1/√(1 + 3φ²/π²)`, `E = 1/(1 + e^{−g(φ_opp)(μ−μ_opp)})`,
  `v = (Σ g²E(1−E))^{−1}`, `Δ = v·Σ g(score − E)`,
  `φ* = √(φ² + σ'²)`, `φ' = 1/√(1/φ*² + 1/v)`, `μ' = μ + φ'²·Σ g(score − E)`.
- 3PL: `P(X=1|θ) = c + (1−c)/(1 + e^{−a(θ−b)})`.
- 3PL Fisher information:
  `I(θ) = a² · ((P−c)/(1−c))² · (1−P) / P`.
- KL item selection: `KL_j(θ₀‖θ₁) = Σ_{x∈{0,1}} p_x(θ₀) log(p_x(θ₀)/p_x(θ₁))`.
- M-CIRT: `P = c + (1−c)·σ(a·θ + d)`; Fisher scoring
  `θ ← θ + (I + τI)^{-1}(∇ − τθ)`, step clamped to `‖Δ‖∞ ≤ 0.5`.
- DINA: `η_ij = Π_k α_ik^{q_jk} = 1 ⇔ (α & q_j) = q_j`;
  `P(X=1|η) = η(1−s) + (1−η)g`.
- OMP: `min ‖x‖₁ s.t. Φx = y`; iterate
  `j* = argmax_j |φ_jᵀ r|`, re-solve `argmin ‖y − Φ_S x_S‖₂`.
- Kalman: `x' = Fx`, `P' = FPFᵀ + Q`, `K = PHᵀ(HPHᵀ + R)^{-1}`,
  `x ← x' + K(z − Hx')`, `P ← (I − KH)P'`.
- Absorption: `N = (I − Q)^{-1}`, `t = N·1`, `B = N·R`.
- FSRS: `R(t,S) = (1 + (19/81)·t/S)^{−0.5}`;
  `interval = (S/(19/81))·(R_target^{−2} − 1)`.

## 4. Core reference implementation

### 4.1 PCG64

```ts
export const PCG64_MULTIPLIER = 0x2360ed051fc65da44385df649fccf645n;
export const PCG64_MASK_64 = (1n << 64n) - 1n;
export const PCG64_MASK_128 = (1n << 128n) - 1n;
export const PCG64_DEFAULT_INCREMENT = 0x5851f42d4c957f2d14057b7ef767814fn;

function rotr64(value: bigint, rotation: bigint): bigint {
  const shift = rotation & 63n;
  if (shift === 0n) return value & PCG64_MASK_64;
  const masked = value & PCG64_MASK_64;
  return ((masked >> shift) | (masked << (64n - shift))) & PCG64_MASK_64;
}

export function pcg64Output(state: bigint): bigint {
  const bounded = state & PCG64_MASK_128;
  const rotation = bounded >> 122n;
  const xored = (bounded >> 64n) ^ (bounded & PCG64_MASK_64);
  return rotr64(xored, rotation);
}

export class Pcg64 {
  private state = 0n;
  private inc = PCG64_DEFAULT_INCREMENT;
  constructor(seed: bigint | number | string = 0n, sequence: bigint | number = 0n) { this.seed(seed, sequence); }
  seed(seed: bigint | number | string, sequence: bigint | number = 0n): this {
    this.state = 0n;
    this.inc = ((parseSeed(sequence) << 1n) | 1n) & PCG64_MASK_128;
    this.nextUint64();
    this.state = (this.state + parseSeed(seed)) & PCG64_MASK_128;
    this.nextUint64();
    return this;
  }
  nextUint64(): bigint {
    this.state = (this.state * PCG64_MULTIPLIER + this.inc) & PCG64_MASK_128;
    return pcg64Output(this.state);
  }
  next(): number { return Number(this.nextUint64() >> 11n) / 9007199254740992; }
  nextInt(bound: number | bigint): number {
    const range = typeof bound === 'bigint' ? bound : BigInt(Math.trunc(Number(bound)));
    if (range <= 0n) throw new RangeError('nextInt bound must be positive.');
    for (;;) {
      const product = this.nextUint64() * range;
      const low = product & PCG64_MASK_64;
      if (low < range && low < ((1n << 64n) - range) % range) continue;
      return Number(product >> 64n);
    }
  }
  shuffle<T>(items: readonly T[]): T[] {
    const out = [...items];
    for (let index = out.length - 1; index > 0; index -= 1) {
      const swap = this.nextInt(index + 1);
      [out[index], out[swap]] = [out[swap], out[index]];
    }
    return out;
  }
}
```

### 4.2 Cuckoo filter

```ts
private hashPair(item: string): { index: bigint; fingerprint: number } {
  const hash = fnv1a64Big(String(item));
  const index = hash & BigInt(this.bucketCount - 1);
  let fingerprint = Number((hash >> 32n) & BigInt(this.fingerprintMask));
  if (fingerprint === 0) fingerprint = 1;
  return { index, fingerprint };
}

private alternate(index: bigint, fingerprint: number): bigint {
  const mask = BigInt(this.bucketCount - 1);
  return (index ^ (fingerprintHash(fingerprint) & mask)) & mask;
}

has(item: string): boolean {
  const { index, fingerprint } = this.hashPair(item);
  return this.bucketHas(index, fingerprint) || this.bucketHas(this.alternate(index, fingerprint), fingerprint);
}
```

Serialization packs a header (`magic`, version, bits/bucket size, bucket count,
count), an occupancy bitmap and the occupied fingerprints at `bits` each -
`byteLength() = 11 + ⌈capacity/8⌉ + ⌈count·bits/8⌉`.

### 4.3 Glicko-2

```ts
function glickoG(phi: number): number { return 1 / Math.sqrt(1 + (3 * phi * phi) / (Math.PI * Math.PI)); }
function glickoE(mu: number, muOpponent: number, phiOpponent: number): number {
  return 1 / (1 + Math.exp(-glickoG(phiOpponent) * (mu - muOpponent)));
}

export function updateGlicko2(player: Glicko2Player, results: readonly Glicko2Result[], options: Glicko2Options = {}): Glicko2Player {
  const tau = Math.max(0.01, Number(options.tau) || GLICKO2_TAU);
  const mu = (Number(player.rating) - 1500) / GLICKO2_SCALE;
  const phi = Math.max(0.01, Number(player.rd) / GLICKO2_SCALE);
  const sigma = Math.max(1e-4, Number(player.volatility) || 0.06);
  if (!results.length) {
    return { rating: Number(player.rating), rd: Math.max(30, Math.min(350, Math.sqrt(phi * phi + sigma * sigma) * GLICKO2_SCALE)), volatility: sigma };
  }
  let vInverse = 0;
  let deltaSum = 0;
  for (const result of results) {
    const muOpponent = (Number(result.opponentRating) - 1500) / GLICKO2_SCALE;
    const phiOpponent = Math.max(0.01, Number(result.opponentRd) / GLICKO2_SCALE);
    const g = glickoG(phiOpponent);
    const expected = glickoE(mu, muOpponent, phiOpponent);
    vInverse += g * g * expected * (1 - expected);
    deltaSum += g * (Math.max(0, Math.min(1, result.score)) - expected);
  }
  const v = vInverse > 0 ? 1 / vInverse : 1;
  const delta = v * deltaSum;
  const sigmaPrime = solveVolatility(delta, phi, sigma, v, tau, GLICKO2_EPSILON);
  const phiStar = Math.sqrt(phi * phi + sigmaPrime * sigmaPrime);
  const phiPrime = 1 / Math.sqrt(1 / (phiStar * phiStar) + 1 / v);
  const muPrime = mu + phiPrime * phiPrime * deltaSum;
  return {
    rating: Number((muPrime * GLICKO2_SCALE + 1500).toFixed(4)),
    rd: Number(Math.max(30, Math.min(350, phiPrime * GLICKO2_SCALE)).toFixed(4)),
    volatility: Number(sigmaPrime.toFixed(6)),
  };
}
```

### 4.4 3PL, information and KL selection

```ts
export function prob3Pl(theta: number, item: Pick<Irt3PlItem, 'a' | 'b' | 'c'>): number {
  const c = Math.max(0, Math.min(0.99, Number(item.c)));
  const exponent = Math.max(-60, Math.min(60, -Number(item.a) * (Number(theta) - Number(item.b))));
  return c + (1 - c) / (1 + Math.exp(exponent));
}

export function information3Pl(theta: number, item: Pick<Irt3PlItem, 'a' | 'b' | 'c'>): number {
  const p = prob3Pl(theta, item);
  const c = Math.max(0, Math.min(0.99, Number(item.c)));
  const q = 1 - p;
  if (q <= 0) return 0;
  const ratio = (p - c) / Math.max(1e-9, 1 - c);
  return (Number(item.a) * Number(item.a) * ratio * ratio * q) / Math.max(1e-9, p);
}

export function klInformation(item: Pick<Irt3PlItem, 'a' | 'b' | 'c'>, theta0: number, theta1: number): number {
  const clampProb = (value: number) => Math.max(1e-9, Math.min(1 - 1e-9, value));
  const p0 = clampProb(prob3Pl(theta0, item));
  const p1 = clampProb(prob3Pl(theta1, item));
  const q0 = 1 - p0;
  const q1 = 1 - p1;
  return Math.max(0, p0 * Math.log(p0 / p1) + q0 * Math.log(q0 / q1));
}
```

### 4.5 M-CIRT and DINA

```ts
export function mirtGradient(theta: readonly number[], items: readonly MirtItem[], responses: readonly number[]): MirtGradient {
  const k = Math.max(1, theta.length);
  const score = zeros(k);
  const information = Array.from({ length: k }, () => zeros(k));
  let logLikelihood = 0;
  items.forEach((item, index) => {
    const p = clampProbability(mirtProbability(theta, item));
    const x = responses[index] ? 1 : 0;
    logLikelihood += x * Math.log(p) + (1 - x) * Math.log(1 - p);
    const z = (item.a || []).reduce((sum, a, dim) => sum + Number(a) * (theta[dim] ?? 0), 0) + Number(item.d || 0);
    const s = sigmoid(z);
    const c = Math.max(0, Math.min(0.99, Number(item.c) || 0));
    const slope = (1 - c) * s * (1 - s);
    const weight = (slope * slope) / (p * (1 - p));
    for (let row = 0; row < k; row += 1) {
      const aRow = Number(item.a?.[row] || 0);
      score[row] += ((x - p) / (p * (1 - p))) * slope * aRow;
      for (let col = 0; col < k; col += 1) information[row][col] += weight * aRow * Number(item.a?.[col] || 0);
    }
  });
  return { score, information, logLikelihood };
}

export function qRowToMask(q: readonly number[]): bigint {
  let mask = 0n;
  (q || []).forEach((value, index) => { if (Number(value) > 0) mask |= 1n << BigInt(index); });
  return mask;
}

export function dinaEta(alpha: bigint, qMask: bigint): 0 | 1 {
  return (alpha & qMask) === qMask ? 1 : 0;
}

export function dinaItemProbability(eta: 0 | 1, guess: number, slip: number): number {
  const g = Math.max(1e-6, Math.min(0.6, Number(guess) || 0));
  const s = Math.max(1e-6, Math.min(0.6, Number(slip) || 0));
  return eta ? 1 - s : g;
}
```

`diagnoseDina` enumerates all `2^k` profiles for `k ≤ 16` (exact posterior
marginals) and otherwise runs deterministic coordinate ascent from full
mastery. `estimateMirtTheta` runs Fisher scoring with a standard-normal prior
and returns `aicc = −2ℓ + 2p + 2p(p+1)/(n−p−1)`.

### 4.6 OMP compressed sensing

```ts
for (; iterations < maxIterations && !converged; iterations += 1) {
  let bestColumn = -1;
  let bestCorrelation = 0;
  for (let column = 0; column < objectives; column += 1) {
    if (inSupport.has(column)) continue;
    let correlation = 0;
    for (let sample = 0; sample < measurements; sample += 1) correlation += Number(phi[sample][column] || 0) * residual[sample];
    correlation = Math.abs(correlation);
    if (correlation > bestCorrelation + 1e-15) { bestCorrelation = correlation; bestColumn = column; }
  }
  if (bestColumn < 0 || bestCorrelation <= 1e-12) break;
  support.push(bestColumn);
  inSupport.add(bestColumn);
  coefficients = leastSquares(phi, support, y);
  for (let sample = 0; sample < measurements; sample += 1) {
    let fitted = 0;
    for (let index = 0; index < support.length; index += 1) fitted += Number(phi[sample][support[index]] || 0) * coefficients[index];
    residual[sample] = Number(y[sample] || 0) - fitted;
  }
  converged = norm(residual) <= tolerance;
}
```

`leastSquares` forms `AᵀA + 1e-10·I` and solves it with Cholesky.

### 4.7 Kalman growth

```ts
export function kalmanPredict(state: GrowthState, dtDays: number, options: GrowthOptions = {}): GrowthState {
  const dt = Math.max(0, Number(dtDays) || 0);
  const q = Math.max(1e-9, Number(options.processNoise ?? 0.02));
  const p00 = state.p00 + 2 * dt * state.p01 + dt * dt * state.p11 + (q * dt * dt * dt) / 3;
  const p01 = state.p01 + dt * state.p11 + (q * dt * dt) / 2;
  const p11 = state.p11 + q * dt;
  return { mastery: state.mastery + state.velocity * dt, velocity: state.velocity, p00, p01, p11 };
}

export function kalmanUpdate(state: GrowthState, observation: number, measurementNoise = 0.25): GrowthState {
  const r = Math.max(1e-9, Number(measurementNoise) || 0.25);
  const innovation = Number(observation) - state.mastery;
  const s = state.p00 + r;
  const k0 = state.p00 / s;
  const k1 = state.p01 / s;
  return {
    mastery: state.mastery + k0 * innovation,
    velocity: state.velocity + k1 * innovation,
    p00: (1 - k0) * state.p00,
    p01: (1 - k0) * state.p01,
    p11: state.p11 - k1 * state.p01,
  };
}
```

The wire state is 5 float32 values (20 bytes) in a `k1.` + base64url string,
about 28 characters - far below the 150-byte cap.

### 4.8 FSRS

```ts
export const FSRS_DECAY = -0.5;
export const FSRS_FACTOR = 19 / 81;

export function fsrsRetrievability(elapsedDays: number, stability: number): number {
  const t = Math.max(0, Number(elapsedDays) || 0);
  const s = Math.max(0.1, Number(stability) || 0.1);
  return Math.max(0, Math.min(1, Math.pow(1 + FSRS_FACTOR * (t / s), FSRS_DECAY)));
}

export function fsrsIntervalDays(stability: number, targetRetention = 0.9): number {
  const s = Math.max(0.1, Number(stability) || 0.1);
  const retention = Math.max(0.5, Math.min(0.99, Number(targetRetention) || 0.9));
  const raw = (s / FSRS_FACTOR) * (Math.pow(retention, 1 / FSRS_DECAY) - 1);
  return Math.max(1, Math.round(raw * 10) / 10);
}
```

`updateFsrs` selects one of two stability laws: for a lapse,
`S' = w₁₁·D^{−w₁₂}·((S+1)^{w₁₃}−1)·e^{w₁₄(1−R)}`; for success,
`S' = S·(1 + e^{w₈}·(11−D)·S^{−w₉}·(e^{(1−R)w₁₀}−1)·hard·easy)`.

## 5. Failure modes, fallbacks & test invariants

| Failure | Fallback | Guard |
|---|---|---|
| Non-finite seed | `parseSeed` → 0 / text hash | `assert.equal(parseSeed('0x2a'), 42n)` |
| `nextInt(0)` | Throws `RangeError` | documented contract |
| Cuckoo insert full | Bounded 500 kicks then `false` (caller rebuilds) | zero false negatives by construction |
| Corrupt Cuckoo wire | Throws `Not a Papertrail cuckoo filter.` | `assert.throws(...)` |
| Glicko with no results | Rating unchanged, RD widens only | `assert.equal(idle.rating, 1620)` |
| Singular M-CIRT information | Cholesky jitter `1e-10`; returns zeros | `solveSpd` never throws |
| DINA with huge skill count | Coordinate ascent above the exact cap | `exact: false` |
| OMP oversized sparsity | Clamped to objective count | `assert.ok(result.support.length <= objectives)` |
| Kalman zero elapsed time | Prediction is a no-op | `assert.deepEqual(kalmanPredict(state, 0), state)` |
| Short growth payload | `decodeGrowthState` → null | `assert.equal(decodeGrowthState('k1.AA'), null)` |
| FSRS zero stability | Floor at `0.1` day | `assert.ok(fsrsRetrievability(30, 0) > 0)` |

Exact assertions from the suites:

```ts
// pcg64.test.ts
assert.equal(parseSeed('0x2a'), 42n);
assert.equal(seedToHex(0x2an), '0000000000000000000000000000002a');
// adaptiveEngine.test.ts
assert.equal(fsrsRetrievability(0, 10), 1);
assert.ok(Math.abs(fsrsRetrievability(10, 10) - Math.pow(1 + FSRS_FACTOR, -0.5)) < 1e-12);
assert.equal(klInformation(item, 0.5, 0.5), 0);
assert.ok(win.rating > 1500 && loss.rating < 1500);
assert.ok(win.rd < player.rd && loss.rd < player.rd);
// mirtDiagnosis.test.ts names
test('M-CIRT recovers a k-dimensional ability vector')
test('DINA Q-matrix bitmasks are single AND operations')
test('DINA posterior pinpoints the exact missing sub-skill')
```

Run:

```bash
npx tsx --test "src/lib/math/*.test.ts"
```
