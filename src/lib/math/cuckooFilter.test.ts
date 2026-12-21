import test from 'node:test';
import assert from 'node:assert/strict';
import { CuckooFilter } from './cuckooFilter';

const ids = (count: number, prefix = 'question'): string[] =>
  Array.from({ length: count }, (_, index) => `${prefix}-${index.toString(36)}-${(index * 2654435761) % 999983}`);

test('Cuckoo filter has zero false negatives and a low false-positive rate', () => {
  const inserted = ids(3000);
  const filter = CuckooFilter.fromIds(inserted, { targetLoad: 0.8 });
  for (const id of inserted) assert.equal(filter.has(id), true, `missing ${id}`);

  const probes = ids(10_000, 'unseen');
  const falsePositives = probes.filter((id) => filter.has(id)).length;
  const rate = falsePositives / probes.length;
  assert.ok(rate < 0.01, `false positive rate ${rate}`);
  assert.ok(filter.loadFactor <= 0.85, `load ${filter.loadFactor}`);
});

test('Cuckoo filter deletion is correct and idempotent', () => {
  const inserted = ids(200, 'del');
  const filter = CuckooFilter.fromIds(inserted, { targetLoad: 0.5 });
  const before = filter.size;
  assert.equal(filter.delete(inserted[10]), true);
  assert.equal(filter.size, before - 1);
  assert.equal(filter.delete(inserted[10]), false);
  assert.equal(filter.delete('never-inserted'), false);
  assert.equal(filter.has(inserted[11]), true);
});

test('Cuckoo filter base64url serialization round-trips', () => {
  const inserted = ids(1500, 'wire');
  const filter = CuckooFilter.fromIds(inserted, { targetLoad: 0.8 });
  const wire = filter.serialize();
  assert.match(wire, /^[A-Za-z0-9_-]+$/);
  const restored = CuckooFilter.deserialize(wire);
  for (const id of inserted) assert.equal(restored.has(id), true, `lost ${id}`);
  assert.deepEqual(restored.stats(), filter.stats());
});

test('Cuckoo filter fits 4096 logical slots at 80% load in under 6 KB', () => {
  const filter = CuckooFilter.fromIds(ids(3276, 'kb'), { targetLoad: 0.8 });
  assert.equal(filter.capacity, 4096);
  assert.ok(filter.byteLength() < 6 * 1024, `bytes ${filter.byteLength()}`);
});

test('Cuckoo filter rejects corrupt wire payloads', () => {
  assert.throws(() => CuckooFilter.deserialize('not-a-filter'));
  const filter = CuckooFilter.fromIds(['a', 'b'], { targetLoad: 0.5 });
  const wire = filter.serialize();
  assert.throws(() => CuckooFilter.deserialize(`A${wire.slice(1)}`));
});
