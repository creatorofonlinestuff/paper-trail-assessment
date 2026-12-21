import test from 'node:test';
import assert from 'node:assert/strict';
import { CountMinSketch, HyperLogLog, TDigest } from './streamingSketches';

function uniform(count: number): number[] {
  return Array.from({ length: count }, (_, index) => index % 10_000);
}

test('t-Digest tracks exact percentiles within tight error', () => {
  const digest = new TDigest({ compression: 200 });
  for (let value = 1; value <= 10_000; value += 1) digest.add(value);
  assert.equal(digest.count, 10_000);
  assert.ok(Math.abs(digest.quantile(0.5) - 5000) < 80, `median ${digest.quantile(0.5)}`);
  assert.ok(Math.abs(digest.percentile(95) - 9500) < 150, `p95 ${digest.percentile(95)}`);
  assert.ok(Math.abs(digest.percentile(99) - 9900) < 120, `p99 ${digest.percentile(99)}`);
  assert.equal(digest.quantile(0), 1);
  assert.equal(digest.quantile(1), 10_000);
  assert.ok(digest.cdf(5000) > 0.45 && digest.cdf(5000) < 0.55);
});

test('t-Digest serializes under 1 KB and round-trips', () => {
  const digest = new TDigest({ compression: 60 });
  for (const value of uniform(20_000)) digest.add(value);
  const wire = digest.serialize();
  assert.ok(wire.length < 1024, `payload ${wire.length}`);
  const restored = TDigest.deserialize(wire);
  assert.equal(restored.count, digest.count);
  assert.ok(Math.abs(restored.quantile(0.9) - digest.quantile(0.9)) < 1e-3);
  assert.throws(() => TDigest.deserialize('nope'), /t-digest/);
});

test('t-Digest merges two cohorts without losing mass', () => {
  const left = new TDigest({ compression: 120 });
  const right = new TDigest({ compression: 120 });
  for (let value = 1; value <= 5000; value += 1) left.add(value);
  for (let value = 5001; value <= 10_000; value += 1) right.add(value);
  left.merge(right);
  assert.equal(left.count, 10_000);
  assert.ok(Math.abs(left.quantile(0.5) - 5000) < 120);
});

test('Count-Min Sketch never under-counts and bounds its over-count', () => {
  const sketch = new CountMinSketch({ epsilon: 0.001, delta: 0.01, seed: 7 });
  const truth = new Map<string, number>();
  for (let index = 0; index < 20_000; index += 1) {
    const item = `q${index % 500}`;
    sketch.add(item);
    truth.set(item, (truth.get(item) || 0) + 1);
  }
  const bound = 0.001 * 20_000;
  for (const [item, count] of truth) {
    const estimate = sketch.estimate(item);
    assert.ok(estimate >= count, `${item}: ${estimate} < ${count}`);
    assert.ok(estimate <= count + bound, `${item}: ${estimate} > ${count} + ${bound}`);
  }
  assert.equal(sketch.estimate('never-seen'), 0);
  assert.equal(sketch.observed, 20_000);
});

test('Count-Min Sketch serializes, merges and supports conservative updates', () => {
  const sketch = new CountMinSketch({ width: 256, depth: 4, seed: 3 });
  sketch.add('a', 3).add('b', 1);
  const restored = CountMinSketch.deserialize(sketch.serialize());
  assert.equal(restored.estimate('a'), sketch.estimate('a'));
  assert.equal(restored.estimate('b'), 1);
  const other = new CountMinSketch({ width: 256, depth: 4, seed: 3 });
  other.add('a', 2);
  restored.merge(other);
  assert.ok(restored.estimate('a') >= 5);
  assert.throws(() => restored.merge(new CountMinSketch({ width: 64 })), /same shape/);

  const conservative = new CountMinSketch({ width: 128, depth: 3 });
  conservative.addConservative('x', 2);
  assert.ok(conservative.estimate('x') >= 2);
});

test('HyperLogLog estimates cardinality in under 1.5 KB', () => {
  const hll = new HyperLogLog(10);
  for (let index = 0; index < 50_000; index += 1) hll.add(`student-${index}`);
  const estimate = hll.estimate();
  assert.ok(Math.abs(estimate - 50_000) / 50_000 < 0.05, `estimate ${estimate}`);
  assert.ok(hll.byteLength() < 1536, `payload ${hll.byteLength()}`);

  for (let index = 0; index < 1000; index += 1) hll.add(`student-${index}`);
  assert.ok(Math.abs(hll.estimate() - estimate) / estimate < 0.03, 'duplicates must not inflate');
});

test('HyperLogLog merges and round-trips exactly', () => {
  const left = new HyperLogLog(10);
  const right = new HyperLogLog(10);
  for (let index = 0; index < 20_000; index += 1) left.add(`a-${index}`);
  for (let index = 0; index < 20_000; index += 1) right.add(`b-${index}`);
  const union = new HyperLogLog(10).merge(left).merge(right);
  assert.ok(Math.abs(union.estimate() - 40_000) / 40_000 < 0.06, `union ${union.estimate()}`);

  const restored = HyperLogLog.deserialize(left.serialize());
  assert.equal(restored.estimate(), left.estimate());
  assert.throws(() => left.merge(new HyperLogLog(8)), /same precision/);
  assert.throws(() => HyperLogLog.deserialize('bad'), /HyperLogLog/);
});
