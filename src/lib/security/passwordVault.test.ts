import test from 'node:test';
import assert from 'node:assert/strict';
import {
  VaultError,
  encryptVaultPayload,
  hashPassword,
  rotateVaultPassword,
  verifyPassword,
  decryptVaultPayload,
} from './passwordVault.ts';

const PAYLOAD = { paper: 'secret question text', answerKey: '42', rubric: ['A', 'B'] };

function flipBase64(text: string): string {
  const bytes = Buffer.from(text, 'base64');
  bytes[0] ^= 0xff;
  return bytes.toString('base64');
}

test('vault round-trips and rejects a wrong password with 403', () => {
  const envelope = encryptVaultPayload(PAYLOAD, 'correct horse', { aad: 'assessment:1', nowMs: 1000 });
  assert.equal(envelope.alg, 'AES-256-GCM');
  assert.equal(envelope.kdf, 'scrypt');
  assert.deepEqual(decryptVaultPayload(envelope, 'correct horse', { nowMs: 1000, aad: 'assessment:1' }), PAYLOAD);

  assert.throws(
    () => decryptVaultPayload(envelope, 'wrong password', { nowMs: 1000, aad: 'assessment:1' }),
    (error: unknown) => error instanceof VaultError && error.code === 'wrong-password' && error.statusCode === 403,
  );
  assert.throws(
    () => decryptVaultPayload(envelope, 'correct horse', { nowMs: 1000, aad: 'assessment:2' }),
    /different context/,
  );
});

test('every seal uses a unique IV and ciphertext', () => {
  const first = encryptVaultPayload(PAYLOAD, 'same password');
  const second = encryptVaultPayload(PAYLOAD, 'same password');
  assert.notEqual(first.ivB64, second.ivB64);
  assert.notEqual(first.ciphertextB64, second.ciphertextB64);
  assert.notEqual(first.kdfParams.saltB64, second.kdfParams.saltB64);
});

test('PBKDF2-SHA512 vaults round-trip too', () => {
  const envelope = encryptVaultPayload(PAYLOAD, 'pbkdf2 password', { kdf: 'pbkdf2-sha512' });
  assert.equal(envelope.kdf, 'pbkdf2-sha512');
  assert.deepEqual(decryptVaultPayload(envelope, 'pbkdf2 password'), PAYLOAD);
});

test('time-locked vaults refuse early and late unlocks', () => {
  const envelope = encryptVaultPayload(PAYLOAD, 'pw', { notBeforeMs: 5000, notAfterMs: 10_000, nowMs: 1000 });
  assert.throws(
    () => decryptVaultPayload(envelope, 'pw', { nowMs: 4000 }),
    (error: unknown) => error instanceof VaultError && error.code === 'locked' && error.statusCode === 423,
  );
  assert.throws(
    () => decryptVaultPayload(envelope, 'pw', { nowMs: 11_000 }),
    (error: unknown) => error instanceof VaultError && error.code === 'expired' && error.statusCode === 410,
  );
  assert.deepEqual(decryptVaultPayload(envelope, 'pw', { nowMs: 6000 }), PAYLOAD);
});

test('tampered ciphertext or schedule fails authentication', () => {
  const envelope = encryptVaultPayload(PAYLOAD, 'pw');
  assert.throws(
    () => decryptVaultPayload({ ...envelope, ciphertextB64: flipBase64(envelope.ciphertextB64) }, 'pw'),
    (error: unknown) => error instanceof VaultError && error.code === 'wrong-password',
  );
  assert.throws(
    () => decryptVaultPayload({ ...envelope, notBeforeMs: 12_345 }, 'pw'),
    (error: unknown) => error instanceof VaultError && error.statusCode === 403,
  );
  assert.throws(() => decryptVaultPayload({ v: 2 } as any, 'pw'), /malformed/i);
});

test('a vault can be re-keyed without losing its schedule', () => {
  const envelope = encryptVaultPayload(PAYLOAD, 'old password', { notBeforeMs: 100, aad: 'exam' });
  const rotated = rotateVaultPassword(envelope, 'old password', 'new password');
  assert.equal(rotated.notBeforeMs, 100);
  assert.equal(rotated.aad, 'exam');
  assert.deepEqual(decryptVaultPayload(rotated, 'new password'), PAYLOAD);
  assert.throws(() => decryptVaultPayload(rotated, 'old password'), /Wrong password/);
});

test('password verifiers store only salted PBKDF2 hashes', () => {
  const stored = hashPassword('teacher-secret', { iterations: 10_000 });
  assert.match(stored, /^pbkdf2-sha512\$10000\$[A-Za-z0-9+/=]+\$[A-Za-z0-9+/=]+$/);
  assert.equal(stored.includes('teacher-secret'), false);
  assert.equal(verifyPassword('teacher-secret', stored), true);
  assert.equal(verifyPassword('wrong', stored), false);
  assert.equal(verifyPassword('teacher-secret', 'garbage'), false);
  assert.notEqual(hashPassword('same', { iterations: 10_000 }), hashPassword('same', { iterations: 10_000 }));
});
