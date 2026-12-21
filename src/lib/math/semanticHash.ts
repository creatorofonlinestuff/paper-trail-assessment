/**
 * Semantic fingerprints for duplicate detection.
 *
 * Product Quantization splits a D-dimensional embedding into M subvectors
 * and stores each as one byte (a centroid id from a 256-entry codebook). A
 * 768-dim float32 embedding is 3072 bytes; the PQ code is 96 bytes - a 96.9%
 * reduction - while approximate distances stay usable.
 *
 * SimHash projects the same embedding onto 64 random hyperplanes and keeps
 * the sign bits. Two documents that are near-duplicates differ in only a few
 * bits, so similarity is one XOR plus a popcount:
 *   h_r(x) = sign(r . x)
 */

import { Pcg64, createPcg64 } from './pcg64.ts';

/* ----------------------------- product quantization ----------------------------- */

export interface PqOptions {
  subspaces?: number;
  centroids?: number;
  iterations?: number;
  seed?: string | number | bigint;
}

export interface PqCodebook {
  dimensions: number;
  subspaces: number;
  subDimensions: number;
  centroids: number;
  /** codebooks[subspace][centroidId] = centroid vector */
  codebooks: number[][][];
}

function squaredDistance(left: readonly number[], right: readonly number[]): number {
  let sum = 0;
  for (let index = 0; index < left.length; index += 1) {
    const diff = Number(left[index] || 0) - Number(right[index] || 0);
    sum += diff * diff;
  }
  return sum;
}

export class ProductQuantizer {
  private readonly options: Required<Omit<PqOptions, 'seed'>> & { seed: Pcg64 };
  private codebook: PqCodebook | null = null;

  constructor(options: PqOptions = {}) {
    this.options = {
      subspaces: Math.max(1, Math.trunc(Number(options.subspaces) || 8)),
      centroids: Math.max(2, Math.min(256, Math.trunc(Number(options.centroids) || 256))),
      iterations: Math.max(1, Math.min(50, Math.trunc(Number(options.iterations) || 8))),
      seed: createPcg64(options.seed ?? 'pq'),
    };
  }

  get trained(): boolean {
    return this.codebook !== null;
  }

  get codebookRef(): PqCodebook | null {
    return this.codebook;
  }

  /** Deterministic k-means per subspace; the seed decides the initial picks. */
  train(vectors: readonly (readonly number[])[]): this {
    if (!vectors.length) throw new Error('Product Quantization needs training vectors.');
    const dimensions = vectors[0].length;
    if (!dimensions) throw new Error('Training vectors cannot be empty.');
    if (vectors.some((vector) => vector.length !== dimensions)) throw new Error('All training vectors must share one dimension.');
    const subspaces = Math.min(this.options.subspaces, dimensions);
    const subDimensions = Math.ceil(dimensions / subspaces);
    const centroids = Math.min(this.options.centroids, vectors.length);
    const generator = this.options.seed.clone();
    const codebooks: number[][][] = [];

    for (let subspace = 0; subspace < subspaces; subspace += 1) {
      const start = subspace * subDimensions;
      const end = Math.min(dimensions, start + subDimensions);
      const points = vectors.map((vector) => vector.slice(start, end).map(Number));
      const width = end - start;
      const seeds = new Set<number>();
      while (seeds.size < centroids) seeds.add(generator.nextInt(points.length));
      let centers = [...seeds].map((index) => [...points[index]]);
      for (let iteration = 0; iteration < this.options.iterations; iteration += 1) {
        const sums = centers.map(() => new Array(width).fill(0));
        const counts = centers.map(() => 0);
        for (const point of points) {
          let best = 0;
          let bestDistance = Infinity;
          for (let index = 0; index < centers.length; index += 1) {
            const distance = squaredDistance(point, centers[index]);
            if (distance < bestDistance) {
              bestDistance = distance;
              best = index;
            }
          }
          counts[best] += 1;
          for (let dim = 0; dim < width; dim += 1) sums[best][dim] += point[dim];
        }
        centers = centers.map((center, index) =>
          counts[index] ? sums[index].map((sum) => sum / counts[index]) : center,
        );
      }
      codebooks.push(centers);
    }

    this.codebook = { dimensions, subspaces, subDimensions, centroids, codebooks };
    return this;
  }

  encode(vector: readonly number[]): Uint8Array {
    if (!this.codebook) throw new Error('Train the quantizer before encoding.');
    if (vector.length !== this.codebook.dimensions) {
      throw new Error(`Expected ${this.codebook.dimensions} dimensions, got ${vector.length}.`);
    }
    const code = new Uint8Array(this.codebook.subspaces);
    for (let subspace = 0; subspace < this.codebook.subspaces; subspace += 1) {
      const start = subspace * this.codebook.subDimensions;
      const point = vector.slice(start, Math.min(vector.length, start + this.codebook.subDimensions));
      let best = 0;
      let bestDistance = Infinity;
      this.codebook.codebooks[subspace].forEach((centroid, index) => {
        const distance = squaredDistance(point, centroid);
        if (distance < bestDistance) {
          bestDistance = distance;
          best = index;
        }
      });
      code[subspace] = best;
    }
    return code;
  }

  decode(code: ArrayLike<number>): number[] {
    if (!this.codebook) throw new Error('Train the quantizer before decoding.');
    if (code.length !== this.codebook.subspaces) throw new Error('PQ code has the wrong number of subspaces.');
    const vector: number[] = [];
    for (let subspace = 0; subspace < this.codebook.subspaces; subspace += 1) {
      const centroid = this.codebook.codebooks[subspace][Number(code[subspace])];
      if (!centroid) throw new Error(`Unknown centroid ${code[subspace]} in subspace ${subspace}.`);
      vector.push(...centroid);
    }
    return vector.slice(0, this.codebook.dimensions);
  }

