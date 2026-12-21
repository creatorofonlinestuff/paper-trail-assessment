/**
 * PCG64 (PCG-XSL-RR-128/64) - a small, fast, statistically strong PRNG.
 *
 * The 128-bit LCG state is advanced with BigInt arithmetic, then the output is
 * the xor of the two 64-bit halves rotated right by the top six state bits.
 * Independent streams are selected through the (odd) increment, which makes
 * every stream a distinct full-period sequence.
 *
 * This is the single source of randomness for deterministic variants: a paper
 * or attempt only needs to carry one seed, and every client reconstructs the
 * exact same question parameters, distractor order and diagram geometry.
 */

export const PCG64_MULTIPLIER = 0x2360ed051fc65da44385df649fccf645n;
export const PCG64_MASK_64 = (1n << 64n) - 1n;
export const PCG64_MASK_128 = (1n << 128n) - 1n;
export const PCG64_DEFAULT_INCREMENT = 0x5851f42d4c957f2d14057b7ef767814fn;

const TWO_POW_53 = 9007199254740992;

function rotr64(value: bigint, rotation: bigint): bigint {
  const shift = rotation & 63n;
  if (shift === 0n) return value & PCG64_MASK_64;
  const masked = value & PCG64_MASK_64;
  return ((masked >> shift) | (masked << (64n - shift))) & PCG64_MASK_64;
}

/** XSL-RR output permutation: xor the halves, rotate by the top 6 bits. */
export function pcg64Output(state: bigint): bigint {
  const bounded = state & PCG64_MASK_128;
  const rotation = bounded >> 122n;
  const xored = (bounded >> 64n) ^ (bounded & PCG64_MASK_64);
  return rotr64(xored, rotation);
}

/** FNV-1a over UTF-16 code units, returned as an unsigned 64-bit BigInt. */
export function fnv1a64(text: string, offsetBasis = 0xcbf29ce484222325n): bigint {
  let hash = offsetBasis & PCG64_MASK_64;
  const value = String(text ?? '');
  for (let index = 0; index < value.length; index += 1) {
    hash ^= BigInt(value.charCodeAt(index));
    hash = (hash * 0x100000001b3n) & PCG64_MASK_64;
  }
  return hash;
}

/** Stable 128-bit seed derived from arbitrary text. */
export function seedFromString(text: string): bigint {
  const high = fnv1a64(`papertrail:${text}`);
  const low = fnv1a64(String(text), 0x84222325cbf29ce4n);
  return ((high << 64n) | low) & PCG64_MASK_128;
}

/** Accepts bigint, number, hex/decimal string, or arbitrary text. */
export function parseSeed(seed: bigint | number | string | null | undefined): bigint {
  if (typeof seed === 'bigint') return seed & PCG64_MASK_128;
  if (typeof seed === 'number' && Number.isFinite(seed)) {
    return BigInt(Math.trunc(seed)) & PCG64_MASK_128;
  }
  const text = String(seed ?? '').trim();
  if (!text) return 0n;
  if (/^0x[0-9a-f]+$/i.test(text)) return BigInt(text) & PCG64_MASK_128;
  if (/^\d+$/.test(text)) return BigInt(text) & PCG64_MASK_128;
  return seedFromString(text);
}

export function seedToHex(seed: bigint): string {
  return (seed & PCG64_MASK_128).toString(16).padStart(32, '0');
}

export interface Pcg64Snapshot {
  state: string;
  inc: string;
}

export class Pcg64 {
  private state = 0n;
  private inc = PCG64_DEFAULT_INCREMENT;

  constructor(seed: bigint | number | string = 0n, sequence: bigint | number = 0n) {
    this.seed(seed, sequence);
  }

  /** pcg_setseq_128_srandom_r: zero state, odd increment, two warm-up steps. */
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

  /** Uniform double in [0, 1) built from the top 53 bits. */
  next(): number {
    return Number(this.nextUint64() >> 11n) / TWO_POW_53;
  }

  /**
   * Unbiased bounded integer using Lemire's multiply-high rejection method.
   * O(1) expected, never loops for more than a handful of draws.
   */
  nextInt(bound: number | bigint): number {
    const range = typeof bound === 'bigint' ? bound : BigInt(Math.trunc(Number(bound)));
    if (range <= 0n) throw new RangeError('nextInt bound must be positive.');
    if (range > PCG64_MASK_64) throw new RangeError('nextInt bound must fit in 64 bits.');
    for (;;) {
      const product = this.nextUint64() * range;
      const low = product & PCG64_MASK_64;
      if (low < range) {
        const threshold = ((1n << 64n) - range) % range;
        if (low < threshold) continue;
      }
      return Number(product >> 64n);
    }
  }

  nextBetween(min: number, max: number): number {
    const lo = Math.ceil(Math.min(min, max));
    const hi = Math.floor(Math.max(min, max));
    if (hi <= lo) return lo;
    return lo + this.nextInt(hi - lo + 1);
  }

  pick<T>(items: readonly T[]): T | undefined {
    if (!items.length) return undefined;
    return items[this.nextInt(items.length)];
  }

  /** Fisher-Yates, non-mutating, unbiased at every swap. */
  shuffle<T>(items: readonly T[]): T[] {
    const out = [...items];
    for (let index = out.length - 1; index > 0; index -= 1) {
      const swap = this.nextInt(index + 1);
      [out[index], out[swap]] = [out[swap], out[index]];
    }
    return out;
  }

  /** Derive an independent child stream without sharing mutable state. */
  fork(label: string | number = ''): Pcg64 {
    const material = this.nextUint64() ^ fnv1a64(`fork:${label}`);
    const sequence = (this.inc >> 1n) ^ fnv1a64(`seq:${label}`);
    return new Pcg64(material, sequence);
  }

  clone(): Pcg64 {
    const copy = new Pcg64(0n, 0n);
    copy.state = this.state;
    copy.inc = this.inc;
    return copy;
  }

  snapshot(): Pcg64Snapshot {
    return { state: seedToHex(this.state), inc: seedToHex(this.inc) };
  }

  static fromSnapshot(snapshot: Pcg64Snapshot): Pcg64 {
    const copy = new Pcg64(0n, 0n);
    copy.state = parseSeed(`0x${snapshot.state}`) & PCG64_MASK_128;
    copy.inc = parseSeed(`0x${snapshot.inc}`) & PCG64_MASK_128;
    return copy;
  }

  /** Current stream id (increment without the low odd bit). */
  get streamId(): bigint {
    return this.inc >> 1n;
  }
}

/** Convenience factory used by variant, distractor and diagram generators. */
export function createPcg64(seed: bigint | number | string, sequence: bigint | number = 0n): Pcg64 {
  return new Pcg64(seed, sequence);
}

/** Deterministic permutation of an array for a given seed and stream label. */
export function seededPermutation<T>(items: readonly T[], seed: bigint | number | string, label = 'permute'): T[] {
  const generator = new Pcg64(seed, parseSeed(label));
  return generator.shuffle(items);
}
