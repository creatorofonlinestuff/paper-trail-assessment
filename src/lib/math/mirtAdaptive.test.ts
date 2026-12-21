import test from 'node:test';
import assert from 'node:assert/strict';
import { mirtKlInformation, selectNextMirtItem, standardErrorOfMeasurement, testCharacteristicCurve } from './mirtAdaptive';
import type { MirtItem } from './mirtDiagnosis';

const items: MirtItem[] = [
  { id: 'recall', a: [1.1, 0.2], d: -0.4, c: 0.1 },
  { id: 'derivation', a: [0.3, 1.4], d: 0.2, c: 0.05 },
  { id: 'visual', a: [0.6, 0.6], d: 0, c: 0.15 },
];

test('KL is non-negative, zero for identical hypotheses and larger for sharper items', () => {
  const item = items[1];
  assert.equal(mirtKlInformation(item, [0, 0], [0, 0]), 0);
  assert.ok(mirtKlInformation(item, [0, 0], [1.5, 0]) > 0);
  assert.ok(mirtKlInformation(item, [0, 0], [-2, 1]) > 0);
  const flat: MirtItem = { id: 'flat', a: [0, 0], d: 0, c: 0 };
  assert.equal(mirtKlInformation(flat, [0, 0], [2, -2]), 0);
  assert.ok(mirtKlInformation(item, [0, 0], [0.4, 0.4]) < mirtKlInformation(item, [0, 0], [3, -3]));
});

test('multidimensional selection is deterministic, skips seen items and honours the limit', () => {
  const first = selectNextMirtItem(items, [0, 0], [1.5, -0.5], { seen: new Set(['visual']) });
  const second = selectNextMirtItem(items, [0, 0], [1.5, -0.5], { seen: new Set(['visual']) });
  assert.deepEqual(first.map((entry) => entry.item.id), second.map((entry) => entry.item.id));
  assert.ok(!first.some((entry) => entry.item.id === 'visual'));
  for (let index = 1; index < first.length; index += 1) {
    assert.ok(first[index - 1].kl >= first[index].kl);
  }
  assert.equal(selectNextMirtItem(items, [0, 0], [1, 1], { limit: 2 }).length, 2);
  assert.equal(selectNextMirtItem(items, [0, 0], [1, 1], { excludeIds: new Set(['recall', 'derivation', 'visual']) }).length, 0);
});

test('SEM shrinks as items are added and is infinite without items', () => {
  assert.equal(standardErrorOfMeasurement([0], []), Infinity);
  const one = standardErrorOfMeasurement([0], items.slice(0, 1));
  const all = standardErrorOfMeasurement([0], items);
  assert.ok(one > all);
  assert.ok(all > 0 && all < Infinity);
  const extreme = standardErrorOfMeasurement([4], items);
  assert.ok(extreme > all, 'precision should drop far from the bank difficulty range');
});

test('the TCC is monotone, bounded and reports reliability', () => {
  const grid = [-3, -2, -1, 0, 1, 2, 3];
  const curve = testCharacteristicCurve(items, grid);
  assert.equal(curve.length, grid.length);
  assert.equal(curve[0].maxScore, items.length);
  for (let index = 1; index < curve.length; index += 1) {
    assert.ok(curve[index].expectedScore > curve[index - 1].expectedScore, 'expected score must rise with ability');
  }
  for (const point of curve) {
    assert.ok(point.expectedScore >= 0 && point.expectedScore <= point.maxScore);
    assert.ok(point.sem > 0 && point.sem < 99);
    assert.ok(point.reliability >= 0 && point.reliability <= 1);
  }
  const middle = curve[3];
  assert.ok(middle.sem < curve[0].sem, 'precision should be best near the bank difficulty');
  assert.ok(Math.abs(middle.reliability - Math.max(0, 1 - middle.sem * middle.sem)) < 1e-3);
});
