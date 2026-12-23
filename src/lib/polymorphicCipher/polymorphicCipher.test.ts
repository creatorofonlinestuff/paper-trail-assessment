import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AES_SBOX,
  AES_SBOX_INV,
  MDS_MATRIX,
  MDS_MATRIX_INV,
  gfAdd,
  gfInv,
  gfMatrixApply,
  gfMul,
} from './galoisField';
import {
  PRIME_MODULUS,
  affineForward,
  affineInverse,
  applyAffineBytes,
  applyModPowBytes,
  modInverse,
  modPow,
} from './numberTheory';
import {
  MAX_CHAIN_STEPS,
  deriveChainPlan,
  runChainForward,
  runChainInverse,
} from './chainEngine';
import {
  isPolymorphicEnvelope,
  openPolymorphicPayload,
  sealPolymorphicPayload,
} from './hybridCipher';

const chainKey = new Uint8Array(32).fill(7);
const sessionKey = new Uint8Array(32).fill(9);
const CONTEXT = 'attempt:test-attempt';

function randomPayload(length: number): Uint8Array {
  const out = new Uint8Array(length);
  for (let i = 0; i < length; i += 1) out[i] = (i * 31 + 17) & 0xff;
  return out;
}

test('GF(2^8): every non-zero element has a multiplicative inverse', () => {
  for (let value = 1; value < 256; value += 1) {
    assert.equal(gfMul(value, gfInv(value)), 1);
    assert.equal(gfMul(value, 1), value);
    assert.equal(gfAdd(value, value), 0);
  }
});

test('GF(2^8): the MDS matrix and its inverse cancel out', () => {
  for (let i = 0; i < 256; i += 1) {
    const block = new Uint8Array([i, (i * 3) & 0xff, (i * 7) & 0xff, (i * 11) & 0xff]);
    const mixed = gfMatrixApply(MDS_MATRIX, block);
    const restored = gfMatrixApply(MDS_MATRIX_INV, mixed);
    assert.deepEqual(Array.from(restored), Array.from(block));
  }
});

test('GF(2^8): the AES S-box is a bijection', () => {
  for (let value = 0; value < 256; value += 1) {
    assert.equal(AES_SBOX_INV[AES_SBOX[value]], value);
  }
});

test('number theory: affine and modular exponentiation round-trip', () => {
  const a = 1234567890123n;
  const b = 987654321n;
  for (const value of [0n, 1n, 255n, 65535n, PRIME_MODULUS - 1n]) {
    const forward = affineForward(value, a, b, PRIME_MODULUS);
    assert.equal(affineInverse(forward, a, b, PRIME_MODULUS), value);
  }
  const exponent = 65537n;
  const inverseExponent = modInverse(exponent, PRIME_MODULUS - 1n);
  for (const value of [0n, 1n, 42n, PRIME_MODULUS - 2n]) {
    const forward = modPow(value, exponent, PRIME_MODULUS);
    assert.equal(modPow(forward, inverseExponent, PRIME_MODULUS), value);
  }
});

test('number theory: byte layers are exact inverses for arbitrary lengths', () => {
  const a = 987654321987n;
  const b = 1234567n;
  for (const length of [0, 1, 6, 7, 8, 21, 1024]) {
    const data = randomPayload(length);
    const mixed = applyAffineBytes(data, a, b);
    assert.deepEqual(Array.from(applyAffineBytes(mixed, a, b, true)), Array.from(data));

    const powered = applyModPowBytes(data, 65537n);
    assert.deepEqual(Array.from(applyModPowBytes(powered, 65537n, true)), Array.from(data));
  }
});

test('chain: forward then inverse restores every payload', async () => {
  for (const length of [0, 1, 15, 16, 17, 255, 1024, 8192]) {
    const seed = new Uint8Array(32).fill(length & 0xff);
    const plan = await deriveChainPlan(seed, chainKey);
    const data = randomPayload(length);
    const transformed = runChainForward(data, plan);
    assert.equal(transformed.length, data.length);
    assert.deepEqual(Array.from(runChainInverse(transformed, plan)), Array.from(data));
  }
});

test('chain: depth is bounded and always terminates', async () => {
  const seen = new Set<number>();
  for (let i = 0; i < 300; i += 1) {
    const seed = new Uint8Array(32);
    seed[0] = i & 0xff;
    seed[1] = (i >> 8) & 0xff;
    const plan = await deriveChainPlan(seed, chainKey);
    assert.ok(plan.steps.length >= 1 && plan.steps.length <= MAX_CHAIN_STEPS);
    seen.add(plan.steps.length);
  }
  assert.ok(seen.size > 1, 'expected varying depths across seeds');
});

