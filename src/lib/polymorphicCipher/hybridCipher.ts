/**
 * Cascaded dual-cipher exam envelope (512-bit master material).
 *
 * Encrypt:
 *   1. polymorphic math chain (GF(2^8), number theory, seeded splits)
 *   2. high-entropy chaff padding to a fixed block boundary
 *   3. inner AES-256-GCM (fresh 12-byte IV, AAD binding)
 *   4. outer ChaCha20-Poly1305 (fresh 12-byte nonce, AAD binding)
 *   5. HMAC-SHA-512 envelope seal
 *
 * Key schedule: HKDF-SHA-512 expands the session key into a 64-byte (512-bit)
 * master secret which is split into two independent 256-bit subkeys
 * (aesKey256, chachaKey256), plus separate chain and HMAC keys.
 *
 * Decrypt verifies the HMAC seal, then the outer Poly1305 tag, then the inner
 * GCM tag before releasing a single byte.
 */

import { chacha20poly1305 } from '@noble/ciphers/chacha.js';
import { deriveChainPlan, runChainForward, runChainInverse } from './chainEngine.ts';

export const POLYMORPHIC_ENVELOPE_PREFIX = 'ptx2';
export const POLYMORPHIC_ALGORITHM = 'PTX-HYBRID-2';
export const MASTER_KEY_BYTES = 64;
export const SUBKEY_BYTES = 32;

const BLOCK_SIZE = 1024;
const MAX_INPUT_BYTES = 8 * 1024 * 1024;
const SEED_BYTES = 32;
const NONCE_BYTES = 16;
const IV_BYTES = 12;
const HMAC_BYTES = 64;
const HKDF_SALT = 'papertrail.dual-cascade.v1';

export interface DualCascadeKeys {
  /** 64-byte master secret; split into the two cipher keys below. */
  master: Uint8Array;
  aesKey256: Uint8Array;
  chachaKey256: Uint8Array;
  chainKey: Uint8Array;
  hmacKey: Uint8Array;
}

interface ChainMetadata {
  v: 2;
  alg: typeof POLYMORPHIC_ALGORITHM;
  nonce: string;
  seed: string;
  steps: number;
  validLength: number;
  paddedLength: number;
  blockSize: number;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function subtleCrypto(): SubtleCrypto {
  const value = globalThis.crypto?.subtle;
  if (!value) throw new Error('WebCrypto is unavailable in this runtime.');
  return value;
}

function randomBytes(length: number): Uint8Array {
  const out = new Uint8Array(length);
  globalThis.crypto.getRandomValues(out);
  return out;
}

function toBytes(value: Uint8Array): Uint8Array<ArrayBuffer> {
  const copy = new Uint8Array(value.byteLength);
  copy.set(value);
  return copy as Uint8Array<ArrayBuffer>;
}

function concatBytes(...parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToBytes(text: string): Uint8Array {
  if (!/^[A-Za-z0-9_-]*$/.test(text)) throw new Error('Malformed sealed envelope.');
  const padded = text.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (text.length % 4)) % 4);
  const binary = atob(padded);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
  return out;
}

async function hkdfSha512(ikm: Uint8Array, info: string, length: number): Promise<Uint8Array> {
  const key = await subtleCrypto().importKey('raw', toBytes(ikm), 'HKDF', false, ['deriveBits']);
  const bits = await subtleCrypto().deriveBits(
    {
      name: 'HKDF',
      hash: 'SHA-512',
      salt: toBytes(encoder.encode(HKDF_SALT)),
      info: toBytes(encoder.encode(info)),
    },
    key,
    length * 8,
  );
  return new Uint8Array(bits);
}

/**
 * HKDF-SHA-512 key schedule: a 64-byte master secret split into two
 * independent 256-bit subkeys, plus separate chain and HMAC keys.
 */
export async function deriveDualKeys(keyBytes: Uint8Array): Promise<DualCascadeKeys> {
  if (!(keyBytes instanceof Uint8Array) || ![16, 24, 32].includes(keyBytes.length)) {
    throw new Error('Session keys must be 16, 24, or 32 bytes.');
  }
  const master = await hkdfSha512(keyBytes, 'papertrail.master.v1', MASTER_KEY_BYTES);
  return {
    master,
    aesKey256: master.slice(0, SUBKEY_BYTES),
    chachaKey256: master.slice(SUBKEY_BYTES, MASTER_KEY_BYTES),
    chainKey: await hkdfSha512(keyBytes, 'papertrail.chain.v1', SUBKEY_BYTES),
    hmacKey: await hkdfSha512(keyBytes, 'papertrail.seal.v1', SUBKEY_BYTES),
  };
}

async function importAesKey(keyBytes: Uint8Array, usage: KeyUsage): Promise<CryptoKey> {
  return subtleCrypto().importKey('raw', toBytes(keyBytes), { name: 'AES-GCM' }, false, [usage]);
}

