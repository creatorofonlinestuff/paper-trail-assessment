import test from 'node:test';
import assert from 'node:assert/strict';
import { examBundleAad, requestSessionToken, sealExamBundleForRequest } from './examBundleSeal';
import { deriveSessionEnvelopeKey } from '../lib/secureExamEnvelope';
import { openPolymorphicPayload } from '../lib/polymorphicCipher/hybridCipher';

function fakeReq(headers: Record<string, string>): any {
  return {
    headers,
    get(name: string) {
      return headers[name.toLowerCase()];
    },
  };
}

const TOKEN = 'pt_test_token_1234567890abcdef';

test('seals an exam bundle for a client that advertises AES-GCM support', async () => {
  const req = fakeReq({
    authorization: `Bearer ${TOKEN}`,
    'x-papertrail-content-seal': 'aes-gcm-v1',
  });
  assert.equal(requestSessionToken(req), TOKEN);

  const payload = {
    attempt: { id: 'attempt-1' },
    questions: [{ id: 'q1', prompt: 'SECRET_PROMPT' }],
    server_now: '2026-01-01T00:00:00.000Z',
  };
  const sealed = await sealExamBundleForRequest(req, 'attempt-1', payload);
  assert.ok(sealed);
  assert.equal(sealed!.sealed, true);
  assert.equal(sealed!.envelope.startsWith('ptx1.'), true);
  assert.equal(sealed!.envelope.includes('SECRET_PROMPT'), false);

  const key = await deriveSessionEnvelopeKey(TOKEN, examBundleAad('attempt-1'));
  const opened = JSON.parse(
    await openPolymorphicPayload(sealed!.envelope, key, examBundleAad('attempt-1')),
  );
  assert.deepEqual(opened, payload);
});

test('does not seal without the capability header or a bearer token', async () => {
  const withoutCapability = fakeReq({ authorization: `Bearer ${TOKEN}` });
  assert.equal(await sealExamBundleForRequest(withoutCapability, 'attempt-1', { questions: [] }), null);

  const withoutToken = fakeReq({ 'x-papertrail-content-seal': 'aes-gcm-v1' });
  assert.equal(await sealExamBundleForRequest(withoutToken, 'attempt-1', { questions: [] }), null);
});

test('a sealed bundle cannot be opened for a different attempt', async () => {
  const req = fakeReq({
    authorization: `Bearer ${TOKEN}`,
    'x-papertrail-content-seal': 'aes-gcm-v1',
  });
  const sealed = await sealExamBundleForRequest(req, 'attempt-1', { questions: [{ id: 'q1' }] });
  const wrongKey = await deriveSessionEnvelopeKey(TOKEN, examBundleAad('attempt-2'));
  await assert.rejects(
    openPolymorphicPayload(sealed!.envelope, wrongKey, examBundleAad('attempt-2')),
    /wrong key|context|tampered/i,
  );
});
