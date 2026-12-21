import test from 'node:test';
import assert from 'node:assert/strict';
import {
  diagnoseDina,
  dinaEta,
  dinaEtaUint32,
  dinaItemProbability,
  estimateMirtTheta,
  invertSpd,
  mirtGradient,
  mirtProbability,
  qRowToMask,
  qRowToUint32,
  solveSpd,
  type DinaItem,
  type MirtItem,
} from './mirtDiagnosis';
import { createPcg64 } from './pcg64';

const trueTheta = [1.1, -0.6, 0.8];
const mirtItems: MirtItem[] = Array.from({ length: 60 }, (_, index) => {
  const generator = createPcg64(`mirt-item-${index}`, 3);
  return {
    id: `m${index}`,
    a: Array.from({ length: 3 }, () => Number((0.6 + generator.next() * 1.2).toFixed(3))),
    d: Number((-0.8 + generator.next() * 1.6).toFixed(3)),
    c: index % 5 === 0 ? 0.2 : 0.05,
  };
});

test('M-CIRT recovers a k-dimensional ability vector', () => {
  const generator = createPcg64('mirt-responses', 11);
  const responses = mirtItems.map((item) => (generator.next() < mirtProbability(trueTheta, item) ? 1 : 0));
  const estimate = estimateMirtTheta(mirtItems, responses, { dimensions: 3, priorPrecision: 0.2 });
  assert.equal(estimate.theta.length, 3);
  assert.ok(estimate.converged, `iterations ${estimate.iterations}`);
  const error = estimate.theta.reduce((sum, value, dim) => sum + Math.abs(value - trueTheta[dim]), 0) / 3;
  assert.ok(error < 0.4, `mean absolute error ${error}`);
  assert.equal(estimate.standardErrors.length, 3);
  for (const se of estimate.standardErrors) assert.ok(Number.isFinite(se) && se >= 0);
  assert.ok(Number.isFinite(estimate.aicc));
});

test('M-CIRT is deterministic and the prior shrinks sparse estimates', () => {
  const responses = [1, 0, 1];
  const first = estimateMirtTheta(mirtItems.slice(0, 3), responses, { dimensions: 2 });
  const second = estimateMirtTheta(mirtItems.slice(0, 3), responses, { dimensions: 2 });
  assert.deepEqual(first, second);
  const weak = estimateMirtTheta(mirtItems.slice(0, 3), responses, { dimensions: 2, priorPrecision: 50 });
  const strong = estimateMirtTheta(mirtItems.slice(0, 3), responses, { dimensions: 2, priorPrecision: 0.01 });
  const norm = (theta: number[]) => Math.hypot(...theta);
  assert.ok(norm(weak.theta) <= norm(strong.theta), `${norm(weak.theta)} vs ${norm(strong.theta)}`);
});

test('M-CIRT information is symmetric positive definite and solveSpd inverts it', () => {
  const { information } = mirtGradient([0, 0, 0], mirtItems, mirtItems.map(() => 1));
  for (let row = 0; row < 3; row += 1) {
    for (let col = 0; col < 3; col += 1) assert.equal(information[row][col], information[col][row]);
  }
  const inverse = invertSpd(information);
  const identity = information.map((row, i) => row.map((_, j) => row.reduce((sum, value, k) => sum + value * inverse[k][j], 0) - (i === j ? 1 : 0)));
  for (const row of identity) for (const value of row) assert.ok(Math.abs(value) < 1e-6, `residual ${value}`);
  const solution = solveSpd(information, [1, 2, 3]);
  const rebuilt = information.map((row) => row.reduce((sum, value, k) => sum + value * solution[k], 0));
  [1, 2, 3].forEach((value, index) => assert.ok(Math.abs(rebuilt[index] - value) < 1e-6));
});

test('DINA Q-matrix bitmasks are single AND operations', () => {
  assert.equal(qRowToMask([1, 0, 1]), 5n);
  assert.equal(qRowToUint32([1, 0, 1]), 5);
  assert.equal(dinaEta(0b111n, 0b101n), 1);
  assert.equal(dinaEta(0b011n, 0b101n), 0);
  assert.equal(dinaEtaUint32(0b111, 0b101), 1);
  assert.equal(dinaEtaUint32(0b011, 0b101), 0);
  assert.equal(dinaItemProbability(1, 0.2, 0.1), 0.9);
  assert.equal(dinaItemProbability(0, 0.2, 0.1), 0.2);
});

test('DINA posterior pinpoints the exact missing sub-skill', () => {
  const skillCount = 5;
  const trueAlpha = 0b10110n;
  const items: DinaItem[] = [
    { id: 'i1', q: [1], guess: 0.1, slip: 0.1 },
    { id: 'i2', q: [0, 1], guess: 0.1, slip: 0.1 },
    { id: 'i3', q: [0, 0, 1], guess: 0.1, slip: 0.1 },
    { id: 'i4', q: [0, 0, 0, 1], guess: 0.1, slip: 0.1 },
    { id: 'i5', q: [0, 0, 0, 0, 1], guess: 0.1, slip: 0.1 },
    { id: 'i6', q: [1, 0, 1], guess: 0.1, slip: 0.1 },
    { id: 'i7', q: [0, 1, 1], guess: 0.1, slip: 0.1 },
    { id: 'i8', q: [1, 1, 0, 0, 1], guess: 0.1, slip: 0.1 },
  ];
  const responses = items.map((item) => (dinaEta(trueAlpha, qRowToMask(item.q)) ? 1 : 0));
  // skill 3 is not mastered and its single-skill item is answered wrong;
  // skill 4 is mastered and answered right.
  responses[3] = 0;
  responses[4] = 1;
  const diagnosis = diagnoseDina(items, responses, skillCount);
  assert.equal(diagnosis.exact, true);
  assert.equal(diagnosis.profiles, 32);
  assert.equal(diagnosis.mapMask, trueAlpha);
  assert.deepEqual(diagnosis.missingSkills, [0, 3]);
  assert.ok(diagnosis.marginal[3] < 0.5);
  for (const skill of [1, 2, 4]) assert.ok(diagnosis.marginal[skill] > 0.5, `skill ${skill}`);
  assert.equal(diagnosis.marginal.length, skillCount);
});

test('DINA falls back to deterministic coordinate ascent above the exact cap', () => {
  const items: DinaItem[] = [
    { id: 'a', q: [1], guess: 0.1, slip: 0.1 },
    { id: 'b', q: [0, 1], guess: 0.1, slip: 0.1 },
  ];
  const exact = diagnoseDina(items, [1, 1], 2);
  const greedy = diagnoseDina(items, [1, 1], 18, { maxExactSkills: 2 });
  assert.equal(greedy.exact, false);
  assert.equal(greedy.profiles, 0);
  // Both administered items were answered correctly, so their required skills stay mastered.
  assert.equal(greedy.mapMask & exact.mapMask, exact.mapMask);
  assert.deepEqual(diagnoseDina(items, [1, 1], 18, { maxExactSkills: 2 }), greedy);
});
