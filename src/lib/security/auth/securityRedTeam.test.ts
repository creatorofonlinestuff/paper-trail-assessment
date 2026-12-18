import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  COMMON_PASSWORDS,
  MIN_PASSWORD_LENGTH,
  analyzePassword,
  validatePassword,
} from './passwordPolicy';
import {
  deriveKey256,
  hashPassword,
  needsRehash,
  verifyPassword,
} from './passwordHash';
import { LoginGuard } from './loginGuard';
import {
  MASTER_SECRET_ENV_NAMES,
  deriveExamKey,
  deriveKey256 as deriveKey256Hkdf,
  loadMasterSecret,
} from './keyDerivation';

const STRONG_PASSWORD = 'vN7$kQ2m!xR9pL4z';

/* ------------------------------ Policy attacks ----------------------------- */

test('policy: rejects short, common, leetspeak, repetitive and sequential passwords', () => {
  const attacks = [
    'short1!A',
    'password123',
    'P@ssw0rd1234',
    'letmein123456',
    'aaaaaaaaaaaaaa',
    'abcabcabcabcabc',
    'abcdefghijklmnop',
    '123456789012345',
    'qwertyuiop1234',
    'student2026!',
  ];
  for (const attack of attacks) {
    const result = validatePassword(attack);
    assert.equal(result.ok, false, `expected rejection for "${attack}"`);
    assert.ok(result.analysis.feedback.length > 0);
  }
});

test('policy: accepts a strong, high-entropy password', () => {
  const result = validatePassword(STRONG_PASSWORD);
  assert.equal(result.ok, true, result.ok ? '' : result.error);
  assert.ok(['strong', 'excellent'].includes(result.analysis.strength));
});

test('policy: common-password list is normalized and non-empty', () => {
  assert.ok(COMMON_PASSWORDS.size >= 40);
  assert.equal(COMMON_PASSWORDS.has(' password'), false);
  assert.equal(MIN_PASSWORD_LENGTH, 12);
});

test('policy: personal information is rejected', () => {
  const result = validatePassword('Garvit-Sood-2026!', { displayName: 'Garvit Sood' });
  assert.equal(result.ok, false);
});

test('policy: longer and more diverse passwords score higher', () => {
  const weak = analyzePassword('aaaaaaaaaaaa');
  const stronger = analyzePassword('X7!kPz9#mQ2v');
  const best = analyzePassword('X7!kPz9#mQ2vL8$wR4');
  assert.ok(stronger.entropyBits > weak.entropyBits);
  assert.ok(best.entropyBits > stronger.entropyBits);
  assert.ok(stronger.score >= weak.score);
});

/* ------------------------------ Hash attacks ------------------------------- */

test('hash: encodes a versioned scrypt hash with a unique 16-byte salt and no plaintext', async () => {
  const first = await hashPassword(STRONG_PASSWORD);
  const second = await hashPassword(STRONG_PASSWORD);
  assert.match(first, /^\$ptscrypt\$v=1\$N=\d+,r=\d+,p=\d+\$/);
  assert.notEqual(first, second, 'salts must differ per hash');
  assert.equal(first.includes(STRONG_PASSWORD), false);
  assert.equal(first.includes('secret'), false);

  const salt = first.split('$')[4];
  assert.ok(Buffer.from(salt, 'base64url').length >= 16);
});

test('hash: verifies the correct password and rejects wrong or tampered hashes', async () => {
  const encoded = await hashPassword(STRONG_PASSWORD);
  assert.equal(await verifyPassword(STRONG_PASSWORD, encoded), true);
  assert.equal(await verifyPassword(`${STRONG_PASSWORD}x`, encoded), false);
  assert.equal(await verifyPassword(STRONG_PASSWORD, encoded.slice(0, -4) + 'AAAA'), false);
  assert.equal(await verifyPassword(STRONG_PASSWORD, ''), false);
  assert.equal(await verifyPassword(STRONG_PASSWORD, 'not-a-hash'), false);
});

test('hash: legacy scrypt hashes still verify and are flagged for upgrade', async () => {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(STRONG_PASSWORD, salt, 64).toString('hex');
  const legacy = `${salt}:${derived}`;
  assert.equal(await verifyPassword(STRONG_PASSWORD, legacy), true);
  assert.equal(await verifyPassword('wrong-password', legacy), false);
  assert.equal(needsRehash(legacy), true);
  assert.equal(needsRehash(await hashPassword(STRONG_PASSWORD)), false);
});

