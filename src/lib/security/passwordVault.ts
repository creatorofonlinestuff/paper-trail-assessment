/**
 * Encrypted assessment vault for papers, marking schemes and answer keys.
 *
 * AES-256-GCM with a unique 12-byte IV and 16-byte auth tag per seal. The key is
 * derived from the exam password with scrypt (default) or PBKDF2-SHA512. The
 * envelope header (including the unlock window) is bound as AAD, so tampering
 * with the schedule or the ciphertext fails authentication.
 *
 * Plaintext passwords are never stored: `hashPassword` keeps only a salted
 * PBKDF2-SHA512 verifier.
 */

import crypto from 'node:crypto';

export type VaultErrorCode = 'wrong-password' | 'locked' | 'expired' | 'tampered' | 'malformed';

export class VaultError extends Error {
  readonly code: VaultErrorCode;
  readonly statusCode: number;

  constructor(code: VaultErrorCode, message: string, statusCode: number) {
    super(message);
    this.name = 'VaultError';
    this.code = code;
    this.statusCode = statusCode;
  }
}

export type KdfAlgorithm = 'scrypt' | 'pbkdf2-sha512';

export interface KdfParams {
  saltB64: string;
  iterations?: number;
  N?: number;
  r?: number;
  p?: number;
}

export interface VaultEnvelope {
  v: 1;
  alg: 'AES-256-GCM';
  kdf: KdfAlgorithm;
  kdfParams: KdfParams;
  ivB64: string;
  tagB64: string;
  ciphertextB64: string;
  aad: string;
  createdAtMs: number;
  notBeforeMs: number;
  notAfterMs: number | null;
}

const KEY_BYTES = 32;
const IV_BYTES = 12;
const SALT_BYTES = 16;
const PBKDF2_ITERATIONS = 210_000;

function toB64(buffer: Buffer): string {
  return buffer.toString('base64');
}

function fromB64(text: string): Buffer {
  return Buffer.from(String(text), 'base64');
}

function deriveKey(password: string, kdf: KdfAlgorithm, params: KdfParams): Buffer {
  const salt = fromB64(params.saltB64);
  if (kdf === 'scrypt') {
    return crypto.scryptSync(password, salt, KEY_BYTES, {
      N: Math.max(1024, Number(params.N) || 16_384),
      r: Math.max(1, Number(params.r) || 8),
      p: Math.max(1, Number(params.p) || 1),
      maxmem: 128 * 1024 * 1024,
    });
  }
  return crypto.pbkdf2Sync(password, salt, Math.max(10_000, Number(params.iterations) || PBKDF2_ITERATIONS), KEY_BYTES, 'sha512');
}

function headerAad(envelope: Omit<VaultEnvelope, 'tagB64' | 'ciphertextB64'>): string {
  return [
    envelope.v,
    envelope.alg,
    envelope.kdf,
    envelope.kdfParams.saltB64,
    envelope.ivB64,
    envelope.aad,
    envelope.createdAtMs,
    envelope.notBeforeMs,
    envelope.notAfterMs ?? '',
  ].join('|');
}

export function encryptVaultPayload(
  payload: unknown,
  password: string,
  options: {
    kdf?: KdfAlgorithm;
    aad?: string;
    notBeforeMs?: number;
    notAfterMs?: number | null;
    nowMs?: number;
    salt?: Buffer;
    iv?: Buffer;
  } = {},
): VaultEnvelope {
  if (!password) throw new VaultError('malformed', 'A password is required to lock the vault.', 400);
  const kdf: KdfAlgorithm = options.kdf === 'pbkdf2-sha512' ? 'pbkdf2-sha512' : 'scrypt';
  const salt = options.salt ?? crypto.randomBytes(SALT_BYTES);
  const iv = options.iv ?? crypto.randomBytes(IV_BYTES);
  const nowMs = options.nowMs ?? Date.now();
  const kdfParams: KdfParams =
    kdf === 'scrypt' ? { saltB64: toB64(salt), N: 16_384, r: 8, p: 1 } : { saltB64: toB64(salt), iterations: PBKDF2_ITERATIONS };

  const header = {
    v: 1 as const,
    alg: 'AES-256-GCM' as const,
    kdf,
    kdfParams,
    ivB64: toB64(iv),
    aad: String(options.aad || ''),
    createdAtMs: nowMs,
    notBeforeMs: Math.max(0, Math.round(Number(options.notBeforeMs ?? 0))),
    notAfterMs: options.notAfterMs == null ? null : Math.max(0, Math.round(Number(options.notAfterMs))),
  };
  const key = deriveKey(password, kdf, kdfParams);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(headerAad(header), 'utf8'));
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(payload ?? null), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return { ...header, tagB64: toB64(tag), ciphertextB64: toB64(ciphertext) };
}

