/**
 * Polymorphic transform chain.
 *
 * A seeded, bounded random walk selects transform nodes and split factors.
 * Data is repeatedly split into chunks, permuted, routed through a node, and
 * merged back at the end. Every node has an exact inverse, and the whole walk
 * is replayed in reverse to decrypt. Iterative - never recursive - so a
 * hostile seed cannot cause a stack overflow or a hang.
 */

import {
  AES_SBOX,
  AES_SBOX_INV,
  MDS_MATRIX,
  MDS_MATRIX_INV,
  gfInv,
  gfMatrixApply,
  gfMul,
} from './galoisField.ts';
import {
  applyAffineBytes,
  applyModPowBytes,
  bytesToBigIntLE,
} from './numberTheory.ts';

export interface TransformNode {
  id: string;
  forward(data: Uint8Array, state: Uint8Array): Uint8Array;
  inverse(data: Uint8Array, state: Uint8Array): Uint8Array;
}

const rotateLeft = (value: number, shift: number): number => {
  const s = ((shift % 8) + 8) % 8;
  return ((value << s) | (value >>> (8 - s))) & 0xff;
};

const rotateRight = (value: number, shift: number): number => rotateLeft(value, 8 - (shift % 8));

const gfMixNode: TransformNode = {
  id: 'gf-mix',
  forward(data, state) {
    const k = state[0] || 1;
    const r = state[1];
    const out = new Uint8Array(data.length);
    for (let i = 0; i < data.length; i += 1) out[i] = gfMul(data[i], k) ^ r;
    return out;
  },
  inverse(data, state) {
    const k = state[0] || 1;
    const r = state[1];
    const kInv = gfInv(k);
    const out = new Uint8Array(data.length);
    for (let i = 0; i < data.length; i += 1) out[i] = gfMul(data[i] ^ r, kInv);
    return out;
  },
};

const sBoxNode: TransformNode = {
  id: 'sbox',
  forward(data, state) {
    const k = state[2];
    const out = new Uint8Array(data.length);
    for (let i = 0; i < data.length; i += 1) out[i] = AES_SBOX[data[i]] ^ k;
    return out;
  },
  inverse(data, state) {
    const k = state[2];
    const out = new Uint8Array(data.length);
    for (let i = 0; i < data.length; i += 1) out[i] = AES_SBOX_INV[data[i] ^ k];
    return out;
  },
};

const mdsNode: TransformNode = {
  id: 'mds',
  forward(data) {
    const out = new Uint8Array(data);
    for (let offset = 0; offset + 4 <= out.length; offset += 4) {
      out.set(gfMatrixApply(MDS_MATRIX, out.subarray(offset, offset + 4)), offset);
    }
    return out;
  },
  inverse(data) {
    const out = new Uint8Array(data);
    for (let offset = 0; offset + 4 <= out.length; offset += 4) {
      out.set(gfMatrixApply(MDS_MATRIX_INV, out.subarray(offset, offset + 4)), offset);
    }
    return out;
  },
};

const rotateXorNode: TransformNode = {
  id: 'rotate-xor',
  forward(data, state) {
    const shift = (state[3] % 7) + 1;
    const k = state[4];
    const out = new Uint8Array(data.length);
    for (let i = 0; i < data.length; i += 1) out[i] = rotateLeft(data[i], shift) ^ k;
    return out;
  },
  inverse(data, state) {
    const shift = (state[3] % 7) + 1;
    const k = state[4];
    const out = new Uint8Array(data.length);
    for (let i = 0; i < data.length; i += 1) out[i] = rotateRight(data[i] ^ k, shift);
    return out;
  },
};

const primeAffineNode: TransformNode = {
  id: 'prime-affine',
  forward(data, state) {
    const a = (bytesToBigIntLE(state.subarray(8, 14)) << 1n) | 1n;
    const b = bytesToBigIntLE(state.subarray(14, 21));
    return applyAffineBytes(data, a, b);
  },
  inverse(data, state) {
    const a = (bytesToBigIntLE(state.subarray(8, 14)) << 1n) | 1n;
    const b = bytesToBigIntLE(state.subarray(14, 21));
    return applyAffineBytes(data, a, b, true);
  },
};

