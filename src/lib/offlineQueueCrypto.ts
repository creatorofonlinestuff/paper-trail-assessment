/**
 * Authenticated client-side encryption for the offline sync queue.
 *
 * AES-256-GCM via Web Crypto, a fresh 12-byte IV per record, and AAD binding
 * the record metadata (version, store, task_id, idempotency_key, created_at) so
 * encrypted records cannot be swapped between tasks or queues.
 *
 * The key is derived per authenticated session (HKDF-SHA-256 from the session
 * token) and kept only as a non-extractable CryptoKey in memory. Nothing is
 * hardcoded, and no raw key material is written to localStorage or IndexedDB.
 */

const ALG = 'AES-256-GCM' as const;
const ENVELOPE_VERSION = 1;
const AAD_VERSION = 1;
const IV_BYTES = 12;
const STORE_NAME = 'sync_queue';
const KEY_SALT = 'papertrail.offline-queue.salt.v1';
const KEY_INFO = 'papertrail.offline-queue.aes-256-gcm.v1';

export class QueueIntegrityError extends Error {
  code: 'no-key' | 'malformed' | 'tampered';

  constructor(code: QueueIntegrityError['code'], message: string) {
    super(message);
    this.name = 'QueueIntegrityError';
    this.code = code;
  }
}

export interface QueueCryptoContext {
  task_id: string;
  idempotency_key?: string;
  created_at?: string;
}

export interface EncryptedQueueRecord {
  task_id: string;
  idempotency_key: string;
  created_at: string;
  crypto_meta: {
    alg: typeof ALG;
    v: typeof ENVELOPE_VERSION;
    iv_b64: string;
    aad_version: typeof AAD_VERSION;
  };
  ciphertext_b64: string;
}

let cachedKey: CryptoKey | null = null;
let cachedSecretDigest = '';

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function toBytes(value: Uint8Array): Uint8Array<ArrayBuffer> {
  const copy = new Uint8Array(value.byteLength);
  copy.set(value);
  return copy as Uint8Array<ArrayBuffer>;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function base64ToBytes(text: string): Uint8Array {
  const binary = atob(text);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
  return out;
}

async function digestSecret(secret: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', toBytes(encoder.encode(secret))));
  return Array.from(digest.subarray(0, 12))
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
}

async function deriveQueueKey(secret: string): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey('raw', toBytes(encoder.encode(secret)), 'HKDF', false, [
    'deriveKey',
  ]);
  return crypto.subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: toBytes(encoder.encode(KEY_SALT)),
      info: toBytes(encoder.encode(KEY_INFO)),
    },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

/**
 * Derives and caches the session queue key. Call on sign-in / session restore.
 * Re-derivation is skipped when the same secret is configured again.
 */
export async function configureQueueEncryption(secret: string): Promise<boolean> {
  const clean = String(secret || '').trim();
  if (clean.length < 16) {
    clearQueueEncryption();
    return false;
  }
  const digest = await digestSecret(clean);
  if (cachedKey && digest === cachedSecretDigest) return true;
  cachedKey = await deriveQueueKey(clean);
  cachedSecretDigest = digest;
  return true;
}

/** Clears the in-memory key on sign-out / session lock. */
export function clearQueueEncryption(): void {
  cachedKey = null;
  cachedSecretDigest = '';
}

export function isQueueEncryptionConfigured(): boolean {
  return cachedKey !== null;
}

export function buildQueueAad(context: QueueCryptoContext): Uint8Array<ArrayBuffer> {
  const text = [
    `v=${ENVELOPE_VERSION}`,
    `store=${STORE_NAME}`,
    `task_id=${String(context.task_id || '')}`,
    `idempotency_key=${String(context.idempotency_key || '')}`,
    `created_at=${String(context.created_at || '')}`,
  ].join('|');
  return toBytes(encoder.encode(text));
}

export async function encryptQueuePayload(
  payload: unknown,
  context: QueueCryptoContext,
): Promise<EncryptedQueueRecord> {
  if (!cachedKey) {
    throw new QueueIntegrityError('no-key', 'Offline queue encryption key is not available in this session.');
  }
  const taskId = String(context.task_id || '').trim();
  if (!taskId) throw new QueueIntegrityError('malformed', 'A task_id is required to encrypt a queue record.');

  const createdAt = String(context.created_at || new Date().toISOString());
  const recordContext: QueueCryptoContext = {
    task_id: taskId,
    idempotency_key: String(context.idempotency_key || ''),
    created_at: createdAt,
  };
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  let ciphertext: ArrayBuffer;
  try {
    ciphertext = await crypto.subtle.encrypt(
      {
        name: 'AES-GCM',
        iv,
        additionalData: buildQueueAad(recordContext),
        tagLength: 128,
      },
      cachedKey,
      toBytes(encoder.encode(JSON.stringify(payload ?? null))),
    );
  } catch {
    throw new QueueIntegrityError('tampered', 'Could not encrypt the queue payload.');
  }

  return {
    task_id: taskId,
    idempotency_key: recordContext.idempotency_key || '',
    created_at: createdAt,
    crypto_meta: {
      alg: ALG,
      v: ENVELOPE_VERSION,
      iv_b64: bytesToBase64(iv),
      aad_version: AAD_VERSION,
    },
    ciphertext_b64: bytesToBase64(new Uint8Array(ciphertext)),
  };
}

/**
 * Decrypts a queue record. Throws QueueIntegrityError on any tamper, wrong AAD,
 * corrupted IV, or unavailable key - callers must quarantine, never execute.
 */
export async function decryptQueuePayload(record: EncryptedQueueRecord): Promise<unknown> {
  if (!cachedKey) {
    throw new QueueIntegrityError('no-key', 'Offline queue encryption key is not available in this session.');
  }
  const meta = record?.crypto_meta;
  if (
    !record ||
    typeof record.task_id !== 'string' ||
    !meta ||
    meta.alg !== ALG ||
    meta.v !== ENVELOPE_VERSION ||
    meta.aad_version !== AAD_VERSION ||
    typeof meta.iv_b64 !== 'string' ||
    typeof record.ciphertext_b64 !== 'string'
  ) {
    throw new QueueIntegrityError('malformed', 'Queue record is not a valid encrypted envelope.');
  }

  let iv: Uint8Array;
  let ciphertext: Uint8Array;
  try {
    iv = base64ToBytes(meta.iv_b64);
    ciphertext = base64ToBytes(record.ciphertext_b64);
  } catch {
    throw new QueueIntegrityError('malformed', 'Queue record contains invalid base64.');
  }
  if (iv.length !== IV_BYTES || ciphertext.length <= 16) {
    throw new QueueIntegrityError('malformed', 'Queue record IV or ciphertext has an invalid length.');
  }

  let plaintext: ArrayBuffer;
  try {
    plaintext = await crypto.subtle.decrypt(
      {
        name: 'AES-GCM',
        iv: toBytes(iv),
        additionalData: buildQueueAad({
          task_id: record.task_id,
          idempotency_key: record.idempotency_key,
          created_at: record.created_at,
        }),
        tagLength: 128,
      },
      cachedKey,
      toBytes(ciphertext),
    );
  } catch {
    throw new QueueIntegrityError(
      'tampered',
      'Queue record failed authentication (tampered ciphertext, IV, metadata or wrong session).',
    );
  }

  try {
    return JSON.parse(decoder.decode(plaintext));
  } catch {
    throw new QueueIntegrityError('malformed', 'Decrypted queue record is not valid JSON.');
  }
}
