import test from 'node:test';
import assert from 'node:assert/strict';
import {
  Pcg64,
  createPcg64,
  parseSeed,
  pcg64Output,
  seedFromString,
  seedToHex,
  seededPermutation,
} from './pcg64';

test('PCG64 is deterministic across repeated instantiations', () => {
  const first = Array.from({ length: 200 }, () => 0);
  const a = createPcg64('attempt-42', 7);
  const b = createPcg64('attempt-42', 7);
  for (let index = 0; index < first.length; index += 1) {
    assert.equal(a.nextUint64(), b.nextUint64(), `draw ${index} must match`);
  }
});

test('PCG64 streams are independent for distinct sequence ids', () => {
  const a = Array.from({ length: 100 }, () => 0);
  const left = createPcg64('same-seed', 1);
  const right = createPcg64('same-seed', 2);
  for (let index = 0; index < a.length; index += 1) {
    assert.notEqual(left.nextUint64(), right.nextUint64());
  }
});

test('PCG64 floats are uniform enough for item parameters', () => {
  const generator = createPcg64(2026);
  const deciles = new Array(10).fill(0);
  const draws = 50_000;
  let sum = 0;
  for (let index = 0; index < draws; index += 1) {
    const value = generator.next();
    assert.ok(value >= 0 && value < 1);
    sum += value;
    deciles[Math.min(9, Math.floor(value * 10))] += 1;
  }
  assert.ok(Math.abs(sum / draws - 0.5) < 0.01, `mean ${sum / draws}`);
  for (const count of deciles) {
    assert.ok(count / draws > 0.085 && count / draws < 0.115, `decile frequency ${count / draws}`);
  }
});

test('PCG64 nextInt is bounded and roughly uniform', () => {
  const generator = createPcg64('bounded');
  const counts = new Array(7).fill(0);
  for (let index = 0; index < 70_000; index += 1) {
    const value = generator.nextInt(7);
    assert.ok(Number.isInteger(value) && value >= 0 && value < 7);
    counts[value] += 1;
  }
  for (const count of counts) {
    assert.ok(count / 70_000 > 0.135 && count / 70_000 < 0.151, `bucket ${count}`);
  }
});

test('PCG64 shuffle is a permutation and snapshot resumes exactly', () => {
  const generator = createPcg64('shuffle-seed');
  const source = Array.from({ length: 50 }, (_, index) => `q${index}`);
  const shuffled = generator.shuffle(source);
  assert.equal(shuffled.length, source.length);
  assert.deepEqual([...shuffled].sort(), [...source].sort());

  const snapshot = generator.snapshot();
  const expected = Array.from({ length: 10 }, () => generator.nextUint64());
  const resumed = Pcg64.fromSnapshot(snapshot);
  for (const value of expected) assert.equal(resumed.nextUint64(), value);
});

test('seed parsing is stable for text, decimal and hex forms', () => {
  assert.equal(parseSeed('0x2a'), 42n);
  assert.equal(parseSeed('42'), 42n);
  assert.equal(parseSeed(42), 42n);
  assert.equal(parseSeed('attempt-42'), seedFromString('attempt-42'));
  assert.equal(seedToHex(0x2an), '0000000000000000000000000000002a');
  assert.equal(pcg64Output(0x1234n), pcg64Output(0x1234n));
  assert.notEqual(pcg64Output(1n), pcg64Output(2n));
});

test('seededPermutation is order-independent of caller copies', () => {
  const items = ['A', 'B', 'C', 'D', 'E'];
  assert.deepEqual(seededPermutation(items, 'seed', 'distractors'), seededPermutation(items, 'seed', 'distractors'));
  assert.notDeepEqual(seededPermutation(items, 'seed', 'distractors'), seededPermutation(items, 'seed', 'options'));
});
