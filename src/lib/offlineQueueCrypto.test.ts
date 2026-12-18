import test from 'node:test';
import assert from 'node:assert/strict';
import {
  QueueIntegrityError,
  clearQueueEncryption,
  configureQueueEncryption,
  decryptQueuePayload,
  encryptQueuePayload,
  isQueueEncryptionConfigured,
  type EncryptedQueueRecord,
} from './offlineQueueCrypto';

const SECRET = 'session-secret-for-queue-encryption-1234567890';
const CONTEXT = {
  task_id: 'task_abc',
  idempotency_key: 'ai_grading:task_abc',
  created_at: '2026-01-01T00:00:00.000Z',
};

function flipBase64Byte(text: string, index = 0): string {
  const bytes = Buffer.from(text, 'base64');
  bytes[index] ^= 0xff;
  return bytes.toString('base64');
}

test('queue payloads round-trip through AES-256-GCM', async () => {
  await configureQueueEncryption(SECRET);
  const payload = {
    task_id: 'task_abc',
    type: 'ai_grading',
    body: { model: 'gpt-4.1', prompt: 'SECRET_PROMPT', answer: 'SECRET_ANSWER' },
  };
  const record = await encryptQueuePayload(payload, CONTEXT);
  assert.equal(record.crypto_meta.alg, 'AES-256-GCM');
  assert.equal(record.crypto_meta.v, 1);
  assert.equal(record.crypto_meta.aad_version, 1);
  assert.equal(Buffer.from(record.crypto_meta.iv_b64, 'base64').length, 12);
  assert.deepEqual(await decryptQueuePayload(record), payload);
});

test('flipping one ciphertext byte or one IV byte fails authentication', async () => {
  await configureQueueEncryption(SECRET);
  const record = await encryptQueuePayload({ body: 'secret' }, CONTEXT);

  const tamperedCiphertext: EncryptedQueueRecord = {
    ...record,
    ciphertext_b64: flipBase64Byte(record.ciphertext_b64, 3),
  };
  await assert.rejects(decryptQueuePayload(tamperedCiphertext), (error: unknown) => {
    assert.ok(error instanceof QueueIntegrityError);
    assert.equal((error as QueueIntegrityError).code, 'tampered');
    return true;
  });

  const tamperedIv: EncryptedQueueRecord = {
    ...record,
    crypto_meta: { ...record.crypto_meta, iv_b64: flipBase64Byte(record.crypto_meta.iv_b64) },
  };
  await assert.rejects(decryptQueuePayload(tamperedIv), /authentication/i);
});

test('AAD metadata cannot be swapped between records', async () => {
  await configureQueueEncryption(SECRET);
  const first = await encryptQueuePayload({ body: 'first' }, CONTEXT);
  const second = await encryptQueuePayload(
    { body: 'second' },
    { task_id: 'task_xyz', idempotency_key: 'other', created_at: CONTEXT.created_at },
  );

  const transplanted: EncryptedQueueRecord = {
    ...first,
    task_id: second.task_id,
    idempotency_key: second.idempotency_key,
  };
  await assert.rejects(decryptQueuePayload(transplanted), /authentication/i);
});

test('IVs are unique across 1,000 records', async () => {
  await configureQueueEncryption(SECRET);
  const seen = new Set<string>();
  for (let i = 0; i < 1000; i += 1) {
    const record = await encryptQueuePayload(
      { index: i },
      { task_id: `task_${i}`, idempotency_key: `idem_${i}`, created_at: CONTEXT.created_at },
    );
    assert.equal(seen.has(record.crypto_meta.iv_b64), false, `IV reuse at record ${i}`);
    seen.add(record.crypto_meta.iv_b64);
  }
  assert.equal(seen.size, 1000);
});

test('persisted records contain zero plaintext model, prompt or answer fields', async () => {
  await configureQueueEncryption(SECRET);
  const record = await encryptQueuePayload(
    { model: 'gpt-4.1', prompt: 'UNIQUE_PROMPT_SENTINEL', answer: 'UNIQUE_ANSWER_SENTINEL' },
    CONTEXT,
  );
  const serialized = JSON.stringify(record);
  for (const sentinel of ['gpt-4.1', 'UNIQUE_PROMPT_SENTINEL', 'UNIQUE_ANSWER_SENTINEL', 'prompt', 'answer']) {
    assert.equal(serialized.includes(sentinel), false, `envelope leaked "${sentinel}"`);
  }
  assert.deepEqual(Object.keys(record).sort(), [
    'ciphertext_b64',
    'created_at',
    'crypto_meta',
    'idempotency_key',
    'task_id',
  ]);
});

test('no key means no encryption, no decryption, and no plaintext fallback', async () => {
  clearQueueEncryption();
  assert.equal(isQueueEncryptionConfigured(), false);
  await assert.rejects(encryptQueuePayload({ secret: 1 }, CONTEXT), /key is not available/i);

  await configureQueueEncryption(SECRET);
  const record = await encryptQueuePayload({ secret: 1 }, CONTEXT);
  clearQueueEncryption();
  assert.equal(isQueueEncryptionConfigured(), false);
  await assert.rejects(decryptQueuePayload(record), /key is not available/i);
});

test('a different session secret cannot decrypt earlier records', async () => {
  await configureQueueEncryption(SECRET);
  const record = await encryptQueuePayload({ body: 'session-bound' }, CONTEXT);
  await configureQueueEncryption('another-session-secret-0987654321');
  await assert.rejects(decryptQueuePayload(record), /authentication/i);
  await configureQueueEncryption(SECRET);
  assert.deepEqual(await decryptQueuePayload(record), { body: 'session-bound' });
});
