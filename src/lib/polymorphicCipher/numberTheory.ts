/**
 * Number-theory helpers for the polymorphic chain: modular exponentiation,
 * modular inverses, and affine maps over the prime 2^64 - 59.
 * Values are handled as 8-byte little-endian blocks. The rare block values
 * >= p (only 59 of 2^64) are passed through unchanged, which keeps every
 * transformation length-preserving and exactly invertible.
 */

export const PRIME_MODULUS = 18446744073709551557n; // 2^64 - 59, prime
export const BLOCK_BYTES = 8;

export function gcd(a: bigint, b: bigint): bigint {
  let x = a < 0n ? -a : a;
  let y = b < 0n ? -b : b;
  while (y !== 0n) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x;
}

export function isCoprime(a: bigint, b: bigint): boolean {
  return gcd(a, b) === 1n;
}

export function modPow(base: bigint, exponent: bigint, modulus: bigint): bigint {
  if (modulus <= 0n) throw new Error('modPow requires a positive modulus.');
  let result = 1n;
  let b = ((base % modulus) + modulus) % modulus;
  let e = exponent < 0n ? -exponent : exponent;
  while (e > 0n) {
    if (e & 1n) result = (result * b) % modulus;
    b = (b * b) % modulus;
    e >>= 1n;
  }
  return result;
}

/** Extended Euclid - throws when the inverse does not exist. */
export function modInverse(value: bigint, modulus: bigint): bigint {
  let oldR = ((value % modulus) + modulus) % modulus;
  let r = modulus;
  let oldS = 1n;
  let s = 0n;
  while (r !== 0n) {
    const q = oldR / r;
    [oldR, r] = [r, oldR - q * r];
    [oldS, s] = [s, oldS - q * s];
  }
  if (oldR !== 1n) throw new Error('Value has no modular inverse for this modulus.');
  return ((oldS % modulus) + modulus) % modulus;
}

/** Smallest nearby exponent with gcd(e, p-1) = 1 (so it has an inverse exponent). */
export function coprimeExponent(candidate: bigint, modulus: bigint): bigint {
  let e = candidate <= 1n ? 3n : candidate;
  for (let i = 0n; i < 4096n; i += 1n) {
    if (isCoprime(e, modulus - 1n)) return e;
    e += 1n;
  }
  throw new Error('Could not find a coprime exponent.');
}

export function bytesToBigIntLE(bytes: Uint8Array): bigint {
  let value = 0n;
  for (let i = bytes.length - 1; i >= 0; i -= 1) {
    value = (value << 8n) | BigInt(bytes[i]);
  }
  return value;
}

export function bigIntToBytesLE(value: bigint, length: number): Uint8Array {
  const out = new Uint8Array(length);
  let remaining = value;
  for (let i = 0; i < length; i += 1) {
    out[i] = Number(remaining & 0xffn);
    remaining >>= 8n;
  }
  return out;
}

export function affineForward(value: bigint, a: bigint, b: bigint, modulus: bigint): bigint {
  return (a * value + b) % modulus;
}

export function affineInverse(value: bigint, a: bigint, b: bigint, modulus: bigint): bigint {
  const aInverse = modInverse(a, modulus);
  const shifted = ((value - b) % modulus + modulus) % modulus;
  return (aInverse * shifted) % modulus;
}

/** Apply an affine map to full 7-byte blocks, leaving the tail untouched. */
export function applyAffineBytes(
  data: Uint8Array,
  a: bigint,
  b: bigint,
  inverse = false,
): Uint8Array {
  const out = new Uint8Array(data);
  const fullBlocks = Math.floor(out.length / BLOCK_BYTES);
  const safeA = ((a % PRIME_MODULUS) + PRIME_MODULUS) % PRIME_MODULUS || 1n;
  const safeB = ((b % PRIME_MODULUS) + PRIME_MODULUS) % PRIME_MODULUS;
  for (let block = 0; block < fullBlocks; block += 1) {
    const offset = block * BLOCK_BYTES;
    const slice = out.subarray(offset, offset + BLOCK_BYTES);
    const value = bytesToBigIntLE(slice);
    // Values outside Z/p are left untouched in both directions, so the map
    // stays a bijection on the full 64-bit block space.
    if (value >= PRIME_MODULUS) continue;
    const mapped = inverse
      ? affineInverse(value, safeA, safeB, PRIME_MODULUS)
      : affineForward(value, safeA, safeB, PRIME_MODULUS);
    slice.set(bigIntToBytesLE(mapped, BLOCK_BYTES));
  }
  return out;
}

/** Apply modular exponentiation to full 7-byte blocks, leaving the tail untouched. */
export function applyModPowBytes(
  data: Uint8Array,
  exponent: bigint,
  inverse = false,
): Uint8Array {
  const out = new Uint8Array(data);
  const fullBlocks = Math.floor(out.length / BLOCK_BYTES);
  const safeExponent = coprimeExponent(exponent, PRIME_MODULUS);
  const effectiveExponent = inverse
    ? modInverse(safeExponent, PRIME_MODULUS - 1n)
    : safeExponent;
  for (let block = 0; block < fullBlocks; block += 1) {
    const offset = block * BLOCK_BYTES;
    const slice = out.subarray(offset, offset + BLOCK_BYTES);
    const value = bytesToBigIntLE(slice);
    if (value >= PRIME_MODULUS) continue;
    const mapped = modPow(value, effectiveExponent, PRIME_MODULUS);
    slice.set(bigIntToBytesLE(mapped, BLOCK_BYTES));
  }
  return out;
}
