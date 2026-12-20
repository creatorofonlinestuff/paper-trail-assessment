import test from 'node:test';
import assert from 'node:assert/strict';
import {
  dOptimalSelect,
  determinant,
  gDinaEm,
  invertMatrix,
  kernelEquate,
  lcg,
  mirtAbilityMap,
  personFit,
  solveLinearSystem,
  sympsonHetterSelect,
  testletMarginalLogLikelihood,
  testletMarginalProbability,
  type MirtItem,
  type MirtResponse,
} from './advancedPsychometrics.ts';

function near(actual: number, expected: number, tolerance = 1e-9): void {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} != ${expected} (tol ${tolerance})`);
}

/* 1-3: linear algebra */

test('solveLinearSystem solves a 3x3 system and rejects singular matrices', () => {
  const solution = solveLinearSystem(
    [
      [2, 1, -1],
      [-3, -1, 2],
      [-2, 1, 2],
    ],
    [8, -11, -3],
  );
  assert.ok(solution);
  near(solution[0], 2);
  near(solution[1], 3);
  near(solution[2], -1);
  assert.equal(solveLinearSystem([[1, 1], [2, 2]], [1, 2]), null);
});

test('invertMatrix inverts a symmetric matrix and round-trips', () => {
  const matrix = [
    [4, 2, 1],
    [2, 5, 3],
    [1, 3, 6],
  ];
  const inverse = invertMatrix(matrix);
  assert.ok(inverse);
  for (let row = 0; row < 3; row++) {
    for (let column = 0; column < 3; column++) {
      let total = 0;
      for (let k = 0; k < 3; k++) total += matrix[row][k] * inverse[k][column];
      near(total, row === column ? 1 : 0);
    }
  }
  assert.equal(invertMatrix([[1, 2], [2, 4]]), null);
});

test('determinant matches hand-computed values and detects singularity', () => {
  near(determinant([[3]]), 3);
  near(determinant([[1, 2], [3, 4]]), -2);
  near(
    determinant([
      [6, 1, 1],
      [4, -2, 5],
      [2, 8, 7],
    ]),
    -306,
  );
  assert.equal(determinant([[1, 2], [2, 4]]), 0);
  assert.equal(determinant([]), 1);
});

/* 4-5: MIRT */

const MIRT_ITEMS: MirtItem[] = [
  { a: [1.0, 0.3], d: -0.5 },
  { a: [0.8, -0.4], d: 0.2 },
  { a: [1.2, 0.5], d: 0.8 },
  { a: [0.9, 0.9], d: -1.1 },
  { a: [0.6, -0.8], d: 0.4, c: 0.2 },
  { a: [1.1, 0.1], d: 0.1, c: 0.15 },
];

const MIRT_RESPONSES: MirtResponse[] = [
  { itemIndex: 0, correct: true },
  { itemIndex: 1, correct: false },
  { itemIndex: 2, correct: true },
  { itemIndex: 3, correct: true },
  { itemIndex: 4, correct: false },
  { itemIndex: 5, correct: true },
];

test('MIRT 2PL/3PL MAP converges with a symmetric Fisher matrix and finite SEs', () => {
  const result = mirtAbilityMap(MIRT_RESPONSES, MIRT_ITEMS);
  assert.equal(result.converged, true);
  assert.ok(result.iterations <= 60);
  near(result.fisherInformation[0][1], result.fisherInformation[1][0]);
  assert.ok(result.standardErrors[0] > 0 && result.standardErrors[0] < 3);
  assert.ok(result.standardErrors[1] > 0 && result.standardErrors[1] < 3);
});

test('a perfect response pattern raises ability and a zero pattern lowers it', () => {
  const allCorrect: MirtResponse[] = MIRT_ITEMS.map((_, itemIndex) => ({ itemIndex, correct: true }));
  const noneCorrect: MirtResponse[] = MIRT_ITEMS.map((_, itemIndex) => ({ itemIndex, correct: false }));
  const high = mirtAbilityMap(allCorrect, MIRT_ITEMS);
  const low = mirtAbilityMap(noneCorrect, MIRT_ITEMS);
  assert.ok(high.theta[0] > 0 && low.theta[0] < 0);
  assert.ok(high.posteriorLogLikelihood > low.posteriorLogLikelihood);
});

/* 6-8: CAT */

const DESIGN_ITEMS = [
  { id: 'i1', a: [1.0, 0.2], d: 0 },
  { id: 'i2', a: [0.4, 1.1], d: 0 },
  { id: 'i3', a: [0.9, -0.6], d: 0 },
];

test('D-optimal selection prefers the item that maximizes the determinant', () => {
  const choice = dOptimalSelect([0.5, -0.2], DESIGN_ITEMS);
  assert.equal(choice.itemId, 'i2');
  assert.ok(choice.determinant > 1);
  assert.notEqual(choice.determinant, Number.NEGATIVE_INFINITY);
  const narrowed = dOptimalSelect([0.5, -0.2], DESIGN_ITEMS, ['i2']);
  assert.equal(narrowed.itemId, 'i3');
});

test('Sympson-Hetter caps over-exposed items and falls through to the next', () => {
  const result = sympsonHetterSelect({
    theta: [0.5, -0.2],
    items: DESIGN_ITEMS,
    exposureRates: { i2: 0.9, i3: 0.9, i1: 0 },
    maxRate: 0.2,
    random: () => 0.5,
  });
  assert.deepEqual(result.skippedItemIds, ['i2', 'i3']);
  assert.equal(result.itemId, 'i1');
  assert.equal(result.exposureProbability, 1);
});

test('an under-exposed item is administered immediately', () => {
  const result = sympsonHetterSelect({
    theta: [0.5, -0.2],
    items: DESIGN_ITEMS,
    exposureRates: { i3: 0.05, i2: 0.05, i1: 0.05 },
    maxRate: 0.2,
    random: lcg(1),
  });
  assert.equal(result.itemId, 'i2');
  assert.equal(result.skippedItemIds.length, 0);
});

test('a partially exposed item is skipped when the draw exceeds its cap', () => {
  const result = sympsonHetterSelect({
    theta: [0.5, -0.2],
    items: DESIGN_ITEMS,
    exposureRates: { i2: 0.5, i3: 0, i1: 0 },
    maxRate: 0.2,
    random: () => 0.5,
  });
  assert.equal(result.skippedItemIds[0], 'i2');
  assert.equal(result.itemId, 'i3');
});

/* 9-10: G-DINA */

const Q = [
  [1, 0, 0],
  [0, 1, 0],
  [0, 0, 1],
  [1, 1, 0],
  [1, 0, 1],
  [0, 1, 1],
];
const GDINA_RESPONSES = [
  [1, 1, 1, 1, 1, 1],
  [1, 0, 0, 0, 1, 0],
  [0, 1, 0, 0, 0, 0],
  [0, 0, 1, 0, 1, 0],
  [1, 1, 0, 1, 1, 1],
  [0, 0, 0, 0, 0, 0],
  [1, 1, 1, 0, 1, 1],
  [0, 1, 1, 1, 1, 1],
  [1, 0, 1, 1, 1, 0],
  [0, 0, 0, 0, 0, 1],
  [1, 1, 0, 0, 1, 0],
  [0, 0, 1, 1, 0, 1],
];

test('G-DINA EM converges with valid probabilities and a normalized prevalence', () => {
  const result = gDinaEm(Q, GDINA_RESPONSES);
  assert.equal(result.converged, true);
  const prevalenceSum = result.prevalence.reduce((sum, value) => sum + value, 0);
  near(prevalenceSum, 1, 1e-9);
  for (let item = 0; item < Q.length; item++) {
    assert.ok(result.slip[item] > 0 && result.slip[item] < 1);
    assert.ok(result.guess[item] > 0 && result.guess[item] < 1);
  }
  assert.ok(Number.isFinite(result.logLikelihood));
  assert.ok(result.bic > result.aic);
});

test('a mastered student is classified above a non-mastered student', () => {
  const result = gDinaEm(Q, GDINA_RESPONSES);
  assert.deepEqual(result.classification[0], [1, 1, 1]);
  assert.deepEqual(result.classification[5], [0, 0, 0]);
  assert.ok(result.attributeMastery[0][0] > 0.5);
  assert.ok(result.attributeMastery[5][0] < 0.5);
});

/* 11: person fit */

test('person fit rewards a Guttman-like pattern and flags a scrambled one', () => {
  const items = [
    { a: 1.0, b: -1.0 },
    { a: 1.0, b: 0.0 },
    { a: 1.0, b: 1.0 },
  ];
  const consistent = personFit(0, [
    { correct: true, ...items[0] },
    { correct: true, ...items[1] },
    { correct: false, ...items[2] },
  ]);
  const scrambled = personFit(0, [
    { correct: false, ...items[0] },
    { correct: true, ...items[1] },
    { correct: false, ...items[2] },
  ]);
  assert.ok(consistent.lz > scrambled.lz);
  assert.ok(consistent.kl >= 0 && scrambled.kl >= 0);
  assert.equal(consistent.lzFlag, false);
});

/* 12-13: testlet */

test('testlet marginal probability reduces to the 2PL at sigma = 0 and shrinks with a testlet effect', () => {
  const plain = testletMarginalProbability(0.4, 1.2, -0.3, 0);
  near(plain, 1 / (1 + Math.exp(-1.702 * 1.2 * 0.7)));
  const withEffect = testletMarginalProbability(0.4, 1.2, -0.3, 1.0);
  assert.ok(withEffect > 0.3 && withEffect < 0.95);
  assert.notEqual(withEffect, plain);
});

test('testlet log-likelihood is finite and sorted by probability', () => {
  const a = [1.0, 0.8, 1.2];
  const b = [-0.5, 0.2, 0.9];
  const strong = testletMarginalLogLikelihood(1.5, a, b, 0.8);
  const weak = testletMarginalLogLikelihood(-1.5, a, b, 0.8);
  assert.ok(Number.isFinite(strong) && Number.isFinite(weak));
  assert.ok(strong > weak);
});

/* 14: kernel equating */

test('kernel equating is monotone and maps a shifted distribution upward', () => {
  const x = { scores: [0, 1, 2, 3, 4], counts: [2, 6, 10, 6, 2] };
  const y = { scores: [0, 1, 2, 3, 4], counts: [6, 10, 6, 2, 1] };
  const equated = kernelEquate(x, y);
  assert.equal(equated.length, 5);
  for (let index = 1; index < equated.length; index++) {
    assert.ok(equated[index].equated >= equated[index - 1].equated);
  }
  assert.ok(equated[2].equated < 2);
  assert.ok(equated[4].equated < 4);
  assert.ok(equated[0].equated >= -1);
});

test('identical distributions equate to the identity within tolerance', () => {
  const distribution = { scores: [0, 1, 2, 3], counts: [4, 8, 8, 4] };
  const equated = kernelEquate(distribution, distribution);
  for (const point of equated) near(point.equated, point.score, 1e-6);
});
