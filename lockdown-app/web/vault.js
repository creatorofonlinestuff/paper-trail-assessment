/**
 * PaperTrail Lockdown web vault.
 *
 * AES-256-GCM sealed JSON envelopes with HKDF-SHA-256 key derivation. The same
 * envelope shape is used by the Java AesVault/ExamVault and by the Papertrail
 * app's examDataVault.ts, so sealed data can move between them.
 */

const KEY_INFO = 'papertrail.exam-data.aes-256-gcm.v1';
const encoder = new TextEncoder();
const decoder = new TextDecoder();

export class VaultError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'VaultError';
    this.code = code;
  }
}

function subtle() {
  const api = globalThis.crypto?.subtle;
  if (!api) throw new VaultError('no-key', 'Web Crypto is not available.');
  return api;
}

function randomBytes(length) {
  const bytes = new Uint8Array(length);
  globalThis.crypto.getRandomValues(bytes);
  return bytes;
}

function toBuffer(bytes) {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
}

export function bytesToBase64(bytes) {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

export function base64ToBytes(text) {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export async function deriveVaultKey(secret, salt) {
  if (!secret) throw new VaultError('no-key', 'A vault secret is required.');
  const api = subtle();
  const baseKey = await api.importKey('raw', encoder.encode(secret), 'HKDF', false, ['deriveKey']);
  return api.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: toBuffer(salt), info: toBuffer(encoder.encode(KEY_INFO)) },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

function headerAad(envelope) {
  return [envelope.v, envelope.alg, envelope.kdf, envelope.salt_b64, envelope.iv_b64, envelope.aad].join('|');
}

export async function sealJson(payload, secret, aad = '') {
  const api = subtle();
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const key = await deriveVaultKey(secret, salt);
  const header = {
    v: 1,
    alg: 'AES-256-GCM',
    kdf: 'HKDF-SHA-256',
    salt_b64: bytesToBase64(salt),
    iv_b64: bytesToBase64(iv),
    aad: String(aad ?? ''),
  };
  const ciphertext = await api.encrypt(
    { name: 'AES-GCM', iv: toBuffer(iv), additionalData: toBuffer(encoder.encode(headerAad(header))) },
    key,
    toBuffer(encoder.encode(JSON.stringify(payload ?? null))),
  );
  return { ...header, ciphertext_b64: bytesToBase64(new Uint8Array(ciphertext)) };
}

export async function openJson(envelope, secret, aad = '') {
  const api = subtle();
  if (!envelope || envelope.v !== 1 || envelope.alg !== 'AES-256-GCM' || envelope.kdf !== 'HKDF-SHA-256'
    || !envelope.salt_b64 || !envelope.iv_b64 || !envelope.ciphertext_b64) {
    throw new VaultError('malformed', 'Sealed data is malformed.');
  }
  if (String(aad ?? '') !== envelope.aad) {
    throw new VaultError('tampered', 'Sealed data was bound to a different context.');
  }
  const salt = base64ToBytes(envelope.salt_b64);
  const iv = base64ToBytes(envelope.iv_b64);
  const key = await deriveVaultKey(secret, salt);
  try {
    const plaintext = await api.decrypt(
      { name: 'AES-GCM', iv: toBuffer(iv), additionalData: toBuffer(encoder.encode(headerAad(envelope))) },
      key,
      toBuffer(base64ToBytes(envelope.ciphertext_b64)),
    );
    return JSON.parse(decoder.decode(plaintext));
  } catch (error) {
    if (error instanceof VaultError) throw error;
    throw new VaultError('tampered', 'Sealed data failed authentication (wrong key or tampered).');
  }
}

export function getOrCreateVaultKey(storage, storageKey = 'papertrail:lockdown:vault-key:v1') {
  const existing = storage?.getItem(storageKey);
  if (existing) return existing;
  const secret = bytesToBase64(randomBytes(32));
  storage?.setItem(storageKey, secret);
  return secret;
}

export async function saveSealed(storage, storageKey, payload, secret) {
  if (!storage) return null;
  const envelope = await sealJson(payload, secret, storageKey);
  storage.setItem(storageKey, JSON.stringify(envelope));
  return envelope;
}

export async function loadSealed(storage, storageKey, secret) {
  if (!storage) return null;
  const raw = storage.getItem(storageKey);
  if (!raw) return null;
  try {
    return await openJson(JSON.parse(raw), secret, storageKey);
  } catch {
    storage.removeItem(storageKey);
    return null;
  }
}