async function aesGcmSeal(
  keyBytes: Uint8Array,
  plaintext: Uint8Array,
  aad: string,
): Promise<{ iv: Uint8Array; ciphertext: Uint8Array }> {
  const iv = randomBytes(IV_BYTES);
  const key = await importAesKey(keyBytes, 'encrypt');
  const ciphertext = new Uint8Array(
    await subtleCrypto().encrypt(
      {
        name: 'AES-GCM',
        iv: toBytes(iv),
        additionalData: toBytes(encoder.encode(aad)),
        tagLength: 128,
      },
      key,
      toBytes(plaintext),
    ),
  );
  return { iv, ciphertext };
}

async function aesGcmOpen(
  keyBytes: Uint8Array,
  iv: Uint8Array,
  ciphertext: Uint8Array,
  aad: string,
): Promise<Uint8Array> {
  const key = await importAesKey(keyBytes, 'decrypt');
  try {
    return new Uint8Array(
      await subtleCrypto().decrypt(
        {
          name: 'AES-GCM',
          iv: toBytes(iv),
          additionalData: toBytes(encoder.encode(aad)),
          tagLength: 128,
        },
        key,
        toBytes(ciphertext),
      ),
    );
  } catch {
    throw new Error('Inner AES-256-GCM authentication failed: tampered payload or wrong key.');
  }
}

function chachaSeal(keyBytes: Uint8Array, plaintext: Uint8Array, aad: string): { nonce: Uint8Array; ciphertext: Uint8Array } {
  const nonce = randomBytes(IV_BYTES);
  const ciphertext = chacha20poly1305(keyBytes, nonce, encoder.encode(aad)).encrypt(plaintext);
  return { nonce, ciphertext };
}

function chachaOpen(
  keyBytes: Uint8Array,
  nonce: Uint8Array,
  ciphertext: Uint8Array,
  aad: string,
): Uint8Array {
  try {
    return chacha20poly1305(keyBytes, nonce, encoder.encode(aad)).decrypt(ciphertext);
  } catch {
    throw new Error('Outer ChaCha20-Poly1305 authentication failed: tampered envelope or wrong key.');
  }
}

async function hmacSha512(keyBytes: Uint8Array, message: Uint8Array): Promise<Uint8Array> {
  const key = await subtleCrypto().importKey(
    'raw',
    toBytes(keyBytes),
    { name: 'HMAC', hash: 'SHA-512' },
    false,
    ['sign'],
  );
  return new Uint8Array(await subtleCrypto().sign('HMAC', key, toBytes(message)));
}

async function hmacSha512Verify(
  keyBytes: Uint8Array,
  message: Uint8Array,
  signature: Uint8Array,
): Promise<boolean> {
  const key = await subtleCrypto().importKey(
    'raw',
    toBytes(keyBytes),
    { name: 'HMAC', hash: 'SHA-512' },
    false,
    ['verify'],
  );
  try {
    return await subtleCrypto().verify('HMAC', key, toBytes(signature), toBytes(message));
  } catch {
    return false;
  }
}

function roundUp(value: number, block: number): number {
  return Math.ceil(value / block) * block;
}

export function isPolymorphicEnvelope(value: unknown): boolean {
  return typeof value === 'string' && value.startsWith(`${POLYMORPHIC_ENVELOPE_PREFIX}.`);
}

export async function sealPolymorphicPayload(
  plaintext: string,
  keyBytes: Uint8Array,
  context: string,
): Promise<string> {
  const data = encoder.encode(String(plaintext));
  if (data.length > MAX_INPUT_BYTES) throw new Error('Payload exceeds the sealing limit.');

  const keys = await deriveDualKeys(keyBytes);
  const seed = randomBytes(SEED_BYTES);
  const nonce = randomBytes(NONCE_BYTES);
  const plan = await deriveChainPlan(seed, keys.chainKey);
  const transformed = runChainForward(data, plan);

  // Always carry chaff so the true length is hidden inside 1 KiB buckets.
  const paddedLength = roundUp(data.length + 1, BLOCK_SIZE) + (seed[0] % 2) * BLOCK_SIZE;
  const padded = new Uint8Array(paddedLength);
  padded.set(transformed, 0);
  padded.set(randomBytes(paddedLength - data.length), data.length);

  const metadata: ChainMetadata = {
    v: 2,
    alg: POLYMORPHIC_ALGORITHM,
    nonce: bytesToBase64Url(nonce),
    seed: bytesToBase64Url(seed),
    steps: plan.steps.length,
    validLength: data.length,
    paddedLength,
    blockSize: BLOCK_SIZE,
  };

  // Layer 1 - inner AES-256-GCM header (authenticated metadata).
  const header = await aesGcmSeal(
    keys.aesKey256,
    encoder.encode(JSON.stringify(metadata)),
    `${POLYMORPHIC_ENVELOPE_PREFIX}.header|${context}`,
  );
  const headerSegment = `${bytesToBase64Url(header.iv)}.${bytesToBase64Url(header.ciphertext)}`;

  // Layer 2 - inner AES-256-GCM payload over the chained, chaffed bytes.
  const inner = await aesGcmSeal(
    keys.aesKey256,
    padded,
    `${POLYMORPHIC_ENVELOPE_PREFIX}.inner|${headerSegment}|${context}`,
  );
  const innerEnvelope = concatBytes(inner.iv, inner.ciphertext);

  // Layer 3 - outer ChaCha20-Poly1305 armor with an independent nonce.
  const outer = chachaSeal(
    keys.chachaKey256,
    innerEnvelope,
    `${POLYMORPHIC_ENVELOPE_PREFIX}.outer|${headerSegment}|${context}`,
  );
  const outerSegment = `${bytesToBase64Url(outer.nonce)}.${bytesToBase64Url(outer.ciphertext)}`;

  // Layer 4 - HMAC-SHA-512 envelope seal.
  const mac = await hmacSha512(
    keys.hmacKey,
    encoder.encode(`${POLYMORPHIC_ENVELOPE_PREFIX}.seal|${headerSegment}|${outerSegment}|${context}`),
  );

  return [
    POLYMORPHIC_ENVELOPE_PREFIX,
    bytesToBase64Url(header.iv),
    bytesToBase64Url(header.ciphertext),
    bytesToBase64Url(outer.nonce),
    bytesToBase64Url(outer.ciphertext),
    bytesToBase64Url(mac),
  ].join('.');
}

