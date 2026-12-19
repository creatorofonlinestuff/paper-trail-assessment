import test from 'node:test';
import assert from 'node:assert/strict';
import {
  VaultError,
  getOrCreateVaultKey,
  loadSealed,
  openJson,
  saveSealed,
  sealJson,
} from './vault.js';

const SECRET = 'lockdown-web-vault-secret-0123456789';

function flipBase64Byte(text, index = 0) {
  const bytes = Buffer.from(text, 'base64');
  bytes[index] ^= 0xff;
  return bytes.toString('base64');
}

function memoryStorage() {
  const map = new Map();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => void map.set(key, value),
    removeItem: (key) => void map.delete(key),
    map,
  };
}

test('lockdown web vault round-trips JSON through AES-256-GCM', async () => {
  const payload = { answers: { q1: 'secret' }, focusLosses: 2 };
  const sealed = await sealJson(payload, SECRET, 'session:1');
  assert.equal(sealed.alg, 'AES-256-GCM');
  assert.equal(sealed.kdf, 'HKDF-SHA-256');
  assert.equal(Buffer.from(sealed.iv_b64, 'base64').length, 12);
  assert.deepEqual(await openJson(sealed, SECRET, 'session:1'), payload);
});

test('fresh salt and IV per seal', async () => {
  const first = await sealJson({ n: 1 }, SECRET);
  const second = await sealJson({ n: 1 }, SECRET);
  assert.notEqual(first.salt_b64, second.salt_b64);
  assert.notEqual(first.iv_b64, second.iv_b64);
  assert.notEqual(first.ciphertext_b64, second.ciphertext_b64);
});

test('wrong key, tampered ciphertext and swapped AAD all fail', async () => {
  const sealed = await sealJson({ answer: 'locked' }, SECRET, 'attempt:A');
  await assert.rejects(openJson(sealed, 'wrong-secret', 'attempt:A'), (error) => {
    assert.ok(error instanceof VaultError);
    assert.equal(error.code, 'tampered');
    return true;
  });
  await assert.rejects(
    openJson({ ...sealed, ciphertext_b64: flipBase64Byte(sealed.ciphertext_b64, 1) }, SECRET, 'attempt:A'),
    /authentication/i,
  );
  await assert.rejects(openJson(sealed, SECRET, 'attempt:B'), /different context/i);
});

test('sealed storage helpers keep plaintext out of storage', async () => {
  const storage = memoryStorage();
  const secret = getOrCreateVaultKey(storage);
  assert.equal(secret, getOrCreateVaultKey(storage));

  await saveSealed(storage, 'answers', { q1: 'TOP-SECRET-ANSWER' }, secret);
  assert.equal(String(storage.getItem('answers')).includes('TOP-SECRET-ANSWER'), false);
  assert.deepEqual(await loadSealed(storage, 'answers', secret), { q1: 'TOP-SECRET-ANSWER' });

  storage.setItem('answers', '{"v":1,"alg":"AES-256-GCM","kdf":"HKDF-SHA-256","salt_b64":"AAAA","iv_b64":"AAAA","aad":"answers","ciphertext_b64":"AAAA"}');
  assert.equal(await loadSealed(storage, 'answers', secret), null);
  assert.equal(storage.getItem('answers'), null);
});
