/**
 * Authenticated encryption for exam content.
 *
 * AES-256-GCM via WebCrypto (browser + Node 20+). Every envelope is bound to a
 * caller-supplied AAD string (e.g. `assessment:<id>` or `attempt:<id>`), so a
 * sealed answer key from one paper cannot be replayed into another.
 *
 * Envelope formats (base64url, no padding):
 *   ptk1.<iv>.<ciphertext+tag>              raw key material
 *   ptp1.<salt>.<iv>.<ciphertext+tag>       PBKDF2-SHA-256 passphrase
 *
 * The version prefix is authenticated indirectly by strict parsing: an attacker
 * cannot downgrade or swap envelope types without failing decryption.
 */

const KEY_ENVELOPE_PREFIX = 'ptk1';
const PASSPHRASE_ENVELOPE_PREFIX = 'ptp1';
const IV_BYTES = 12;
const SALT_BYTES = 16;
const TAG_BITS = 128;
const DEFAULT_AAD = 'papertrail.exam.content.v1';
const DEFAULT_PBKDF2_ITERATIONS = 210_000;
const MIN_PBKDF2_ITERATIONS = 100_000;
const MAX_ENVELOPE_CHARS = 8 * 1024 * 1024;
const VALID_KEY_LENGTHS = new Set([16, 24, 32]);

export type ExamEnvelopeErrorCode =
  | 'malformed'
  | 'unsupported-version'
  | 'invalid-key'
  | 'wrong-key-or-tampered'
  | 'too-large';

export class ExamEnvelopeError extends Error {
  code: ExamEnvelopeErrorCode;

  constructor(code: ExamEnvelopeErrorCode, message: string) {
    super(message);
    this.name = 'ExamEnvelopeError';
    this.code = code;
  }
}

function webCrypto(): Crypto {
  const value = globalThis.crypto;
  if (!value?.subtle) {
    throw new ExamEnvelopeError('malformed', 'WebCrypto is unavailable in this runtime.');
  }
  return value;
}

function encoder(): TextEncoder {
  return new TextEncoder();
}

/** Copy into a plain ArrayBuffer-backed view so WebCrypto's BufferSource accepts it. */
function copyBytes(value: Uint8Array): Uint8Array<ArrayBuffer> {
  const copy = new Uint8Array(value.byteLength);
  copy.set(value);
  return copy as Uint8Array<ArrayBuffer>;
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
  if (!/^[A-Za-z0-9_-]*$/.test(text)) {
    throw new ExamEnvelopeError('malformed', 'Envelope contains invalid base64url characters.');
  }
  const padded = text.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (text.length % 4)) % 4);
  let binary: string;
  try {
    binary = atob(padded);
  } catch {
    throw new ExamEnvelopeError('malformed', 'Envelope segment is not valid base64url.');
  }
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
  return out;
}

function assertKeyBytes(key: Uint8Array): void {
  if (!(key instanceof Uint8Array) || !VALID_KEY_LENGTHS.has(key.length)) {
    throw new ExamEnvelopeError(
      'invalid-key',
      'Exam envelope keys must be 16, 24, or 32 bytes (32 bytes / AES-256 recommended).',
    );
  }
}

function aadBytes(aad?: string): Uint8Array<ArrayBuffer> {
  return copyBytes(encoder().encode(aad == null ? DEFAULT_AAD : String(aad)));
}

export function generateEnvelopeKey(bytes = 32): Uint8Array {
  if (!Number.isInteger(bytes) || !VALID_KEY_LENGTHS.has(bytes)) {
    throw new ExamEnvelopeError('invalid-key', 'Key length must be 16, 24, or 32 bytes.');
  }
  const key = new Uint8Array(bytes);
  webCrypto().getRandomValues(key);
  return key;
}

