/**
 * Hybrid authenticated cipher for exam content.
 *
 * Layering (encrypt):
 *   1. polymorphic math chain (GF(2^8), number theory, seeded splits)
 *   2. high-entropy chaff padding to a fixed block boundary
 *   3. AES-256-GCM (WebCrypto) with an authenticated, encrypted metadata header
 *
 * The AEAD provides confidentiality and tamper detection; the chain adds depth
 * and hides structure. The header stores everything needed to replay the exact
 * inverse walk (seed, step count, valid length), and is bound to the payload as
 * additional authenticated data.
 */

import { deriveChainPlan, runChainForward, runChainInverse } from './chainEngine.ts';

export const POLYMORPHIC_ENVELOPE_PREFIX = 'ptx1';
export const POLYMORPHIC_ALGORITHM = 'PTX-HYBRID-1';

const BLOCK_SIZE = 1024;
const MAX_INPUT_BYTES = 8 * 1024 * 1024;
const SEED_BYTES = 32;
const NONCE_BYTES = 16;
const IV_BYTES = 12;

interface ChainMetadata {
  v: 1;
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

async function sha256(data: Uint8Array): Promise<Uint8Array> {
  return new Uint8Array(await subtleCrypto().digest('SHA-256', toBytes(data)));
}

async function deriveSubkeys(keyBytes: Uint8Array): Promise<{ aead: Uint8Array; chain: Uint8Array }> {
  if (!(keyBytes instanceof Uint8Array) || ![16, 24, 32].includes(keyBytes.length)) {
    throw new Error('Sealing keys must be 16, 24, or 32 bytes.');
  }
  return {
    aead: await sha256(concatBytes(keyBytes, encoder.encode(':papertrail:aead:v1'))),
    chain: await sha256(concatBytes(keyBytes, encoder.encode(':papertrail:chain:v1'))),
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
    throw new Error('Unable to open sealed content: wrong key, wrong context, or tampered envelope.');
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

  const { aead, chain } = await deriveSubkeys(keyBytes);
  const seed = randomBytes(SEED_BYTES);
  const nonce = randomBytes(NONCE_BYTES);
  const plan = await deriveChainPlan(seed, chain);
  const transformed = runChainForward(data, plan);

  // Always carry some chaff so the true length is never exposed by the
  // ciphertext length alone, and stop at a fixed block boundary.
  const paddedLength = roundUp(data.length + 1, BLOCK_SIZE) + (seed[0] % 2) * BLOCK_SIZE;
  const padded = new Uint8Array(paddedLength);
  padded.set(transformed, 0);
  padded.set(randomBytes(paddedLength - data.length), data.length);

  const metadata: ChainMetadata = {
    v: 1,
    alg: POLYMORPHIC_ALGORITHM,
    nonce: bytesToBase64Url(nonce),
    seed: bytesToBase64Url(seed),
    steps: plan.steps.length,
    validLength: data.length,
    paddedLength,
    blockSize: BLOCK_SIZE,
  };

  const header = await aesGcmSeal(aead, encoder.encode(JSON.stringify(metadata)), `${POLYMORPHIC_ENVELOPE_PREFIX}.header|${context}`);
  const headerSegment = `${bytesToBase64Url(header.iv)}.${bytesToBase64Url(header.ciphertext)}`;
  const payload = await aesGcmSeal(
    aead,
    padded,
    `${POLYMORPHIC_ENVELOPE_PREFIX}.payload|${headerSegment}|${context}`,
  );

  return [
    POLYMORPHIC_ENVELOPE_PREFIX,
    bytesToBase64Url(header.iv),
    bytesToBase64Url(header.ciphertext),
    bytesToBase64Url(payload.iv),
    bytesToBase64Url(payload.ciphertext),
  ].join('.');
}

export async function openPolymorphicPayload(
  envelope: string,
  keyBytes: Uint8Array,
  context: string,
): Promise<string> {
  const parts = String(envelope || '').trim().split('.');
  if (parts.length !== 5 || parts[0] !== POLYMORPHIC_ENVELOPE_PREFIX || parts.some((part) => !part)) {
    throw new Error('Malformed sealed envelope.');
  }
  const [, headerIv, headerCt, payloadIv, payloadCt] = parts;
  const { aead, chain } = await deriveSubkeys(keyBytes);
  const headerSegment = `${headerIv}.${headerCt}`;

  const headerJson = decoder.decode(
    await aesGcmOpen(
      aead,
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
    metadata?.v !== 1 ||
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

  const padded = await aesGcmOpen(
    aead,
    base64UrlToBytes(payloadIv),
    base64UrlToBytes(payloadCt),
    `${POLYMORPHIC_ENVELOPE_PREFIX}.payload|${headerSegment}|${context}`,
  );
  if (padded.length !== metadata.paddedLength) {
    throw new Error('Sealed payload length does not match its header.');
  }

  const seed = base64UrlToBytes(metadata.seed);
  const plan = await deriveChainPlan(seed, chain);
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
