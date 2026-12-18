import test from 'node:test';
import assert from 'node:assert/strict';
import { decodeSebFileBuffer, encryptSebConfigXml } from './sebHash';
import { generateSebConfigXml } from './sebUtils';

const START_URL = 'https://papertrail.example/?seb=1&code=TEA2026';

function sampleXml(): string {
  return generateSebConfigXml({
    title: 'Papertrail Encryption Test',
    startUrl: START_URL,
    quitPasswordHash: 'a'.repeat(64),
    quitUrl: 'https://papertrail.example/api/seb/quit',
    browserViewMode: 1,
  });
}

test('password-encrypted .seb configs decrypt back to the original plist', () => {
  const xml = sampleXml();
  const encrypted = encryptSebConfigXml(xml, 'correct horse battery staple');
  assert.equal(encrypted.subarray(0, 4).toString('ascii'), 'pswd');
  assert.equal(encrypted.includes(Buffer.from('<plist')), false);

  const decoded = decodeSebFileBuffer(encrypted, 'correct horse battery staple');
  assert.equal(decoded.ok, true);
  assert.equal(decoded.needsPassword, false);
  assert.equal(decoded.startUrl, START_URL);
});

test('encrypted .seb configs require the password before inspection', () => {
  const encrypted = encryptSebConfigXml(sampleXml(), 'exam-pass-2026');
  const withoutPassword = decodeSebFileBuffer(encrypted);
  assert.equal(withoutPassword.ok, false);
  assert.equal(withoutPassword.needsPassword, true);

  const wrongPassword = decodeSebFileBuffer(encrypted, 'not-the-password');
  assert.equal(wrongPassword.ok, false);
  assert.equal(wrongPassword.needsPassword, true);
});

test('encryption is randomized per export but never leaks the plist', () => {
  const xml = sampleXml();
  const first = encryptSebConfigXml(xml, 'same-password');
  const second = encryptSebConfigXml(xml, 'same-password');
  assert.notDeepEqual(first, second);
  assert.equal(first.includes(Buffer.from('startURL')), false);
});

test('invalid inputs are rejected', () => {
  assert.throws(() => encryptSebConfigXml(sampleXml(), ''), /password/i);
  assert.throws(() => encryptSebConfigXml('not a plist', 'password'), /plist/i);
});
