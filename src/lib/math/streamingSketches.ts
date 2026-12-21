/**
 * Streaming sketches for cohort analytics in O(1) memory.
 *
 * - t-Digest: centroid clustering whose scale function
 *     k(q) = delta/(2*pi) * asin(2q - 1)
 *   keeps the tails dense, so p95/p99 stay accurate while the payload stays
 *   around a kilobyte instead of shipping raw score arrays.
 * - Count-Min Sketch: (width x depth) counters with double hashing; estimates
 *   can only over-count, bounded by epsilon * N with probability 1 - delta.
 * - HyperLogLog: 6-bit registers with harmonic-mean cardinality, for unique
 *   active test-takers in well under 1.5 KB.
 */

/* --------------------------------- t-Digest --------------------------------- */

interface Centroid {
  mean: number;
  weight: number;
}

export interface TDigestOptions {
  compression?: number;
  bufferSize?: number;
}

export class TDigest {
  private readonly compression: number;
  private readonly bufferSize: number;
  private centroids: Centroid[] = [];
  private buffer: Centroid[] = [];
  private total = 0;

  constructor(options: TDigestOptions = {}) {
    this.compression = Math.max(10, Math.min(500, Math.trunc(Number(options.compression) || 100)));
    this.bufferSize = Math.max(8, Math.trunc(Number(options.bufferSize) || 128));
  }

  get count(): number {
    return this.total;
  }

  get centroidCount(): number {
    return this.centroids.length;
  }

  private scale(q: number): number {
    const clamped = Math.max(0, Math.min(1, q));
    return (this.compression / (2 * Math.PI)) * Math.asin(2 * clamped - 1);
  }

  add(value: number, weight = 1): this {
    const numeric = Number(value);
    const mass = Number(weight);
    if (!Number.isFinite(numeric) || !(mass > 0)) return this;
    this.buffer.push({ mean: numeric, weight: mass });
    this.total += mass;
    if (this.buffer.length >= this.bufferSize) this.flush();
    return this;
  }

  private compress(merged: Centroid[]): Centroid[] {
    if (!merged.length) return [];
    const total = merged.reduce((sum, centroid) => sum + centroid.weight, 0);
    const out: Centroid[] = [];
    let current: Centroid = { ...merged[0] };
    let cumulative = 0;
    for (let index = 1; index < merged.length; index += 1) {
      const next = merged[index];
      const proposed = current.weight + next.weight;
      const q0 = cumulative / total;
      const q1 = (cumulative + proposed) / total;
      if (this.scale(q1) - this.scale(q0) <= 1) {
        const mean = (current.mean * current.weight + next.mean * next.weight) / proposed;
        current = { mean, weight: proposed };
      } else {
        out.push(current);
        cumulative += current.weight;
        current = { ...next };
      }
    }
    out.push(current);
    return out;
  }

  flush(): void {
    if (!this.buffer.length) return;
    const incoming = [...this.buffer].sort((left, right) => left.mean - right.mean);
    this.buffer = [];
    const merged: Centroid[] = [];
    let left = 0;
    let right = 0;
    while (left < this.centroids.length || right < incoming.length) {
      const a = this.centroids[left];
      const b = incoming[right];
      if (b === undefined || (a !== undefined && a.mean <= b.mean)) {
        merged.push({ ...a });
        left += 1;
      } else {
        merged.push({ ...b });
        right += 1;
      }
    }
    this.centroids = this.compress(merged);
  }

  merge(other: TDigest): this {
    other.flush();
    this.flush();
    this.total += other.total;
    const merged = [...this.centroids, ...other.centroids].sort((left, right) => left.mean - right.mean);
    this.centroids = this.compress(merged);
    return this;
  }

  private interpolationPoints(): Array<[number, number]> {
    if (!this.centroids.length) return [];
    const points: Array<[number, number]> = [[0, this.centroids[0].mean]];
    let cumulative = 0;
    for (const centroid of this.centroids) {
      cumulative += centroid.weight;
      points.push([cumulative - centroid.weight / 2, centroid.mean]);
    }
    points.push([cumulative, this.centroids[this.centroids.length - 1].mean]);
    return points;
  }

  quantile(q: number): number {
    this.flush();
    if (!this.centroids.length) return NaN;
    const target = Math.max(0, Math.min(1, Number(q) || 0));
    const points = this.interpolationPoints();
    if (target <= 0) return points[0][1];
    if (target >= 1) return points[points.length - 1][1];
    const position = target * this.total;
    for (let index = 1; index < points.length; index += 1) {
      const [x1, y1] = points[index];
      const [x0, y0] = points[index - 1];
      if (position <= x1) {
        const span = x1 - x0;
        return span > 0 ? y0 + ((position - x0) / span) * (y1 - y0) : y1;
      }
    }
    return points[points.length - 1][1];
  }

  percentile(p: number): number {
    return this.quantile((Number(p) || 0) / 100);
  }