export async function deriveEnvelopeKey(
  passphrase: string,
  salt: Uint8Array,
  iterations = DEFAULT_PBKDF2_ITERATIONS,
): Promise<Uint8Array> {
  if (typeof passphrase !== 'string' || passphrase.length === 0) {
    throw new ExamEnvelopeError('invalid-key', 'A non-empty passphrase is required.');
  }
  if (!(salt instanceof Uint8Array) || salt.length < 8) {
    throw new ExamEnvelopeError('invalid-key', 'A salt of at least 8 bytes is required.');
  }
  if (!Number.isInteger(iterations) || iterations < MIN_PBKDF2_ITERATIONS) {
    throw new ExamEnvelopeError('invalid-key', `PBKDF2 iterations must be at least ${MIN_PBKDF2_ITERATIONS}.`);
  }
  const cryptoApi = webCrypto();
  const baseKey = await cryptoApi.subtle.importKey(
    'raw',
    encoder().encode(passphrase),
    'PBKDF2',
    false,
    ['deriveBits'],
  );
  const bits = await cryptoApi.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: copyBytes(salt), iterations },
    baseKey,
    256,
  );
  return new Uint8Array(bits);
}

/**
 * Derive a per-request content key from an authenticated session credential.
 * The browser and the server both hold the same bearer token for the
 * lifetime of a request, so exam bundles can be sealed without an extra
 * key-exchange round trip. Tokens are high-entropy, so a single SHA-256
 * extraction is sufficient (no PBKDF2 stretching needed).
 */
export async function deriveSessionEnvelopeKey(
  sessionToken: string,
  context: string,
): Promise<Uint8Array> {
  const token = typeof sessionToken === 'string' ? sessionToken.trim() : '';
  if (token.length < 16) {
    throw new ExamEnvelopeError('invalid-key', 'A session token of at least 16 characters is required.');
  }
  const material = encoder().encode(`papertrail.exam.session.v1:${String(context || '')}:${token}`);
  const digest = await webCrypto().subtle.digest('SHA-256', copyBytes(material));
  return new Uint8Array(digest);
}

async function importAesKey(keyBytes: Uint8Array, usage: KeyUsage): Promise<CryptoKey> {
  assertKeyBytes(keyBytes);
  return webCrypto().subtle.importKey('raw', copyBytes(keyBytes), { name: 'AES-GCM' }, false, [usage]);
}

async function encryptWithKey(plaintext: string, keyBytes: Uint8Array, aad?: string): Promise<{ iv: Uint8Array; ciphertext: Uint8Array }> {
  const cryptoApi = webCrypto();
  const iv = new Uint8Array(IV_BYTES);
  cryptoApi.getRandomValues(iv);
  const key = await importAesKey(keyBytes, 'encrypt');
  const ciphertext = new Uint8Array(
    await cryptoApi.subtle.encrypt(
      { name: 'AES-GCM', iv: copyBytes(iv), additionalData: aadBytes(aad), tagLength: TAG_BITS },
      key,
      copyBytes(encoder().encode(String(plaintext))),
    ),
  );
  return { iv, ciphertext };
}

async function decryptWithKey(
  iv: Uint8Array,
  ciphertext: Uint8Array,
  keyBytes: Uint8Array,
  aad?: string,
): Promise<string> {
  if (iv.length !== IV_BYTES) {
    throw new ExamEnvelopeError('malformed', 'Envelope IV must be 12 bytes.');
  }
  if (ciphertext.length < TAG_BITS / 8) {
    throw new ExamEnvelopeError('malformed', 'Envelope ciphertext is shorter than its authentication tag.');
  }
  const key = await importAesKey(keyBytes, 'decrypt');
  try {
    const plaintext = await webCrypto().subtle.decrypt(
      { name: 'AES-GCM', iv: copyBytes(iv), additionalData: aadBytes(aad), tagLength: TAG_BITS },
      key,
      copyBytes(ciphertext),
    );
    return new TextDecoder().decode(plaintext);
  } catch {
    throw new ExamEnvelopeError(
      'wrong-key-or-tampered',
      'Could not decrypt exam content: wrong key, wrong context, or tampered envelope.',
    );
  }
}

function splitEnvelope(envelope: string): string[] {
  if (typeof envelope !== 'string' || envelope.length === 0) {
    throw new ExamEnvelopeError('malformed', 'Exam envelope must be a non-empty string.');
  }
  if (envelope.length > MAX_ENVELOPE_CHARS) {
    throw new ExamEnvelopeError('too-large', 'Exam envelope exceeds the supported size.');
  }
  const parts = envelope.trim().split('.');
  if (parts.some((part) => part.length === 0)) {
    throw new ExamEnvelopeError('malformed', 'Exam envelope has an empty segment.');
  }
  return parts;
}