test('chain: different seeds produce different transforms', async () => {
  const data = randomPayload(4096);
  const first = runChainForward(data, await deriveChainPlan(new Uint8Array(32).fill(1), chainKey));
  const second = runChainForward(data, await deriveChainPlan(new Uint8Array(32).fill(2), chainKey));
  assert.notDeepEqual(Array.from(first), Array.from(second));
});

test('hybrid cipher: round-trips text across sizes', async () => {
  for (const text of ['', 'x', 'Hello Papertrail', 'Δ markscheme ✓ 熱化学', 'A'.repeat(4096), 'B'.repeat(65_537)]) {
    const sealed = await sealPolymorphicPayload(text, sessionKey, CONTEXT);
    assert.equal(isPolymorphicEnvelope(sealed), true);
    assert.equal(await openPolymorphicPayload(sealed, sessionKey, CONTEXT), text);
  }
});

test('hybrid cipher: wrong key or context cannot open the payload', async () => {
  const sealed = await sealPolymorphicPayload('secret exam content', sessionKey, CONTEXT);
  await assert.rejects(
    openPolymorphicPayload(sealed, new Uint8Array(32).fill(8), CONTEXT),
    /wrong key|context|tampered/i,
  );
  await assert.rejects(
    openPolymorphicPayload(sealed, sessionKey, 'attempt:other'),
    /wrong key|context|tampered/i,
  );
});

test('hybrid cipher: tampering with header or payload is detected', async () => {
  const sealed = await sealPolymorphicPayload('secret exam content', sessionKey, CONTEXT);
  const parts = sealed.split('.');

  const headerBytes = Buffer.from(parts[2].replace(/-/g, '+').replace(/_/g, '/'), 'base64');
  headerBytes[0] ^= 0xff;
  const tamperedHeader = [parts[0], parts[1], headerBytes.toString('base64url'), parts[3], parts[4], parts[5]].join('.');

  const payloadBytes = Buffer.from(parts[4].replace(/-/g, '+').replace(/_/g, '/'), 'base64');
  payloadBytes[5] ^= 0xff;
  const tamperedPayload = [parts[0], parts[1], parts[2], parts[3], payloadBytes.toString('base64url'), parts[5]].join('.');

  await assert.rejects(openPolymorphicPayload(tamperedHeader, sessionKey, CONTEXT), /tampered|wrong key/i);
  await assert.rejects(openPolymorphicPayload(tamperedPayload, sessionKey, CONTEXT), /tampered|wrong key/i);
  await assert.rejects(openPolymorphicPayload(`${parts[0]}.${parts[1]}`, sessionKey, CONTEXT), /malformed/i);
});

test('hybrid cipher: plaintext never appears in the envelope', async () => {
  const sentinel = 'UNIQUE_MARKSCHEME_SENTINEL_98765';
  const sealed = await sealPolymorphicPayload(sentinel, sessionKey, CONTEXT);
  assert.equal(sealed.includes(sentinel), false);
  assert.equal(Buffer.from(sealed, 'utf8').includes(Buffer.from(sentinel, 'utf8')), false);
});

test('hybrid cipher: 1 MiB payload seals and opens within a sane budget', async () => {
  const text = 'Z'.repeat(1024 * 1024);
  const smallText = 'Z'.repeat(256 * 1024);
  // Warm up WebCrypto so provider setup is not charged to the measured sample.
  await openPolymorphicPayload(await sealPolymorphicPayload(smallText, sessionKey, CONTEXT), sessionKey, CONTEXT);

  const smallStarted = performance.now();
  const smallSealed = await sealPolymorphicPayload(smallText, sessionKey, CONTEXT);
  assert.equal(await openPolymorphicPayload(smallSealed, sessionKey, CONTEXT), smallText);
  const smallElapsed = performance.now() - smallStarted;

  const started = performance.now();
  const sealed = await sealPolymorphicPayload(text, sessionKey, CONTEXT);
  assert.equal(await openPolymorphicPayload(sealed, sessionKey, CONTEXT), text);
  const elapsed = performance.now() - started;

  // A shared parallel runner can stall any single wall-clock sample, so the
  // absolute ceiling is deliberately generous; a real O(N^2) regression takes
  // minutes, not seconds.
  assert.ok(elapsed < 30_000, `hybrid cipher took ${Math.round(elapsed)}ms for 1 MiB`);
  // The scaling ratio is the load-independent guard: 4x the payload must stay
  // far below quadratic growth.
  assert.ok(
    elapsed < smallElapsed * 12 + 2_000,
    `super-linear scaling: ${Math.round(smallElapsed)}ms for 256 KiB -> ${Math.round(elapsed)}ms for 1 MiB`,
  );
});
