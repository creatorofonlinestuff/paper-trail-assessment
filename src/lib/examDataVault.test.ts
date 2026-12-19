import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ExamDataVaultError,
  getOrCreateDeviceVaultSecret,
  openExamData,
  sealExamData,
  type SealedExamData,
} from './examDataVault.ts';

const SECRET = 'device-secret-for-exam-vault-0123456789';

function flipBase64Byte(text: string, index = 0): string {
  const bytes = Buffer.from(text, 'base64');
  bytes[index] ^= 0xff;
  return bytes.toString('base64');
}

test('exam data round-trips through AES-256-GCM with HKDF key derivation', async () => {
  const payload = { attemptId: 'attempt_1', answers: { q1: 'secret answer' }, note: 'revision' };
  const sealed = await sealExamData(payload, { secret: SECRET, aad: 'attempt:attempt_1' });
  assert.equal(sealed.v, 1);
  assert.equal(sealed.alg, 'AES-256-GCM');
  assert.equal(sealed.kdf, 'HKDF-SHA-256');
  assert.equal(Buffer.from(sealed.iv_b64, 'base64').length, 12);
  assert.equal(Buffer.from(sealed.salt_b64, 'base64').length, 16);
  assert.equal(Buffer.from(sealed.ciphertext_b64, 'base64').toString('utf8').includes('secret answer'), false);
  assert.deepEqual(await openExamData(sealed, { secret: SECRET, aad: 'attempt:attempt_1' }), payload);
});

test('each seal uses a fresh salt and IV', async () => {
  const first = await sealExamData({ value: 1 }, { secret: SECRET });
  const second = await sealExamData({ value: 1 }, { secret: SECRET });
  assert.notEqual(first.salt_b64, second.salt_b64);
  assert.notEqual(first.iv_b64, second.iv_b64);
  assert.notEqual(first.ciphertext_b64, second.ciphertext_b64);
});

test('a wrong secret cannot open the envelope', async () => {
  const sealed = await sealExamData({ secret: 'grade-key' }, { secret: SECRET });
  await assert.rejects(openExamData(sealed, { secret: 'wrong-secret' }), (error: unknown) => {
    assert.ok(error instanceof ExamDataVaultError);
    assert.equal(error.code, 'tampered');
    return true;
  });
});

test('flipping ciphertext, IV or salt bytes fails authentication', async () => {
  const sealed = await sealExamData({ answer: 'locked' }, { secret: SECRET });
  const ciphertextTamper: SealedExamData = { ...sealed, ciphertext_b64: flipBase64Byte(sealed.ciphertext_b64, 2) };
  const ivTamper: SealedExamData = { ...sealed, iv_b64: flipBase64Byte(sealed.iv_b64, 1) };
  const saltTamper: SealedExamData = { ...sealed, salt_b64: flipBase64Byte(sealed.salt_b64, 1) };
  await assert.rejects(openExamData(ciphertextTamper, { secret: SECRET }), /authentication/i);
  await assert.rejects(openExamData(ivTamper, { secret: SECRET }), /authentication/i);
  await assert.rejects(openExamData(saltTamper, { secret: SECRET }), /authentication/i);
});

test('the AAD context binds sealed data to one attempt', async () => {
  const sealed = await sealExamData({ answer: 'attempt-bound' }, { secret: SECRET, aad: 'attempt:A' });
  await assert.rejects(openExamData(sealed, { secret: SECRET, aad: 'attempt:B' }), /different context/i);
});

test('malformed envelopes and missing secrets are rejected', async () => {
  await assert.rejects(
    openExamData({ v: 2 } as unknown as SealedExamData, { secret: SECRET }),
    (error: unknown) => error instanceof ExamDataVaultError && error.code === 'malformed',
  );
  await assert.rejects(sealExamData({}, { secret: '' }), (error: unknown) => {
    return error instanceof ExamDataVaultError && error.code === 'no-key';
  });
});

test('the device vault secret is random once and then reused from storage', () => {
  const store = new Map<string, string>();
  const storage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
  };
  const first = getOrCreateDeviceVaultSecret(storage);
  const second = getOrCreateDeviceVaultSecret(storage);
  assert.equal(first, second);
  assert.equal(Buffer.from(first, 'base64').length, 32);
  assert.equal(store.size, 1);
});