export async function sealExamPayload(
  plaintext: string,
  keyBytes: Uint8Array,
  opts: { aad?: string } = {},
): Promise<string> {
  const { iv, ciphertext } = await encryptWithKey(plaintext, keyBytes, opts.aad);
  return [KEY_ENVELOPE_PREFIX, bytesToBase64Url(iv), bytesToBase64Url(ciphertext)].join('.');
}

export async function openExamPayload(
  envelope: string,
  keyBytes: Uint8Array,
  opts: { aad?: string } = {},
): Promise<string> {
  const parts = splitEnvelope(envelope);
  if (parts[0] !== KEY_ENVELOPE_PREFIX) {
    if (parts[0] === PASSPHRASE_ENVELOPE_PREFIX) {
      throw new ExamEnvelopeError('malformed', 'This envelope needs a passphrase, not a raw key.');
    }
    throw new ExamEnvelopeError('unsupported-version', `Unsupported exam envelope version "${parts[0]}".`);
  }
  if (parts.length !== 3) {
    throw new ExamEnvelopeError('malformed', 'Key envelope must have exactly 3 segments.');
  }
  return decryptWithKey(base64UrlToBytes(parts[1]), base64UrlToBytes(parts[2]), keyBytes, opts.aad);
}

export async function sealExamPayloadWithPassphrase(
  plaintext: string,
  passphrase: string,
  opts: { aad?: string; salt?: Uint8Array; iterations?: number } = {},
): Promise<string> {
  const salt = opts.salt ? new Uint8Array(opts.salt) : new Uint8Array(SALT_BYTES);
  if (!opts.salt) webCrypto().getRandomValues(salt);
  if (salt.length < 8) {
    throw new ExamEnvelopeError('invalid-key', 'A salt of at least 8 bytes is required.');
  }
  const keyBytes = await deriveEnvelopeKey(passphrase, salt, opts.iterations);
  const { iv, ciphertext } = await encryptWithKey(plaintext, keyBytes, opts.aad);
  return [
    PASSPHRASE_ENVELOPE_PREFIX,
    bytesToBase64Url(salt),
    bytesToBase64Url(iv),
    bytesToBase64Url(ciphertext),
  ].join('.');
}

export async function openExamPayloadWithPassphrase(
  envelope: string,
  passphrase: string,
  opts: { aad?: string; iterations?: number } = {},
): Promise<string> {
  const parts = splitEnvelope(envelope);
  if (parts[0] !== PASSPHRASE_ENVELOPE_PREFIX) {
    if (parts[0] === KEY_ENVELOPE_PREFIX) {
      throw new ExamEnvelopeError('malformed', 'This envelope needs a raw key, not a passphrase.');
    }
    throw new ExamEnvelopeError('unsupported-version', `Unsupported exam envelope version "${parts[0]}".`);
  }
  if (parts.length !== 4) {
    throw new ExamEnvelopeError('malformed', 'Passphrase envelope must have exactly 4 segments.');
  }
  const salt = base64UrlToBytes(parts[1]);
  const keyBytes = await deriveEnvelopeKey(passphrase, salt, opts.iterations);
  return decryptWithKey(base64UrlToBytes(parts[2]), base64UrlToBytes(parts[3]), keyBytes, opts.aad);
}

export function isExamEnvelope(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  const prefix = value.split('.', 1)[0];
  return prefix === KEY_ENVELOPE_PREFIX || prefix === PASSPHRASE_ENVELOPE_PREFIX;
}

/** Stable short fingerprint for key rotation / ops dashboards (never reveals the key). */
export async function fingerprintExamKey(keyBytes: Uint8Array): Promise<string> {
  assertKeyBytes(keyBytes);
  const digest = new Uint8Array(await webCrypto().subtle.digest('SHA-256', copyBytes(keyBytes)));
  return Array.from(digest.subarray(0, 6))
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
}