  /** 1 - code bytes / float32 bytes, e.g. 96/3072 = 0.96875 for 768 dims. */
  compressionRatio(): number {
    if (!this.codebook) return 0;
    const codeBytes = this.codebook.subspaces;
    const floatBytes = this.codebook.dimensions * 4;
    return Number((1 - codeBytes / floatBytes).toFixed(4));
  }

  serialize(): string {
    if (!this.codebook) throw new Error('Nothing to serialize before training.');
    return JSON.stringify({ v: 1, ...this.codebook, codebooks: this.codebook.codebooks.map((rows) => rows.map((row) => row.map((value) => Number(value.toFixed(5))))) });
  }

  static deserialize(text: string): ProductQuantizer {
    const parsed = JSON.parse(String(text || '{}'));
    if (parsed?.v !== 1 || !Array.isArray(parsed.codebooks)) throw new Error('Not a Papertrail PQ payload.');
    const quantizer = new ProductQuantizer({ subspaces: parsed.subspaces, centroids: parsed.centroids, iterations: 1 });
    quantizer.codebook = {
      dimensions: Number(parsed.dimensions),
      subspaces: Number(parsed.subspaces),
      subDimensions: Number(parsed.subDimensions),
      centroids: Number(parsed.centroids),
      codebooks: parsed.codebooks,
    };
    return quantizer;
  }
}

/* ---------------------------------- SimHash ---------------------------------- */

const hyperplaneCache = new Map<string, Float64Array[]>();

/** Standard-normal hyperplanes via Box-Muller over a PCG64 stream. */
export function hyperplaneMatrix(bits: number, dimensions: number, seed: string | number | bigint = 'simhash'): Float64Array[] {
  const width = Math.max(1, Math.min(64, Math.trunc(bits)));
  const key = `${width}:${dimensions}:${String(seed)}`;
  const cached = hyperplaneCache.get(key);
  if (cached) return cached;
  const generator = createPcg64(seed);
  const matrix = Array.from({ length: width }, () => {
    const plane = new Float64Array(dimensions);
    for (let index = 0; index < dimensions; index += 2) {
      const u1 = Math.max(Number.MIN_VALUE, generator.next());
      const u2 = generator.next();
      const radius = Math.sqrt(-2 * Math.log(u1));
      plane[index] = radius * Math.cos(2 * Math.PI * u2);
      if (index + 1 < dimensions) plane[index + 1] = radius * Math.sin(2 * Math.PI * u2);
    }
    return plane;
  });
  hyperplaneCache.set(key, matrix);
  return matrix;
}

/** h_r(x) = sign(r . x), packed into a 64-bit BigInt (bit 0 = first plane). */
export function simHash64(vector: readonly number[], seed: string | number | bigint = 'simhash'): bigint {
  const planes = hyperplaneMatrix(64, vector.length, seed);
  let fingerprint = 0n;
  planes.forEach((plane, bit) => {
    let dot = 0;
    for (let index = 0; index < vector.length; index += 1) dot += plane[index] * Number(vector[index] || 0);
    if (dot >= 0) fingerprint |= 1n << BigInt(bit);
  });
  return fingerprint;
}

export function simHashHex(vector: readonly number[], seed: string | number | bigint = 'simhash'): string {
  return simHash64(vector, seed).toString(16).padStart(16, '0');
}

/** XOR + popcount over the two 32-bit halves. */
export function hammingDistance64(left: bigint, right: bigint): number {
  let xor = (left ^ right) & ((1n << 64n) - 1n);
  let distance = 0;
  while (xor) {
    const low = Number(xor & 0xffffffffn) >>> 0;
    xor >>= 32n;
    let value = low;
    value -= (value >>> 1) & 0x55555555;
    value = (value & 0x33333333) + ((value >>> 2) & 0x33333333);
    value = (value + (value >>> 4)) & 0x0f0f0f0f;
    distance += (Math.imul(value, 0x01010101) >>> 24) & 0xff;
  }
  return distance;
}

export function simHashSimilarity(left: bigint, right: bigint): number {
  return Number((1 - hammingDistance64(left, right) / 64).toFixed(4));
}

export interface DuplicateMatch<T> {
  item: T;
  similarity: number;
  distance: number;
}

/** Flags near-duplicates (default: at least 90% bit agreement). */
export function findNearDuplicates<T>(
  items: readonly T[],
  vectorOf: (item: T) => readonly number[],
  options: { seed?: string | number | bigint; threshold?: number } = {},
): Array<DuplicateMatch<{ left: T; right: T }>> {
  const threshold = Math.max(0.5, Math.min(1, Number(options.threshold ?? 0.9)));
  const hashed = items.map((item) => ({ item, hash: simHash64(vectorOf(item), options.seed ?? 'simhash') }));
  const matches: Array<DuplicateMatch<{ left: T; right: T }>> = [];
  for (let left = 0; left < hashed.length; left += 1) {
    for (let right = left + 1; right < hashed.length; right += 1) {
      const distance = hammingDistance64(hashed[left].hash, hashed[right].hash);
      const similarity = 1 - distance / 64;
      if (similarity >= threshold) matches.push({ item: { left: hashed[left].item, right: hashed[right].item }, similarity: Number(similarity.toFixed(4)), distance });
    }
  }
  return matches.sort((a, b) => b.similarity - a.similarity || a.distance - b.distance);
}