  cdf(x: number): number {
    this.flush();
    if (!this.centroids.length) return NaN;
    const value = Number(x);
    const points = this.interpolationPoints();
    if (value <= points[0][1]) return 0;
    if (value >= points[points.length - 1][1]) return 1;
    for (let index = 1; index < points.length; index += 1) {
      const [x1, y1] = points[index];
      const [x0, y0] = points[index - 1];
      if (value <= y1) {
        const span = y1 - y0;
        const fraction = span > 0 ? (value - y0) / span : 0;
        return Math.max(0, Math.min(1, (x0 + fraction * (x1 - x0)) / this.total));
      }
    }
    return 1;
  }

  serialize(): string {
    this.flush();
    const body = this.centroids.map((centroid) => `${centroid.mean.toFixed(4)}:${centroid.weight}`).join(',');
    return `td1|${this.compression}|${this.total}|${body}`;
  }

  static deserialize(text: string): TDigest {
    const parts = String(text || '').split('|');
    if (parts.length !== 4 || parts[0] !== 'td1') throw new Error('Not a Papertrail t-digest payload.');
    const digest = new TDigest({ compression: Number(parts[1]) || 100 });
    digest.total = Number(parts[2]) || 0;
    digest.centroids = parts[3]
      ? parts[3].split(',').map((pair) => {
          const [mean, weight] = pair.split(':');
          return { mean: Number(mean), weight: Number(weight) };
        })
      : [];
    if (digest.centroids.some((centroid) => !Number.isFinite(centroid.mean) || !(centroid.weight > 0))) {
      throw new Error('Corrupt t-digest centroid.');
    }
    return digest;
  }
}

/* --------------------------------- hashing --------------------------------- */

function hash32(text: string, seed = 0): number {
  let hash = (0x811c9dc5 ^ seed) >>> 0;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  hash ^= hash >>> 16;
  hash = Math.imul(hash, 0x85ebca6b) >>> 0;
  hash ^= hash >>> 13;
  hash = Math.imul(hash, 0xc2b2ae35) >>> 0;
  return (hash ^ (hash >>> 16)) >>> 0;
}

function hash64(text: string): bigint {
  let hash = 0xcbf29ce484222325n;
  const mask = (1n << 64n) - 1n;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= BigInt(text.charCodeAt(index));
    hash = (hash * 0x100000001b3n) & mask;
  }
  hash ^= hash >> 33n;
  hash = (hash * 0xff51afd7ed558ccdn) & mask;
  hash ^= hash >> 33n;
  return hash;
}

/* ------------------------------ Count-Min Sketch ------------------------------ */

export interface CountMinOptions {
  width?: number;
  depth?: number;
  epsilon?: number;
  delta?: number;
  seed?: number;
}

export class CountMinSketch {
  readonly width: number;
  readonly depth: number;
  private readonly seed: number;
  private readonly counts: Uint32Array;
  private total = 0;

  constructor(options: CountMinOptions = {}) {
    const epsilon = Math.max(1e-4, Number(options.epsilon) || 0.01);
    const delta = Math.max(1e-6, Math.min(0.9, Number(options.delta) || 0.01));
    this.width = Math.max(8, Math.min(1 << 20, Math.trunc(Number(options.width) || Math.ceil(Math.E / epsilon))));
    this.depth = Math.max(2, Math.min(16, Math.trunc(Number(options.depth) || Math.ceil(Math.log(1 / delta)))));
    this.seed = Math.trunc(Number(options.seed) || 0);
    this.counts = new Uint32Array(this.width * this.depth);
  }

  private indices(item: string): number[] {
    const first = hash32(item, this.seed);
    const second = hash32(item, this.seed ^ 0x9e3779b9) | 1;
    return Array.from({ length: this.depth }, (_, row) => row * this.width + ((first + row * second) >>> 0) % this.width);
  }

  add(item: string, count = 1): this {
    const increment = Math.max(0, Math.trunc(Number(count) || 0));
    for (const index of this.indices(String(item))) {
      this.counts[index] = Math.min(0xffffffff, this.counts[index] + increment);
    }
    this.total += increment;
    return this;
  }

  estimate(item: string): number {
    return this.indices(String(item)).reduce((min, index) => Math.min(min, this.counts[index]), Infinity);
  }

  /** Conservative update: only raise counters that the new count exceeds. */
  addConservative(item: string, count = 1): this {
    const indices = this.indices(String(item));
    const floor = Math.min(...indices.map((index) => this.counts[index])) + Math.max(1, Math.trunc(Number(count) || 1));
    for (const index of indices) this.counts[index] = Math.max(this.counts[index], floor);
    this.total += Math.max(1, Math.trunc(Number(count) || 1));
    return this;
  }

  merge(other: CountMinSketch): this {
    if (other.width !== this.width || other.depth !== this.depth) throw new Error('Count-Min sketches must have the same shape to merge.');
    for (let index = 0; index < this.counts.length; index += 1) this.counts[index] += other.counts[index];
    this.total += other.total;
    return this;
  }