export async function openPolymorphicPayload(
  envelope: string,
  keyBytes: Uint8Array,
  context: string,
): Promise<string> {
  const parts = String(envelope || '').trim().split('.');
  if (parts.length !== 6 || parts[0] !== POLYMORPHIC_ENVELOPE_PREFIX || parts.some((part) => !part)) {
    throw new Error('Malformed sealed envelope.');
  }
  const [, headerIv, headerCt, outerNonce, outerCt, macText] = parts;
  const headerSegment = `${headerIv}.${headerCt}`;
  const outerSegment = `${outerNonce}.${outerCt}`;
  const keys = await deriveDualKeys(keyBytes);

  // Verify the outer HMAC seal before touching any ciphertext.
  const mac = base64UrlToBytes(macText);
  if (mac.length !== HMAC_BYTES) throw new Error('Malformed envelope seal.');
  const sealOk = await hmacSha512Verify(
    keys.hmacKey,
    encoder.encode(`${POLYMORPHIC_ENVELOPE_PREFIX}.seal|${headerSegment}|${outerSegment}|${context}`),
    mac,
  );
  if (!sealOk) throw new Error('Envelope seal verification failed: tampered metadata or wrong key.');

  // Outer layer - Poly1305 tag is verified inside chachaOpen.
  const innerEnvelope = chachaOpen(
    keys.chachaKey256,
    base64UrlToBytes(outerNonce),
    base64UrlToBytes(outerCt),
    `${POLYMORPHIC_ENVELOPE_PREFIX}.outer|${headerSegment}|${context}`,
  );
  if (innerEnvelope.length <= IV_BYTES) throw new Error('Malformed inner envelope.');
  const innerIv = innerEnvelope.subarray(0, IV_BYTES);
  const innerCt = innerEnvelope.subarray(IV_BYTES);

  // Inner layer - GCM tag is verified before any plaintext is returned.
  const padded = await aesGcmOpen(
    keys.aesKey256,
    innerIv,
    innerCt,
    `${POLYMORPHIC_ENVELOPE_PREFIX}.inner|${headerSegment}|${context}`,
  );

  const headerJson = decoder.decode(
    await aesGcmOpen(
      keys.aesKey256,
      base64UrlToBytes(headerIv),
      base64UrlToBytes(headerCt),
      `${POLYMORPHIC_ENVELOPE_PREFIX}.header|${context}`,
    ),
  );
  let metadata: ChainMetadata;
  try {
    metadata = JSON.parse(headerJson);
  } catch {
    throw new Error('Sealed header is not valid metadata.');
  }
  if (
    metadata?.v !== 2 ||
    metadata.alg !== POLYMORPHIC_ALGORITHM ||
    !Number.isInteger(metadata.validLength) ||
    !Number.isInteger(metadata.paddedLength) ||
    metadata.validLength < 0 ||
    metadata.paddedLength < metadata.validLength ||
    metadata.validLength > MAX_INPUT_BYTES ||
    metadata.paddedLength > MAX_INPUT_BYTES + 2 * BLOCK_SIZE ||
    typeof metadata.seed !== 'string'
  ) {
    throw new Error('Sealed header failed validation.');
  }
  if (padded.length !== metadata.paddedLength) {
    throw new Error('Sealed payload length does not match its header.');
  }

  const seed = base64UrlToBytes(metadata.seed);
  const plan = await deriveChainPlan(seed, keys.chainKey);
  if (plan.steps.length !== metadata.steps) {
    throw new Error('Sealed chain path does not match its header.');
  }

  const transformed = padded.subarray(0, metadata.validLength);
  const restored = runChainInverse(transformed, plan);
  if (restored.length !== metadata.validLength) {
    throw new Error('Sealed payload could not be reconstructed.');
  }
  return decoder.decode(restored);
}
