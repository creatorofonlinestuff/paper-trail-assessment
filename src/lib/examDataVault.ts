/**
 * AES-256-GCM sealed envelopes for exam data at rest (browser drafts, kiosk
 * caches, offline bundles).
 *
 * - Key material: HKDF-SHA-256 from a session/device secret + random 16-byte salt
 * - Cipher: AES-256-GCM with a fresh 12-byte IV per seal
 * - Integrity: the envelope header is bound as AAD, so metadata cannot be swapped
 */

export interface SealedExamData {
  v: 1;
  alg: 'AES-256-GCM';
  kdf: 'HKDF-SHA-256';
  salt_b64: string;
  iv_b64: string;
  aad: string;
  ciphertext_b64: string;
}

export type ExamDataVaultErrorCode = 'no-key' | 'malformed' | 'tampered';

export class ExamDataVaultError extends Error {
  readonly code: ExamDataVaultErrorCode;

  constructor(code: ExamDataVaultErrorCode, message: string) {
    super(message);
    this.name = 'ExamDataVaultError';
    this.code = code;
  }
}

const KEY_INFO = 'papertrail.exam-data.aes-256-gcm.v1';
const DEVICE_SECRET_STORAGE_KEY = 'papertrail:device-vault-secret:v1';
const encoder = new TextEncoder();

function subtleCrypto(): SubtleCrypto {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) throw new ExamDataVaultError('no-key', 'Web Crypto is not available in this environment.');
  return subtle;
}

function randomBytes(length: number): Uint8Array {
  const bytes = new Uint8Array(length);
  globalThis.crypto.getRandomValues(bytes);
  return bytes;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(copy).set(bytes);
  return copy;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function base64ToBytes(text: string): Uint8Array {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export async function deriveExamDataKey(secret: string, salt: Uint8Array): Promise<CryptoKey> {
  const subtle = subtleCrypto();
  if (!secret) throw new ExamDataVaultError('no-key', 'A vault secret is required.');
  const baseKey = await subtle.importKey('raw', toArrayBuffer(encoder.encode(secret)), 'HKDF', false, [
    'deriveKey',
  ]);
  return subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: toArrayBuffer(salt), info: toArrayBuffer(encoder.encode(KEY_INFO)) },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

function headerAad(envelope: Omit<SealedExamData, 'ciphertext_b64'>): string {
  return [envelope.v, envelope.alg, envelope.kdf, envelope.salt_b64, envelope.iv_b64, envelope.aad].join('|');
}

export async function sealExamData(
  payload: unknown,
  options: { secret: string; aad?: string },
): Promise<SealedExamData> {
  const subtle = subtleCrypto();
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const key = await deriveExamDataKey(options.secret, salt);
  const header: Omit<SealedExamData, 'ciphertext_b64'> = {
    v: 1,
    alg: 'AES-256-GCM',
    kdf: 'HKDF-SHA-256',
    salt_b64: bytesToBase64(salt),
    iv_b64: bytesToBase64(iv),
    aad: String(options.aad ?? ''),
  };
  const plaintext = encoder.encode(JSON.stringify(payload ?? null));
  const ciphertext = await subtle.encrypt(
    { name: 'AES-GCM', iv: toArrayBuffer(iv), additionalData: toArrayBuffer(encoder.encode(headerAad(header))) },
    key,
    toArrayBuffer(plaintext),
  );
  return { ...header, ciphertext_b64: bytesToBase64(new Uint8Array(ciphertext)) };
}

export async function openExamData<T = unknown>(
  envelope: SealedExamData,
  options: { secret: string; aad?: string },
): Promise<T> {
  const subtle = subtleCrypto();
  if (
    !envelope ||
    envelope.v !== 1 ||
    envelope.alg !== 'AES-256-GCM' ||
    envelope.kdf !== 'HKDF-SHA-256' ||
    !envelope.salt_b64 ||
    !envelope.iv_b64 ||
    !envelope.ciphertext_b64
  ) {
    throw new ExamDataVaultError('malformed', 'Sealed exam data is malformed.');
  }
  if (String(options.aad ?? '') !== envelope.aad) {
    throw new ExamDataVaultError('tampered', 'Sealed exam data was bound to a different context.');
  }
  const salt = base64ToBytes(envelope.salt_b64);
  const iv = base64ToBytes(envelope.iv_b64);
  const key = await deriveExamDataKey(options.secret, salt);
  try {
    const plaintext = await subtle.decrypt(
      {
        name: 'AES-GCM',
        iv: toArrayBuffer(iv),
        additionalData: toArrayBuffer(encoder.encode(headerAad(envelope))),
      },
      key,
      toArrayBuffer(base64ToBytes(envelope.ciphertext_b64)),
    );
    return JSON.parse(new TextDecoder().decode(plaintext)) as T;
  } catch (error) {
    if (error instanceof ExamDataVaultError) throw error;
    throw new ExamDataVaultError('tampered', 'Sealed exam data failed authentication (wrong key or tampered).');
  }
}

interface MinimalStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/** Per-device random secret used to seal local drafts. Persisted separately from the data. */
export function getOrCreateDeviceVaultSecret(storage?: MinimalStorage): string {
  const store =
    storage ??
    (typeof window !== 'undefined' && window.localStorage ? (window.localStorage as unknown as MinimalStorage) : null);
  const existing = store?.getItem(DEVICE_SECRET_STORAGE_KEY);
  if (existing) return existing;
  const secret = bytesToBase64(randomBytes(32));
  store?.setItem(DEVICE_SECRET_STORAGE_KEY, secret);
  return secret;
}