const MAX_MODPOW_CHUNK_BYTES = 512;

const primeModPowNode: TransformNode = {
  id: 'prime-modpow',
  forward(data, state) {
    if (data.length > MAX_MODPOW_CHUNK_BYTES) return data;
    return applyModPowBytes(data, 3n + BigInt(state[6] % 251));
  },
  inverse(data, state) {
    if (data.length > MAX_MODPOW_CHUNK_BYTES) return data;
    return applyModPowBytes(data, 3n + BigInt(state[6] % 251), true);
  },
};

export const TRANSFORM_NODES: TransformNode[] = [
  gfMixNode,
  sBoxNode,
  mdsNode,
  rotateXorNode,
  primeAffineNode,
  primeModPowNode,
];

export const MIN_CHAIN_STEPS = 3;
export const MAX_CHAIN_STEPS = 24;
export const MAX_CHUNKS = 64;
const STATE_BYTES = 24;

export interface ChainStep {
  nodeIndex: number;
  splitCount: number;
  permutation: number[];
  state: Uint8Array;
}

export interface ChainPlan {
  steps: ChainStep[];
}

function toBytes(value: Uint8Array): Uint8Array<ArrayBuffer> {
  const copy = new Uint8Array(value.byteLength);
  copy.set(value);
  return copy as Uint8Array<ArrayBuffer>;
}

function hmacKey(key: Uint8Array): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', toBytes(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
}

async function hmacBlocks(key: Uint8Array, seed: Uint8Array, count: number): Promise<Uint8Array[]> {
  const cryptoKey = await hmacKey(key);
  const blocks: Uint8Array[] = [];
  const suffix = new TextEncoder();
  for (let i = 0; i < count; i += 1) {
    const message = new Uint8Array(seed.length + 8);
    message.set(seed, 0);
    message.set(suffix.encode(`:${i}`), seed.length);
    const signature = await crypto.subtle.sign('HMAC', cryptoKey, toBytes(message));
    blocks.push(new Uint8Array(signature));
  }
  return blocks;
}

function seededPermutation(size: number, entropy: Uint8Array): number[] {
  const permutation = Array.from({ length: size }, (_, index) => index);
  for (let i = size - 1; i > 0; i -= 1) {
    const j = entropy[i % entropy.length] % (i + 1);
    [permutation[i], permutation[j]] = [permutation[j], permutation[i]];
  }
  return permutation;
}

/**
 * Deterministically derives the walk from the seed: node choices, split
 * factors, chunk permutations and per-step state. The early-exit rule makes
 * the depth unpredictable to an observer but reproducible for decryption.
 */
export async function deriveChainPlan(
  seed: Uint8Array,
  chainKey: Uint8Array,
  options: { maxSteps?: number } = {},
): Promise<ChainPlan> {
  const maxSteps = Math.max(
    MIN_CHAIN_STEPS,
    Math.min(MAX_CHAIN_STEPS, Math.round(options.maxSteps ?? MAX_CHAIN_STEPS)),
  );
  const blocks = await hmacBlocks(chainKey, seed, maxSteps + 1);

  let steps = MIN_CHAIN_STEPS + (blocks[0][0] % (maxSteps - MIN_CHAIN_STEPS + 1));
  for (let i = 1; i < steps; i += 1) {
    if (blocks[i][0] % 7 === 0) {
      steps = i;
      break;
    }
  }
  steps = Math.max(1, Math.min(steps, maxSteps));

  const plan: ChainPlan = { steps: [] };
  for (let i = 0; i < steps; i += 1) {
    const block = blocks[i];
    plan.steps.push({
      nodeIndex: block[2] % TRANSFORM_NODES.length,
      splitCount: 1 + (block[3] % 4),
      permutation: seededPermutation(1 + (block[3] % 4), block.subarray(4)),
      state: block.slice(8, 8 + STATE_BYTES),
    });
  }
  return plan;
}

