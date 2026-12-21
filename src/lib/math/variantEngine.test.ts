import test from 'node:test';
import assert from 'node:assert/strict';
import { VariantPlanner, diagramGeometrySeed } from './variantEngine';

const pool = Array.from({ length: 24 }, (_, index) => `item-${index}`);

function planner(overrides: Record<string, unknown> = {}) {
  return new VariantPlanner({ masterSeed: 'exam-2026', itemIds: pool, itemsPerVariant: 6, salt: 'paper-1', ...overrides });
}

test('variant plans are deterministic across independent planners', () => {
  const left = planner().plan('student-42');
  const right = planner().plan('student-42');
  assert.equal(left.seedHex, right.seedHex);
  assert.deepEqual(left.itemIds, right.itemIds);
  assert.deepEqual(left.diagramSeeds, right.diagramSeeds);
  assert.match(left.seedHex, /^[0-9a-f]{16}$/);
});

test('plans are returnable: the same student always gets the same variant', () => {
  const first = planner();
  const original = first.plan('student-7');
  assert.equal(first.plan('student-7'), original);
  assert.equal(first.size, 1);
});

test('different students receive distinct variants until the pool is exhausted', () => {
  const engine = planner();
  const signatures = new Set<string>();
  for (let index = 0; index < 50; index += 1) {
    const variant = engine.plan(`student-${index}`);
    assert.equal(variant.itemIds.length, 6);
    assert.equal(new Set(variant.itemIds).size, 6);
    assert.ok(!signatures.has(variant.signature), `duplicate signature at ${index}`);
    signatures.add(variant.signature);
  }
  assert.equal(engine.size, 50);
});

test('planner state serializes and restores without changing assignments', () => {
  const engine = planner();
  const before = ['a', 'b', 'c'].map((student) => engine.plan(student));
  const wire = engine.serialize();
  const restored = VariantPlanner.restore(wire, { itemIds: pool, itemsPerVariant: 6 });
  for (const variant of before) assert.deepEqual(restored.plan(variant.studentId), variant);
  assert.equal(restored.size, 3);
  assert.equal(restored.has(before[0].signature), true);
});

test('option order is a permutation per item and stable per seed', () => {
  const optionCounts = Object.fromEntries(pool.map((id) => [id, 4]));
  const variant = planner({ optionCounts }).plan('student-9');
  for (const id of variant.itemIds) {
    assert.deepEqual([...variant.optionOrder[id]].sort(), [0, 1, 2, 3]);
  }
  const again = planner({ optionCounts }).plan('student-9');
  assert.deepEqual(again.optionOrder, variant.optionOrder);
});

test('diagram geometry seeds are 64-bit hex and item-specific', () => {
  const variant = planner().plan('student-3');
  const seeds = Object.values(variant.diagramSeeds);
  assert.equal(new Set(seeds).size, seeds.length);
  for (const seed of seeds) assert.match(seed, /^[0-9a-f]{16}$/);
  assert.equal(diagramGeometrySeed(variant.seedHex, 'item-1'), diagramGeometrySeed(variant.seedHex, 'item-1'));
  assert.notEqual(diagramGeometrySeed(variant.seedHex, 'item-1'), diagramGeometrySeed(variant.seedHex, 'item-2'));
});

test('an exhausted pool reuses variants but stays deterministic', () => {
  const engine = new VariantPlanner({ masterSeed: 'tiny', itemIds: ['only'], itemsPerVariant: 1, maxAttempts: 4 });
  const first = engine.plan('a');
  const second = engine.plan('b');
  assert.equal(first.unique, true);
  assert.equal(second.unique, false);
  assert.equal(second.signature, first.signature);
  assert.equal(engine.plan('b').seedHex, second.seedHex);
});

test('release frees a variant and the planner rejects empty pools', () => {
  const engine = planner();
  const variant = engine.plan('student-x');
  assert.equal(engine.release('student-x'), true);
  assert.equal(engine.release('student-x'), false);
  assert.equal(engine.has(variant.signature), false);
  assert.equal(engine.plan('student-y').unique, true);
  assert.throws(() => new VariantPlanner({ masterSeed: 1, itemIds: [] }), /at least one item/);
});
