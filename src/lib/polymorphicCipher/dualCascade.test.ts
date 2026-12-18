import test from 'node:test';
import assert from 'node:assert/strict';
import { chacha20poly1305 } from '@noble/ciphers/chacha.js';
import {
  MASTER_KEY_BYTES,
  SUBKEY_BYTES,
  deriveDualKeys,
  openPolymorphicPayload,
  sealPolymorphicPayload,
} from './hybridCipher';

const SESSION_KEY = new Uint8Array(32).fill(7);
const CONTEXT = 'attempt:dual-cascade-test';
const encoder = new TextEncoder();

const b64e = (bytes: Uint8Array) =>
  Buffer.from(bytes).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const b64d = (text: string) =>
  new Uint8Array(Buffer.from(text.replace(/-/g, '+').replace(/_/g, '/'), 'base64'));

async function hmacSha512(keyBytes: Uint8Array, message: string): Promise<Uint8Array> {
  const raw = new Uint8Array(keyBytes.byteLength);
  raw.set(keyBytes);
  const key = await crypto.subtle.importKey('raw', raw, { name: 'HMAC', hash: 'SHA-512' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(message)));
}

test('512-bit master material splits into independent 256-bit subkeys', async () => {
  const keys = await deriveDualKeys(SESSION_KEY);
  assert.equal(MASTER_KEY_BYTES, 64);
  assert.equal(keys.master.length, 64);
  assert.equal(keys.aesKey256.length, SUBKEY_BYTES);
  assert.equal(keys.chachaKey256.length, SUBKEY_BYTES);
  assert.equal(keys.chainKey.length, 32);
  assert.equal(keys.hmacKey.length, 32);

  assert.deepEqual(keys.aesKey256, keys.master.slice(0, 32));
  assert.deepEqual(keys.chachaKey256, keys.master.slice(32, 64));
  assert.notDeepEqual(keys.aesKey256, keys.chachaKey256);
  assert.notDeepEqual(keys.aesKey256, keys.chainKey);
  assert.notDeepEqual(keys.chachaKey256, keys.hmacKey);

  const repeat = await deriveDualKeys(SESSION_KEY);
  assert.deepEqual(keys.master, repeat.master);

  const other = await deriveDualKeys(new Uint8Array(32).fill(8));
  assert.notDeepEqual(keys.master, other.master);
  assert.notDeepEqual(keys.aesKey256, other.aesKey256);
  assert.notDeepEqual(keys.chachaKey256, other.chachaKey256);
});

test('dual cascade round-trips through both cipher layers', async () => {
  for (const text of ['', 'dual cascade', 'x'.repeat(5000)]) {
    const sealed = await sealPolymorphicPayload(text, SESSION_KEY, CONTEXT);
    assert.equal(sealed.split('.').length, 6);
    assert.equal(await openPolymorphicPayload(sealed, SESSION_KEY, CONTEXT), text);
  }
});

test('outer HMAC seal rejects tampering before any decryption', async () => {
  const parts = (await sealPolymorphicPayload('sealed', SESSION_KEY, CONTEXT)).split('.');
  const mac = b64d(parts[5]);
  mac[0] ^= 0x01;
  const tampered = [...parts.slice(0, 5), b64e(mac)].join('.');
  await assert.rejects(openPolymorphicPayload(tampered, SESSION_KEY, CONTEXT), /seal verification failed/i);
});

test('inner AES-GCM tag rejects a bit flip even when the outer layers are valid', async () => {
  const envelope = await sealPolymorphicPayload('inner-layer-secret', SESSION_KEY, CONTEXT);
  const parts = envelope.split('.');
  const headerSegment = `${parts[1]}.${parts[2]}`;
  const outerNonce = b64d(parts[3]);
  const keys = await deriveDualKeys(SESSION_KEY);
  const outerAad = `ptx2.outer|${headerSegment}|${CONTEXT}`;

  const inner = chacha20poly1305(keys.chachaKey256, outerNonce, encoder.encode(outerAad)).decrypt(
    b64d(parts[4]),
  );
  inner[12 + 5] ^= 0xff;
  const newOuterCt = chacha20poly1305(keys.chachaKey256, outerNonce, encoder.encode(outerAad)).encrypt(inner);
  const outerSegment = `${parts[3]}.${b64e(newOuterCt)}`;
  const mac = await hmacSha512(
    keys.hmacKey,
    `ptx2.seal|${headerSegment}|${outerSegment}|${CONTEXT}`,
  );
  const crafted = [parts[0], parts[1], parts[2], parts[3], b64e(newOuterCt), b64e(mac)].join('.');

  await assert.rejects(openPolymorphicPayload(crafted, SESSION_KEY, CONTEXT), /inner AES-256-GCM/i);
});

test('questions sealed with one context cannot be opened with another', async () => {
  const sealed = await sealPolymorphicPayload('question-1-answer-key', SESSION_KEY, 'question:q1');
  await assert.rejects(openPolymorphicPayload(sealed, SESSION_KEY, 'question:q2'), /seal verification failed/i);
  assert.equal(await openPolymorphicPayload(sealed, SESSION_KEY, 'question:q1'), 'question-1-answer-key');
});