test('hash: derives 256-bit keys deterministically per salt', async () => {
  const salt = crypto.randomBytes(16);
  const first = await deriveKey256(STRONG_PASSWORD, salt);
  const second = await deriveKey256(STRONG_PASSWORD, salt);
  const otherSalt = await deriveKey256(STRONG_PASSWORD, crypto.randomBytes(16));
  assert.equal(first.key.length, 32);
  assert.deepEqual(first.key, second.key);
  assert.notDeepEqual(first.key, otherSalt.key);
});

/* ----------------------------- Rate limiter -------------------------------- */

test('guard: exponential cooldown then lockout, with expiry and reset', () => {
  let now = 1_000_000;
  const guard = new LoginGuard({
    freeAttempts: 3,
    baseDelayMs: 1000,
    maxDelayMs: 8000,
    lockoutAfter: 6,
    lockoutMs: 60_000,
    now: () => now,
  });
  const key = 'teacher@example.com|203.0.113.9';

  for (let i = 0; i < 3; i += 1) guard.recordFailure(key);
  assert.equal(guard.check(key).allowed, true, 'free attempts have no delay');

  guard.recordFailure(key);
  const firstDelay = guard.check(key);
  assert.equal(firstDelay.allowed, false);
  assert.ok(firstDelay.retryAfterMs > 0 && firstDelay.retryAfterMs <= 1000);

  now += 1000;
  guard.recordFailure(key);
  now += 1000;
  const secondDelay = guard.check(key);
  assert.equal(secondDelay.allowed, false);

  guard.recordFailure(key);
  const locked = guard.check(key);
  assert.equal(locked.locked, true);
  assert.ok(locked.retryAfterMs > 0);

  now += 61_000;
  assert.equal(guard.check(key).allowed, true, 'lockout expires');

  guard.recordSuccess(key);
  assert.equal(guard.check(key).failures, 0);
});

test('guard: keys are isolated and the entry map is bounded', () => {
  const guard = new LoginGuard({ maxEntries: 16, freeAttempts: 1, lockoutAfter: 2, now: () => 1 });
  guard.recordFailure('a');
  guard.recordFailure('a');
  assert.equal(guard.check('a').locked, true);
  assert.equal(guard.check('b').locked, false);
  for (let i = 0; i < 100; i += 1) guard.recordFailure(`flood-${i}`);
  assert.ok(guard.size <= 16);
});

/* ------------------------------ Key derivation ----------------------------- */

test('key derivation: deterministic, context-bound, and never hardcoded', () => {
  const secret = 'a'.repeat(40);
  const first = deriveKey256Hkdf(secret, { info: 'exam-bundle', salt: 'exam-1' });
  const second = deriveKey256Hkdf(secret, { info: 'exam-bundle', salt: 'exam-1' });
  const otherPurpose = deriveKey256Hkdf(secret, { info: 'seb-config', salt: 'exam-1' });
  const otherSalt = deriveKey256Hkdf(secret, { info: 'exam-bundle', salt: 'exam-2' });
  assert.equal(first.length, 32);
  assert.deepEqual(first, second);
  assert.notDeepEqual(first, otherPurpose);
  assert.notDeepEqual(first, otherSalt);
  assert.throws(() => deriveKey256Hkdf('', { info: 'x' }));
});

test('key derivation: master secret comes from env and fails closed', () => {
  const saved = { ...process.env };
  try {
    for (const name of MASTER_SECRET_ENV_NAMES) delete process.env[name];
    assert.throws(() => loadMasterSecret(), /master secret/i);
    process.env.PAPERTRAIL_MASTER_KEY = 'short';
    assert.throws(() => loadMasterSecret(), /master secret/i);
    process.env.PAPERTRAIL_MASTER_KEY = 'k'.repeat(48);
    assert.equal(loadMasterSecret().length, 48);
    assert.notDeepEqual(deriveExamKey('EXAM1', 'bundle'), deriveExamKey('EXAM2', 'bundle'));
    assert.notDeepEqual(deriveExamKey('EXAM1', 'bundle'), deriveExamKey('EXAM1', 'seb'));
  } finally {
    for (const key of Object.keys(process.env)) {
      if (!(key in saved)) delete process.env[key];
    }
    Object.assign(process.env, saved);
  }
});