  get observed(): number {
    return this.total;
  }

  serialize(): string {
    const bytes = new Uint8Array(this.counts.buffer.slice(0));
    let binary = '';
    for (const byte of bytes) binary += String.fromCharCode(byte);
    return `cm1|${this.width}|${this.depth}|${this.seed}|${this.total}|${btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')}`;
  }

  static deserialize(text: string): CountMinSketch {
    const parts = String(text || '').split('|');
    if (parts.length !== 6 || parts[0] !== 'cm1') throw new Error('Not a Papertrail Count-Min payload.');
    const sketch = new CountMinSketch({ width: Number(parts[1]), depth: Number(parts[2]), seed: Number(parts[3]) });
    const padded = parts[5].replace(/-/g, '+').replace(/_/g, '/');
    const binary = atob(padded + '='.repeat((4 - (padded.length % 4)) % 4));
    if (binary.length !== sketch.counts.length * 4) throw new Error('Corrupt Count-Min payload length.');
    new Uint8Array(sketch.counts.buffer).set(Uint8Array.from(binary, (char) => char.charCodeAt(0)));
    sketch.total = Number(parts[4]) || 0;
    return sketch;
  }
}

/* -------------------------------- HyperLogLog -------------------------------- */

const HLL_BITS = 6;
const HLL_REGISTER_MASK = (1 << HLL_BITS) - 1;

export class HyperLogLog {
  readonly precision: number;
  private readonly registers: Uint8Array;

  constructor(precision = 10) {
    this.precision = Math.max(4, Math.min(14, Math.trunc(Number(precision) || 10)));
    this.registers = new Uint8Array(1 << this.precision);
  }

  get size(): number {
    return this.registers.length;
  }

  add(value: string): this {
    const hash = hash64(String(value));
    const index = Number(hash & BigInt(this.registers.length - 1));
    const remaining = hash >> BigInt(this.precision);
    const leadingZeros =
      remaining === 0n ? 64 - this.precision : 64 - this.precision - this.bitLength(remaining);
    const rank = leadingZeros + 1;
    if (rank > this.registers[index]) this.registers[index] = rank;
    return this;
  }

  /** Position of the highest set bit, i.e. floor(log2(value)) for value > 0. */
  private bitLength(value: bigint): number {
    let length = 0;
    let remaining = value;
    while (remaining > 0n) {
      remaining >>= 1n;
      length += 1;
    }
    return length;
  }

  merge(other: HyperLogLog): this {
    if (other.precision !== this.precision) throw new Error('HyperLogLog sketches need the same precision to merge.');
    for (let index = 0; index < this.registers.length; index += 1) {
      this.registers[index] = Math.max(this.registers[index], other.registers[index]);
    }
    return this;
  }

  estimate(): number {
    const m = this.registers.length;
    const alpha = m === 16 ? 0.673 : m === 32 ? 0.697 : m === 64 ? 0.709 : 0.7213 / (1 + 1.079 / m);
    let harmonic = 0;
    let zeros = 0;
    for (let index = 0; index < m; index += 1) {
      harmonic += 1 / 2 ** this.registers[index];
      if (this.registers[index] === 0) zeros += 1;
    }
    let estimate = (alpha * m * m) / harmonic;
    if (estimate <= 2.5 * m && zeros > 0) estimate = m * Math.log(m / zeros);
    return Math.round(estimate * 100) / 100;
  }

  serialize(): string {
    const packed = new Uint8Array(Math.ceil((this.registers.length * HLL_BITS) / 8));
    let bit = 0;
    for (const register of this.registers) {
      for (let offset = HLL_BITS - 1; offset >= 0; offset -= 1) {
        if ((register >> offset) & 1) packed[bit >> 3] |= 1 << (7 - (bit & 7));
        bit += 1;
      }
    }
    let binary = '';
    for (const byte of packed) binary += String.fromCharCode(byte);
    return `hll1|${this.precision}|${btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')}`;
  }

  byteLength(): number {
    return this.serialize().length;
  }

  static deserialize(text: string): HyperLogLog {
    const parts = String(text || '').split('|');
    if (parts.length !== 3 || parts[0] !== 'hll1') throw new Error('Not a Papertrail HyperLogLog payload.');
    const sketch = new HyperLogLog(Number(parts[1]));
    const padded = parts[2].replace(/-/g, '+').replace(/_/g, '/');
    const binary = atob(padded + '='.repeat((4 - (padded.length % 4)) % 4));
    const packed = Uint8Array.from(binary, (char) => char.charCodeAt(0));
    let bit = 0;
    for (let index = 0; index < sketch.registers.length; index += 1) {
      let register = 0;
      for (let offset = 0; offset < HLL_BITS; offset += 1) {
        register = (register << 1) | ((packed[bit >> 3] >> (7 - (bit & 7))) & 1);
        bit += 1;
      }
      sketch.registers[index] = register & HLL_REGISTER_MASK;
    }
    return sketch;
  }
}