function effectiveSplit(step: ChainStep, chunkCount: number): number {
  return chunkCount * step.splitCount > MAX_CHUNKS ? 1 : step.splitCount;
}

function splitSizes(length: number, parts: number, salt: number): number[] {
  if (parts <= 1) return [length];
  const base = Math.floor(length / parts);
  const remainder = length % parts;
  const sizes = new Array<number>(parts).fill(base);
  const start = salt % parts;
  for (let i = 0; i < remainder; i += 1) sizes[(start + i) % parts] += 1;
  return sizes;
}

function concatChunks(chunks: Uint8Array[]): Uint8Array {
  const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

/** Chunk length layout after every step - needed to invert the splits. */
function simulateChunkLengths(totalLength: number, plan: ChainPlan): number[][] {
  let lengths = [totalLength];
  const afterEachStep: number[][] = [];
  for (const step of plan.steps) {
    const split = effectiveSplit(step, lengths.length);
    const permutation =
      split === step.splitCount
        ? step.permutation
        : Array.from({ length: split }, (_, index) => index);
    const next: number[] = [];
    for (const length of lengths) {
      const sizes = splitSizes(length, split, step.state[5]);
      for (const sourceIndex of permutation) next.push(sizes[sourceIndex]);
    }
    lengths = next;
    afterEachStep.push([...lengths]);
  }
  return afterEachStep;
}

export function runChainForward(data: Uint8Array, plan: ChainPlan): Uint8Array {
  let chunks: Uint8Array[] = [new Uint8Array(data)];
  for (const step of plan.steps) {
    const node = TRANSFORM_NODES[step.nodeIndex];
    const split = effectiveSplit(step, chunks.length);
    const permutation =
      split === step.splitCount
        ? step.permutation
        : Array.from({ length: split }, (_, index) => index);
    const next: Uint8Array[] = [];
    for (const chunk of chunks) {
      const sizes = splitSizes(chunk.length, split, step.state[5]);
      const parts: Uint8Array[] = [];
      let offset = 0;
      for (const size of sizes) {
        parts.push(node.forward(chunk.subarray(offset, offset + size), step.state));
        offset += size;
      }
      for (const sourceIndex of permutation) next.push(parts[sourceIndex]);
    }
    chunks = next;
  }
  return concatChunks(chunks);
}

export function runChainInverse(data: Uint8Array, plan: ChainPlan): Uint8Array {
  const layouts = simulateChunkLengths(data.length, plan);
  if (plan.steps.length === 0) return new Uint8Array(data);

  const finalLengths = layouts[layouts.length - 1];
  let chunks: Uint8Array[] = [];
  let offset = 0;
  for (const length of finalLengths) {
    chunks.push(data.subarray(offset, offset + length));
    offset += length;
  }

  for (let stepIndex = plan.steps.length - 1; stepIndex >= 0; stepIndex -= 1) {
    const step = plan.steps[stepIndex];
    const node = TRANSFORM_NODES[step.nodeIndex];
    const beforeLengths = stepIndex === 0 ? [data.length] : layouts[stepIndex - 1];
    const split = effectiveSplit(step, beforeLengths.length);
    const permutation =
      split === step.splitCount
        ? step.permutation
        : Array.from({ length: split }, (_, index) => index);
    const next: Uint8Array[] = [];
    let cursor = 0;
    for (let group = 0; group < beforeLengths.length; group += 1) {
      const parts = new Array<Uint8Array>(split);
      for (let j = 0; j < split; j += 1) {
        const chunk = chunks[cursor];
        cursor += 1;
        parts[permutation[j]] = node.inverse(chunk, step.state);
      }
      next.push(concatChunks(parts));
    }
    chunks = next;
  }
  return concatChunks(chunks);
}

