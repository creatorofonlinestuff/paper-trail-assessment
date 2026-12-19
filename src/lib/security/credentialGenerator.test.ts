import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PASSPHRASE_WORDS,
  generateExamPassword,
  generateJoinCode,
  generatePassphrase,
  generateStudentPinBatch,
  signJoinCode,
  verifyJoinCode,
} from './credentialGenerator.ts';

test('1000 exam passwords are unique, class-complete and avoid look-alikes', () => {
  const seen = new Set<string>();
  for (let index = 0; index < 1000; index += 1) {
    const result = generateExamPassword({ length: 20, excludeAmbiguous: true });
    assert.equal(result.password.length, 20);
    assert.match(result.password, /[A-Z]/);
    assert.match(result.password, /[a-z]/);
    assert.match(result.password, /\d/);
    assert.match(result.password, /[^A-Za-z0-9]/);
    assert.equal(/[0O1lI|`'"]/.test(result.password), false, result.password);
    assert.ok(result.entropyBits > 100, String(result.entropyBits));
    assert.equal(seen.has(result.password), false);
    seen.add(result.password);
  }
  assert.equal(seen.size, 1000);
});

test('password length clamps to 16-64 and entropy grows with length', () => {
  assert.equal(generateExamPassword({ length: 4 }).length, 16);
  assert.equal(generateExamPassword({ length: 999 }).length, 64);
  assert.ok(generateExamPassword({ length: 32 }).entropyBits > generateExamPassword({ length: 16 }).entropyBits);
  assert.equal(generateExamPassword({ length: 64 }).strength, 'unbreakable');
});

test('character classes can be turned off', () => {
  const lettersOnly = generateExamPassword({ includeNumbers: false, includeSymbols: false, length: 20 });
  assert.equal(/[0-9]/.test(lettersOnly.password), false);
  assert.equal(/[^A-Za-z]/.test(lettersOnly.password), false);
  assert.deepEqual(lettersOnly.characterClasses, ['uppercase', 'lowercase']);

  const noUpper = generateExamPassword({ includeUppercase: false, length: 20 });
  assert.equal(/[A-Z]/.test(noUpper.password), false);

  const lowerOnly = generateExamPassword({
    includeUppercase: false,
    includeNumbers: false,
    includeSymbols: false,
  });
  assert.equal(/^[a-z]+$/.test(lowerOnly.password), true);
});

test('1000 passphrases are unique and drawn from the word list', () => {
  const seen = new Set<string>();
  for (let index = 0; index < 1000; index += 1) {
    const result = generatePassphrase({ words: 5 });
    const parts = result.passphrase.split('-');
    assert.equal(parts.length, 6); // five words + injected number
    for (const word of parts.slice(0, 5)) assert.ok(PASSPHRASE_WORDS.includes(word), word);
    assert.match(parts[5], /^\d{2}$/);
    assert.ok(result.entropyBits > 40, String(result.entropyBits));
    assert.equal(seen.has(result.passphrase), false);
    seen.add(result.passphrase);
  }
  assert.equal(seen.size, 1000);
});

test('passphrase options choose count, separator and no number', () => {
  const result = generatePassphrase({ words: 4, separator: '.', injectNumber: false, capitalize: true });
  const parts = result.passphrase.split('.');
  assert.equal(parts.length, 4);
  assert.match(parts[0], /^[A-Z]/);
  assert.equal(/\d/.test(result.passphrase), false);
});

test('1000 join codes are unique and free of ambiguous characters', () => {
  const seen = new Set<string>();
  for (let index = 0; index < 1000; index += 1) {
    const code = generateJoinCode();
    assert.match(code, /^[A-HJ-NP-Z2-9-]+$/);
    assert.equal(/[0O1lI]/.test(code), false, code);
    assert.equal(seen.has(code), false);
    seen.add(code);
  }
  assert.equal(seen.size, 1000);
});

test('signed join codes verify, expire, reject reuse and forgery', () => {
  const signed = signJoinCode('PT-ABCD-EFGH', 'room-secret', { nowMs: 1000, expiresAtMs: 2000 });
  assert.equal(verifyJoinCode(signed.token, 'room-secret', { nowMs: 1500 }).ok, true);
  assert.equal(verifyJoinCode(signed.token, 'other-secret', { nowMs: 1500 }).ok, false);
  assert.equal(verifyJoinCode(signed.token, 'room-secret', { nowMs: 3000 }).reason, 'Code has expired.');
  assert.equal(verifyJoinCode(signed.token, 'room-secret', { nowMs: 1500, usedCodes: ['PT-ABCD-EFGH'] }).reason, 'Code was already used.');
  const [code, expiry] = signed.token.split('.');
  assert.equal(verifyJoinCode(`${code}.${expiry}.forged`, 'room-secret', { nowMs: 1500 }).ok, false);
  assert.equal(verifyJoinCode('garbage', 'room-secret').ok, false);
});

test('batch student PINs are collision-free and all verify', () => {
  const batch = generateStudentPinBatch({ count: 100, secret: 'batch-secret', nowMs: 1000 });
  assert.equal(batch.codes.length, 100);
  assert.equal(new Set(batch.codes.map((entry) => entry.code)).size, 100);
  for (const entry of batch.codes) {
    assert.equal(verifyJoinCode(entry.token, 'batch-secret', { nowMs: 1500 }).ok, true);
  }
});

test('batch PINs avoid codes that already exist', () => {
  const first = generateStudentPinBatch({ count: 5, secret: 's', nowMs: 1000 });
  const second = generateStudentPinBatch({
    count: 5,
    secret: 's',
    nowMs: 1000,
    existingCodes: first.codes.map((entry) => entry.code),
  });
  const all = new Set([...first.codes, ...second.codes].map((entry) => entry.code));
  assert.equal(all.size, 10);
});