export function canDecryptNow(
  envelope: Pick<VaultEnvelope, 'notBeforeMs' | 'notAfterMs'>,
  nowMs = Date.now(),
): { allowed: boolean; reason: string } {
  if (Number(envelope.notBeforeMs) > nowMs) {
    return { allowed: false, reason: 'The vault is time-locked until the scheduled release.' };
  }
  if (envelope.notAfterMs != null && Number(envelope.notAfterMs) < nowMs) {
    return { allowed: false, reason: 'The vault release window has expired.' };
  }
  return { allowed: true, reason: 'The vault may be opened.' };
}

export function decryptVaultPayload<T = unknown>(
  envelope: VaultEnvelope,
  password: string,
  options: { nowMs?: number; aad?: string } = {},
): T {
  if (
    !envelope ||
    envelope.v !== 1 ||
    envelope.alg !== 'AES-256-GCM' ||
    !envelope.kdfParams?.saltB64 ||
    !envelope.ivB64 ||
    !envelope.tagB64 ||
    !envelope.ciphertextB64
  ) {
    throw new VaultError('malformed', 'The vault envelope is malformed.', 400);
  }
  if (!password) throw new VaultError('wrong-password', 'A password is required.', 403);

  const nowMs = options.nowMs ?? Date.now();
  const window = canDecryptNow(envelope, nowMs);
  if (!window.allowed) {
    throw new VaultError(window.reason.includes('expired') ? 'expired' : 'locked', window.reason, window.reason.includes('expired') ? 410 : 423);
  }
  if (options.aad != null && String(options.aad) !== String(envelope.aad)) {
    throw new VaultError('tampered', 'The vault was bound to a different context.', 409);
  }

  const key = deriveKey(password, envelope.kdf, envelope.kdfParams);
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, fromB64(envelope.ivB64));
    decipher.setAAD(Buffer.from(headerAad(envelope), 'utf8'));
    decipher.setAuthTag(fromB64(envelope.tagB64));
    const plaintext = Buffer.concat([decipher.update(fromB64(envelope.ciphertextB64)), decipher.final()]);
    return JSON.parse(plaintext.toString('utf8')) as T;
  } catch (error) {
    if (error instanceof VaultError) throw error;
    throw new VaultError('wrong-password', 'Wrong password, or the vault was tampered with.', 403);
  }
}

export function rotateVaultPassword(
  envelope: VaultEnvelope,
  oldPassword: string,
  newPassword: string,
  options: { nowMs?: number; kdf?: KdfAlgorithm } = {},
): VaultEnvelope {
  const payload = decryptVaultPayload(envelope, oldPassword, { nowMs: options.nowMs });
  return encryptVaultPayload(payload, newPassword, {
    kdf: options.kdf ?? envelope.kdf,
    aad: envelope.aad,
    notBeforeMs: envelope.notBeforeMs,
    notAfterMs: envelope.notAfterMs,
    nowMs: options.nowMs,
  });
}

/* ---------------- Password verifier (never stores plaintext) ---------------- */

export interface PasswordHashOptions {
  iterations?: number;
  salt?: Buffer;
}

/** Returns `pbkdf2-sha512$<iterations>$<salt b64>$<hash b64>`. */
export function hashPassword(password: string, options: PasswordHashOptions = {}): string {
  if (!password) throw new VaultError('malformed', 'A password is required.', 400);
  const iterations = Math.max(10_000, Number(options.iterations) || PBKDF2_ITERATIONS);
  const salt = options.salt ?? crypto.randomBytes(SALT_BYTES);
  const hash = crypto.pbkdf2Sync(password, salt, iterations, KEY_BYTES, 'sha512');
  return `pbkdf2-sha512$${iterations}$${toB64(salt)}$${toB64(hash)}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const parts = String(stored || '').split('$');
  if (parts.length !== 4 || parts[0] !== 'pbkdf2-sha512') return false;
  const iterations = Number(parts[1]);
  if (!Number.isFinite(iterations) || iterations < 1) return false;
  const salt = fromB64(parts[2]);
  const expected = fromB64(parts[3]);
  const actual = crypto.pbkdf2Sync(String(password || ''), salt, iterations, expected.length, 'sha512');
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}
