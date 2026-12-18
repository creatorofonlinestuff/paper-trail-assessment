import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ExamEnvelopeError,
  deriveEnvelopeKey,
  deriveSessionEnvelopeKey,
  fingerprintExamKey,
  generateEnvelopeKey,
  isExamEnvelope,
  openExamPayload,
  openExamPayloadWithPassphrase,
  sealExamPayload,
  sealExamPayloadWithPassphrase,
} from './secureExamEnvelope';

const AAD = 'assessment:mock-2026-001';

function b64urlToBuffer(text: string): Buffer {
  return Buffer.from(text.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
}

function bufferToB64url(bytes: Buffer): string {
  return bytes.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function flipSegmentByte(envelope: string, segmentIndex: number, byteIndex = 0): string {
  const parts = envelope.split('.');
  const bytes = b64urlToBuffer(parts[segmentIndex]);
  bytes[byteIndex] = bytes[byteIndex] ^ 0xff;
  parts[segmentIndex] = bufferToB64url(bytes);
  return parts.join('.');
}

async function expectCode(promise: Promise<unknown>, code: string) {
  await assert.rejects(promise, (error: unknown) => {
    assert.ok(error instanceof ExamEnvelopeError, 'expected an ExamEnvelopeError');
    assert.equal(error.code, code);
    return true;
  });
}

test('raw-key roundtrip preserves unicode answer keys', async () => {
  const key = generateEnvelopeKey(32);
  const plaintext = '{"answerKey":"4 marks: ΔH = −92 kJ mol⁻¹ ✓","topic":"熱化学"}';
  const sealed = await sealExamPayload(plaintext, key, { aad: AAD });
  assert.equal(isExamEnvelope(sealed), true);
  assert.equal(await openExamPayload(sealed, key, { aad: AAD }), plaintext);
});

test('passphrase roundtrip derives a key and opens with the same context', async () => {
  const sealed = await sealExamPayloadWithPassphrase('markscheme', 'correct horse battery staple', {
    aad: AAD,
    iterations: 100_000,
  });
  assert.equal(await openExamPayloadWithPassphrase(sealed, 'correct horse battery staple', {
    aad: AAD,
    iterations: 100_000,
  }), 'markscheme');
});

test('attacker with the wrong key cannot decrypt', async () => {
  const key = generateEnvelopeKey(32);
  const attackerKey = generateEnvelopeKey(32);
  const sealed = await sealExamPayload('secret answer', key, { aad: AAD });
  await expectCode(openExamPayload(sealed, attackerKey, { aad: AAD }), 'wrong-key-or-tampered');
});

test('attacker with the wrong passphrase cannot decrypt', async () => {
  const sealed = await sealExamPayloadWithPassphrase('secret answer', 'right-pass', {
    aad: AAD,
    iterations: 100_000,
  });
  await expectCode(
    openExamPayloadWithPassphrase(sealed, 'wrong-pass', { aad: AAD, iterations: 100_000 }),
    'wrong-key-or-tampered',
  );
});

test('flipping one ciphertext byte is detected by the GCM tag', async () => {
  const key = generateEnvelopeKey(32);
  const sealed = await sealExamPayload('The answer is 42.', key, { aad: AAD });
  await expectCode(openExamPayload(flipSegmentByte(sealed, 2), key, { aad: AAD }), 'wrong-key-or-tampered');
});

test('flipping one IV byte is detected', async () => {
  const key = generateEnvelopeKey(32);
  const sealed = await sealExamPayload('The answer is 42.', key, { aad: AAD });
  await expectCode(openExamPayload(flipSegmentByte(sealed, 1), key, { aad: AAD }), 'wrong-key-or-tampered');
});

test('swapping IVs between two envelopes is detected', async () => {
  const key = generateEnvelopeKey(32);
  const first = await sealExamPayload('paper A', key, { aad: AAD });
  const second = await sealExamPayload('paper B', key, { aad: AAD });
  const firstParts = first.split('.');
  const secondParts = second.split('.');
  const frankenstein = [firstParts[0], secondParts[1], firstParts[2]].join('.');
  await expectCode(openExamPayload(frankenstein, key, { aad: AAD }), 'wrong-key-or-tampered');
});

test('a sealed key cannot be replayed into another assessment context', async () => {
  const key = generateEnvelopeKey(32);
  const sealedForPaperA = await sealExamPayload('answer key A', key, { aad: 'assessment:A' });
  await expectCode(openExamPayload(sealedForPaperA, key, { aad: 'assessment:B' }), 'wrong-key-or-tampered');
  assert.equal(await openExamPayload(sealedForPaperA, key, { aad: 'assessment:A' }), 'answer key A');
});

test('version downgrade or type confusion is rejected before decryption', async () => {
  const key = generateEnvelopeKey(32);
  const sealed = await sealExamPayload('payload', key, { aad: AAD });
  const parts = sealed.split('.');
  await expectCode(openExamPayload(['ptk0', parts[1], parts[2]].join('.'), key, { aad: AAD }), 'unsupported-version');

  const passphraseSealed = await sealExamPayloadWithPassphrase('payload', 'pw', { aad: AAD, iterations: 100_000 });
  const passParts = passphraseSealed.split('.');
  await expectCode(openExamPayload([passParts[0], passParts[2], passParts[3]].join('.'), key, { aad: AAD }), 'malformed');
});

test('malformed and truncated envelopes are rejected', async () => {
  const key = generateEnvelopeKey(32);
  await expectCode(openExamPayload('', key), 'malformed');
  await expectCode(openExamPayload('ptk1', key), 'malformed');
  await expectCode(openExamPayload('ptk1.abc', key), 'malformed');
  await expectCode(openExamPayload('ptk1.abc.def', key, { aad: AAD }), 'malformed');
  await expectCode(openExamPayload('ptk1..abc', key), 'malformed');
  await expectCode(openExamPayload('ptk1.!!!.abc', key), 'malformed');
});

test('IVs are never reused across seals with the same key', async () => {
  const key = generateEnvelopeKey(32);
  const seen = new Set<string>();
  for (let i = 0; i < 64; i += 1) {
    const sealed = await sealExamPayload(`payload-${i}`, key, { aad: AAD });
    const iv = sealed.split('.')[1];
    assert.equal(seen.has(iv), false, 'IV reuse detected');
    seen.add(iv);
  }
});

test('plaintext never appears in the envelope', async () => {
  const key = generateEnvelopeKey(32);
  const plaintext = 'UNIQUE_MARKSCHEME_SENTINEL_12345';
  const sealed = await sealExamPayload(plaintext, key, { aad: AAD });
  assert.equal(sealed.includes(plaintext), false);
  assert.equal(Buffer.from(sealed, 'utf8').includes(Buffer.from(plaintext, 'utf8')), false);
});

test('invalid key lengths are rejected for seal, open, and fingerprint', async () => {
  const badKey = new Uint8Array(20);
  await expectCode(sealExamPayload('payload', badKey), 'invalid-key');
  await expectCode(openExamPayload('ptk1.aaaaaaaaaaaaaaaa.aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', badKey), 'invalid-key');
  await expectCode(fingerprintExamKey(badKey), 'invalid-key');
});

test('weak passphrase derivation parameters are rejected', async () => {
  await expectCode(deriveEnvelopeKey('pw', new Uint8Array(16), 1000), 'invalid-key');
  await expectCode(deriveEnvelopeKey('', new Uint8Array(16)), 'invalid-key');
  await expectCode(deriveEnvelopeKey('pw', new Uint8Array(4)), 'invalid-key');
});

test('key fingerprints are stable, short, and differ between keys', async () => {
  const key = generateEnvelopeKey(32);
  assert.equal(await fingerprintExamKey(key), await fingerprintExamKey(new Uint8Array(key)));
  assert.match(await fingerprintExamKey(key), /^[0-9a-f]{12}$/);
  assert.notEqual(await fingerprintExamKey(key), await fingerprintExamKey(generateEnvelopeKey(32)));
});

test('session-derived keys are deterministic per token and attempt context', async () => {
  const token = 'pt_session_token_for_attempt_roundtrip_123456';
  const first = await deriveSessionEnvelopeKey(token, 'attempt:abc');
  const second = await deriveSessionEnvelopeKey(token, 'attempt:abc');
  const otherAttempt = await deriveSessionEnvelopeKey(token, 'attempt:xyz');
  const otherToken = await deriveSessionEnvelopeKey(`${token}x`, 'attempt:abc');
  assert.deepEqual(Array.from(first), Array.from(second));
  assert.notDeepEqual(Array.from(first), Array.from(otherAttempt));
  assert.notDeepEqual(Array.from(first), Array.from(otherToken));
  assert.equal(first.length, 32);
});

test('exam bundle sealed for a session only opens with the same token and attempt', async () => {
  const token = 'pt_session_token_for_attempt_roundtrip_123456';
  const aad = 'attempt:abc';
  const key = await deriveSessionEnvelopeKey(token, aad);
  const bundle = JSON.stringify({ questions: [{ id: 'q1', prompt: 'SECRET_PROMPT' }] });
  const sealed = await sealExamPayload(bundle, key, { aad });
  assert.equal(sealed.includes('SECRET_PROMPT'), false);

  const sameKey = await deriveSessionEnvelopeKey(token, aad);
  assert.equal(await openExamPayload(sealed, sameKey, { aad }), bundle);

  const wrongAttemptKey = await deriveSessionEnvelopeKey(token, 'attempt:xyz');
  await expectCode(openExamPayload(sealed, wrongAttemptKey, { aad }), 'wrong-key-or-tampered');
  await expectCode(openExamPayload(sealed, sameKey, { aad: 'attempt:xyz' }), 'wrong-key-or-tampered');
});

test('short session tokens are rejected', async () => {
  await expectCode(deriveSessionEnvelopeKey('short', 'attempt:abc'), 'invalid-key');
  await expectCode(deriveSessionEnvelopeKey('', 'attempt:abc'), 'invalid-key');
});

test('empty payloads roundtrip while empty envelopes do not', async () => {
  const key = generateEnvelopeKey(32);
  const sealed = await sealExamPayload('', key, { aad: AAD });
  assert.equal(await openExamPayload(sealed, key, { aad: AAD }), '');
});
