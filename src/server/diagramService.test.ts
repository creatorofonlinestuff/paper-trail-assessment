import test from 'node:test';
import assert from 'node:assert/strict';
import { MemoryLruCache } from '../lib/diagram/diagramCache.ts';
import { diagramSpecSchema } from '../lib/diagram/diagramSpec.ts';
import { DiagramService, TokenBucket, hashDiagramSpec } from './diagramService.ts';

const VALID = { kind: 'bar_chart', title: 'Results', labels: ['A', 'B'], values: [2, 5] };

test('generates, hashes and caches diagrams', () => {
  const service = new DiagramService({ cache: new MemoryLruCache(10) });
  const first = service.generate(VALID);
  assert.equal(first.ok, true);
  assert.equal(first.cached, false);
  assert.match(first.hash!, /^[a-f0-9]{64}$/);

  const second = service.generate(VALID);
  assert.equal(second.ok, true);
  assert.equal(second.cached, true);
  assert.equal(second.svg, first.svg);

  assert.equal(service.stats().hits, 1);
  assert.equal(service.stats().misses, 1);
  assert.equal(hashDiagramSpec(diagramSpecSchema.parse(VALID)), first.hash);
});

test('invalid specs return structured issues and never throw', () => {
  const service = new DiagramService({ cache: new MemoryLruCache(5) });
  for (const bad of [null, {}, { kind: 'nope' }, { kind: 'bar_chart', values: ['x'] }, { kind: 'bar_chart', width: 99_999 }]) {
    const result = service.generate(bad);
    assert.equal(result.ok, false);
    assert.ok(Array.isArray(result.issues) && result.issues.length > 0);
  }
  assert.equal(service.stats().errors, 5);
});

test('batch generation isolates one bad question from the rest', async () => {
  const service = new DiagramService({ cache: new MemoryLruCache(20) });
  const batch = await service.generateBatch(
    [VALID, { kind: 'nope' }, { kind: 'line_chart', values: [1, 2, 3] }, VALID],
    { concurrency: 2 },
  );
  assert.equal(batch.results.length, 4);
  assert.equal(batch.results.filter((result) => result.ok).length, 3);
  assert.equal(batch.results[1].ok, false);
  assert.equal(batch.results[3].cached, true);
  assert.equal(batch.ok, false);
  assert.ok(batch.elapsedMs >= 0);
});

test('batch size is capped', async () => {
  const service = new DiagramService({ cache: new MemoryLruCache(50) });
  const batch = await service.generateBatch(Array.from({ length: 50 }, () => VALID));
  assert.equal(batch.results.length, 20);
});

test('token bucket throttles then refills over time', () => {
  let now = 0;
  const bucket = new TokenBucket({ capacity: 2, refillPerSecond: 1, now: () => now });
  assert.equal(bucket.tryConsume(), true);
  assert.equal(bucket.tryConsume(), true);
  assert.equal(bucket.tryConsume(), false);
  now = 1500;
  assert.equal(bucket.available(), 1.5);
  assert.equal(bucket.tryConsume(), true);
  assert.equal(bucket.tryConsume(), false);
});
