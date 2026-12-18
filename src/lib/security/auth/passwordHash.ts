/**
 * Memory-hard password hashing (server-only).
 *
 * Uses Node's scrypt with OWASP-grade parameters (N=2^17, r=8, p=1), a fresh
 * 16-byte salt per hash, and a versioned self-describing format so parameters
 * can be raised later. Argon2id is preferred where a pure-WASM build is
 * available; this deployment targets Vercel/Node, where native Argon2 binaries
 * are fragile, so scrypt is the portable memory-hard choice.
 *
 * Never store plain-text passwords. Never log the password or the derived key.
 */

import crypto from 'node:crypto';

export const SCRYPT_PARAMS = Object.freeze({ N: 131072, r: 8, p: 1, keyLength: 32 });
export const SALT_BYTES = 16;
const MAX_PASSWORD_CHARS = 1024;
const HASH_PREFIX = '$ptscrypt$v=1$';

function scryptAsync(
  password: string | Buffer,
  salt: Buffer,
  keyLength: number,
  options: crypto.ScryptOptions,
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, keyLength, options, (error, derived) => {
      if (error) reject(error);
      else resolve(derived as Buffer);
    });
  });
}

function assertPassword(password: string): string {
  const value = String(password ?? '');
  if (value.length === 0) throw new Error('Password must not be empty.');
  if (value.length > MAX_PASSWORD_CHARS) throw new Error('Password is too long.');
  return value;
}

function maxmemFor(params: { N: number; r: number }): number {
  return 256 * 1024 * 1024 + params.N * params.r * 128;
}

export async function hashPassword(password: string): Promise<string> {
  const value = assertPassword(password);
  const salt = crypto.randomBytes(SALT_BYTES);
  const derived = await scryptAsync(value, salt, SCRYPT_PARAMS.keyLength, {
    N: SCRYPT_PARAMS.N,
    r: SCRYPT_PARAMS.r,
    p: SCRYPT_PARAMS.p,
    maxmem: maxmemFor(SCRYPT_PARAMS),
  });
  return `${HASH_PREFIX}N=${SCRYPT_PARAMS.N},r=${SCRYPT_PARAMS.r},p=${SCRYPT_PARAMS.p}$${salt.toString('base64url')}$${derived.toString('base64url')}`;
}

interface ParsedHash {
  params: { N: number; r: number; p: number };
  salt: Buffer;
  derived: Buffer;
  legacy: boolean;
}

function parseHash(encodedHash: string): ParsedHash | null {
  const value = String(encodedHash || '');
  if (value.startsWith(HASH_PREFIX)) {
    const rest = value.slice(HASH_PREFIX.length);
    const [paramText, saltText, derivedText] = rest.split('$');
    if (!paramText || !saltText || !derivedText) return null;
    const params: Record<string, number> = {};
    for (const part of paramText.split(',')) {
      const [name, raw] = part.split('=');
      const parsed = Number(raw);
      if (!name || !Number.isFinite(parsed) || parsed <= 0) return null;
      params[name] = parsed;
    }
    if (!params.N || !params.r || !params.p) return null;
    try {
      return {
        params: { N: params.N, r: params.r, p: params.p },
        salt: Buffer.from(saltText, 'base64url'),
        derived: Buffer.from(derivedText, 'base64url'),
        legacy: false,
      };
    } catch {
      return null;
    }
  }
  // Legacy format from the original implementation: "<saltHex>:<derivedHex>"
  if (value.includes(':')) {
    const [saltHex, derivedHex] = value.split(':');
    if (!/^[0-9a-f]+$/i.test(saltHex || '') || !/^[0-9a-f]+$/i.test(derivedHex || '')) return null;
    return {
      params: { N: 16384, r: 8, p: 1 },
      // The legacy implementation passed the hex STRING as the salt.
      salt: Buffer.from(saltHex, 'utf8'),
      derived: Buffer.from(derivedHex, 'hex'),
      legacy: true,
    };
  }
  return null;
}

export async function verifyPassword(
  password: string,
  storedHash: string | null | undefined,
): Promise<boolean> {
  const parsed = parseHash(String(storedHash || ''));
  if (!parsed || parsed.derived.length === 0) return false;
  const value = assertPassword(password);
  let candidate: Buffer;
  try {
    candidate = await scryptAsync(value, parsed.salt, parsed.derived.length, {
      N: parsed.params.N,
      r: parsed.params.r,
      p: parsed.params.p,
      maxmem: maxmemFor(parsed.params),
    });
  } catch {
    return false;
  }
  if (candidate.length !== parsed.derived.length) return false;
  return crypto.timingSafeEqual(candidate, parsed.derived);
}

/** True when the stored hash uses outdated parameters and should be upgraded on login. */
export function needsRehash(storedHash: string | null | undefined): boolean {
  const parsed = parseHash(String(storedHash || ''));
  if (!parsed) return false;
  return (
    parsed.legacy ||
    parsed.params.N < SCRYPT_PARAMS.N ||
    parsed.params.r < SCRYPT_PARAMS.r ||
    parsed.params.p < SCRYPT_PARAMS.p
  );
}

/**
 * Derive a raw 256-bit key from a password for AES-256 use. Callers must pass a
 * unique salt (stored alongside the ciphertext); one is generated otherwise.
 */
export async function deriveKey256(
  password: string,
  salt?: Buffer,
): Promise<{ key: Buffer; salt: Buffer }> {
  const value = assertPassword(password);
  const effectiveSalt = salt && salt.length >= SALT_BYTES ? Buffer.from(salt) : crypto.randomBytes(SALT_BYTES);
  const key = await scryptAsync(value, effectiveSalt, SCRYPT_PARAMS.keyLength, {
    N: SCRYPT_PARAMS.N,
    r: SCRYPT_PARAMS.r,
    p: SCRYPT_PARAMS.p,
    maxmem: maxmemFor(SCRYPT_PARAMS),
  });
  return { key, salt: effectiveSalt };
}
