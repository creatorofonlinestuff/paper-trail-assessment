import test from 'node:test';
import assert from 'node:assert/strict';
import { openPolymorphicPayload, sealPolymorphicPayload } from './hybridCipher';

const KEY = new Uint8Array(32).fill(11);
const CONTEXT = 'attempt:red-team-1';

function decodeSegment(text: string): Buffer {
  return Buffer.from(text.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
}

function encodeSegment(bytes: Buffer): string {
  return bytes.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function tamperSegment(envelope: string, index: number, byteIndex: number): string {
  const parts = envelope.split('.');
  const bytes = decodeSegment(parts[index]);
  bytes[byteIndex] ^= 0xff;
  parts[index] = encodeSegment(bytes);
  return parts.join('.');
}

test('red team: chosen-plaintext correlation finds no plaintext or repeated ciphertext', async () => {
  const envelopes: string[] = [];
  for (let i = 0; i < 24; i += 1) {
    envelopes.push(await sealPolymorphicPayload(`chosen-plaintext-probe-${i}`, KEY, CONTEXT));
  }
  const payloads = envelopes.map((envelope) => envelope.split('.')[4]);
  const headers = envelopes.map((envelope) => envelope.split('.')[2]);

  assert.equal(new Set(payloads).size, payloads.length, 'payload ciphertexts must never repeat');
  assert.equal(new Set(headers).size, headers.length, 'header ciphertexts must never repeat');

  for (const envelope of envelopes) {
    assert.equal(envelope.includes('chosen-plaintext-probe'), false);
    assert.equal(envelope.startsWith('ptx2.'), true);
  }

  // Identical plaintext twice must still produce unrelated envelopes.
  const first = await sealPolymorphicPayload('same plaintext', KEY, CONTEXT);
  const second = await sealPolymorphicPayload('same plaintext', KEY, CONTEXT);
  const firstParts = first.split('.');
  const secondParts = second.split('.');
  for (const index of [1, 2, 3, 4]) {
    assert.notEqual(firstParts[index], secondParts[index], `segment ${index} must differ`);
  }
});

test('red team: nonce reuse detector scans every IV across many seals', async () => {
  const seen = new Set<string>();
  for (let i = 0; i < 120; i += 1) {
    const parts = (await sealPolymorphicPayload(`nonce-probe-${i}`, KEY, CONTEXT)).split('.');
    for (const iv of [parts[1], parts[3]]) {
      assert.equal(seen.has(iv), false, 'IV reuse detected');
      seen.add(iv);
    }
  }
  assert.equal(seen.size, 240);
});

test('red team: bit-flipping every header byte is rejected', async () => {
  const envelope = await sealPolymorphicPayload('tamper target', KEY, CONTEXT);
  const headerLength = decodeSegment(envelope.split('.')[2]).length;
  for (let index = 0; index < headerLength; index += 1) {
    const tampered = tamperSegment(envelope, 2, index);
    await assert.rejects(openPolymorphicPayload(tampered, KEY, CONTEXT), /tampered|wrong key|header/i);
  }
});

test('red team: bit-flipping payload and chaff bytes is rejected', async () => {
  const envelope = await sealPolymorphicPayload('tamper target', KEY, CONTEXT);
  const payloadLength = decodeSegment(envelope.split('.')[4]).length;
  const probes = new Set<number>([0, 1, 2, Math.floor(payloadLength / 2), payloadLength - 2, payloadLength - 1]);
  for (const index of probes) {
    const tampered = tamperSegment(envelope, 4, index);
    await assert.rejects(openPolymorphicPayload(tampered, KEY, CONTEXT), /tampered|wrong key/i);
  }
});

test('red team: AAD swapping and replay into another attempt is rejected', async () => {
  const envelope = await sealPolymorphicPayload('answer key A', KEY, 'attempt:A');
  await assert.rejects(openPolymorphicPayload(envelope, KEY, 'attempt:B'), /wrong key|context|tampered/i);
  assert.equal(await openPolymorphicPayload(envelope, KEY, 'attempt:A'), 'answer key A');

  const otherKey = new Uint8Array(32).fill(12);
  await assert.rejects(openPolymorphicPayload(envelope, otherKey, 'attempt:A'), /wrong key|tampered/i);
});

test('red team: truncation, extension and segment swaps are rejected', async () => {
  const envelope = await sealPolymorphicPayload('structure target', KEY, CONTEXT);
  const parts = envelope.split('.');

  await assert.rejects(openPolymorphicPayload(parts.slice(0, 4).join('.'), KEY, CONTEXT), /malformed/i);
  await assert.rejects(openPolymorphicPayload(`${envelope}.AAAA`, KEY, CONTEXT), /malformed/i);
  await assert.rejects(
    openPolymorphicPayload([parts[0], parts[3], parts[2], parts[1], parts[4], parts[5]].join('.'), KEY, CONTEXT),
    /tampered|wrong key|malformed/i,
  );
  await assert.rejects(openPolymorphicPayload('ptx0.a.b.c.d', KEY, CONTEXT), /malformed/i);
});

test('red team: padding oracle style length probing does not leak the payload length', async () => {
  const tinyLengths = new Set<number>();
  for (let i = 0; i < 40; i += 1) {
    const envelope = await sealPolymorphicPayload('x', KEY, CONTEXT);
    tinyLengths.add(decodeSegment(envelope.split('.')[4]).length);
  }
  // Exact payload length is hidden inside fixed 1 KiB buckets
  // (+12-byte inner IV + 16-byte GCM tag + 16-byte Poly1305 tag).
  const envelopeOverhead = 44;
  for (const length of tinyLengths) {
    assert.ok(
      length === 1024 + envelopeOverhead || length === 2048 + envelopeOverhead,
      `unexpected bucket ${length}`,
    );
  }

  const longLength = decodeSegment((await sealPolymorphicPayload('x'.repeat(3000), KEY, CONTEXT)).split('.')[4]).length;
  assert.equal((longLength - envelopeOverhead) % 1024, 0);
  assert.ok(longLength > Math.max(...tinyLengths));
});

