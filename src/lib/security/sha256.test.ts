import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { sha256Hex } from './sha256';

test('matches the published SHA-256 vectors', () => {
  assert.equal(sha256Hex(''), 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  assert.equal(sha256Hex('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  assert.equal(
    sha256Hex('The quick brown fox jumps over the lazy dog'),
    'd7a8fbb307d7809469ca9abcb0082e4f8d5651e46d3cdb762d02d0bf37c9e592',
  );
});

test('matches node:crypto across block boundaries and multibyte text', () => {
  for (const input of ['a'.repeat(55), 'a'.repeat(56), 'a'.repeat(64), 'a'.repeat(1_000), 'héllo 🌊 世界']) {
    const expected = crypto.createHash('sha256').update(input, 'utf8').digest('hex');
    assert.equal(sha256Hex(input), expected);
  }
});

test('accepts raw bytes', () => {
  const bytes = Uint8Array.from([0, 1, 2, 250, 255]);
  assert.equal(
    sha256Hex(bytes),
    crypto.createHash('sha256').update(Buffer.from(bytes)).digest('hex'),
  );
});
