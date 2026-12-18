/**
 * Master key derivation (server-only).
 *
 * Secrets are loaded from the environment - never hardcoded. HKDF-SHA-256
 * expands a master secret into purpose-bound 256-bit keys, so a key for
 * "exam-bundle" can never be replayed as a key for "seb-config".
 */

import crypto from 'node:crypto';

export const MIN_MASTER_SECRET_CHARS = 32;

/** Environment variables that may hold the master secret, in priority order. */
export const MASTER_SECRET_ENV_NAMES = [
  'PAPERTRAIL_MASTER_KEY',
  'MASTER_KEY',
  'SESSION_SECRET',
] as const;

export function loadMasterSecret(env: NodeJS.ProcessEnv = process.env): Buffer {
  for (const name of MASTER_SECRET_ENV_NAMES) {
    const value = String(env[name] || '').trim();
    if (value.length >= MIN_MASTER_SECRET_CHARS) return Buffer.from(value, 'utf8');
  }
  throw new Error(
    `No master secret configured. Set ${MASTER_SECRET_ENV_NAMES[0]} (at least ${MIN_MASTER_SECRET_CHARS} characters) in the environment.`,
  );
}

export interface DeriveKeyOptions {
  salt?: Buffer | string;
  info?: string;
  length?: number;
}

/** HKDF-SHA-256: derive a 256-bit key from arbitrary secret material. */
export function deriveKey256(secret: Buffer | string, options: DeriveKeyOptions = {}): Buffer {
  const ikm = Buffer.isBuffer(secret) ? secret : Buffer.from(String(secret), 'utf8');
  if (ikm.length === 0) throw new Error('Key derivation requires non-empty secret material.');
  const length = options.length ?? 32;
  if (!Number.isInteger(length) || length < 16 || length > 64) {
    throw new Error('Derived key length must be between 16 and 64 bytes.');
  }
  const salt = Buffer.isBuffer(options.salt)
    ? options.salt
    : Buffer.from(String(options.salt ?? 'papertrail-hkdf-salt'), 'utf8');
  const info = Buffer.from(String(options.info ?? 'papertrail.general.v1'), 'utf8');
  return Buffer.from(crypto.hkdfSync('sha256', ikm, salt, info, length));
}

/** Purpose-bound key from the environment master secret. */
export function deriveKeyFromEnv(info: string, salt?: Buffer | string): Buffer {
  return deriveKey256(loadMasterSecret(), { info, salt });
}

/** Per-exam key: same master, different purpose and exam id produce unrelated keys. */
export function deriveExamKey(examId: string, purpose: string, salt?: Buffer | string): Buffer {
  const cleanId = String(examId || '').trim();
  if (!cleanId) throw new Error('An exam id is required to derive an exam key.');
  return deriveKeyFromEnv(`papertrail.exam.v1:${purpose}:${cleanId}`, salt ?? `exam:${cleanId}`);
}
