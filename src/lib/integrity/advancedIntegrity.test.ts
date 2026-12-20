import test from 'node:test';
import assert from 'node:assert/strict';
import {
  bocpd,
  hawkesFit,
  jacobiEigen,
  keystrokeDrift,
  keystrokeDriftMasked,
  spectralCollusion,
  wasserstein1,
  wesleyIndex,
} from './advancedIntegrity.ts';

function near(actual: number, expected: number, tolerance = 1e-9): void {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} != ${expected} (tol ${tolerance})`);
}

/* Parity vectors below were produced by rust-integrity/src/advanced.rs. */

const RESPONSES = [
  [1, 1, 0, 1, 0, 1],
  [1, 1, 0, 1, 0, 1],
  [1, 1, 0, 1, 0, 0],
  [0, 1, 1, 0, 1, 0],
  [0, 1, 1, 0, 1, 0],
  [0, 0, 1, 0, 1, 0],
];

test('Jacobi eigen solves a known 2x2 spectrum', () => {
  const { values, vectors } = jacobiEigen([
    [2, 1],
    [1, 2],
  ]);
  near(values[0], 1);
  near(values[1], 3);
  for (let index = 0; index < 2; index++) {
    for (let row = 0; row < 2; row++) {
      let total = 0;
      for (let column = 0; column < 2; column++) total += (row === column ? 2 : 1) * vectors[index][column];
      near(total, values[index] * vectors[index][row], 1e-10);
    }
  }
});

test('Wesley index is signed agreement', () => {
  near(wesleyIndex([1, 1, 0], [1, 1, 0]), 1);
  near(wesleyIndex([1, 1, 0], [0, 0, 1]), -1);
  near(wesleyIndex([1, 0, 1, 0], [1, 1, 0, 0]), 0);
  near(wesleyIndex([], [1]), 0);
});

test('spectral collusion matches the Rust Fiedler vector to 1e-9', () => {
  const report = spectralCollusion(RESPONSES);
  const expectedFiedler = [0, 0, 0, 5.97614304667196783e-1, 5.97614304667196783e-1, 5.34522483824848793e-1];
  const expectedEigenvalues = [-1.87661942591902736e-16, -1.87661942591902736e-16, 1.39999999999999991, 1.39999999999999991, 1.59999999999999987, 1.59999999999999987];
  report.fiedler.forEach((value, index) => near(value, expectedFiedler[index]));
  report.eigenvalues.forEach((value, index) => near(value, expectedEigenvalues[index]));
  assert.deepEqual(report.clusters, [-1, -1, -1, 1, 1, 1]);
  near(report.maxRisk, 1);
  const pair = report.pairs.find((entry) => entry.i === 0 && entry.j === 1);
  assert.ok(pair && pair.sameCluster);
  near(pair!.similarity, 1);
});

test('Hawkes fit matches the Rust MLE (parameters are reported to 6 decimals)', () => {
  const fit = hawkesFit([0.5, 1.1, 1.4, 2.9, 3.0, 3.2, 3.3, 6.5, 6.6, 10.0], 12.0);
  assert.ok(fit);
  near(fit!.mu, 5.78950999999999993e-1, 1e-6);
  near(fit!.alpha, 1.56661399999999995, 1e-6);
  near(fit!.beta, 5.13206600000000002, 1e-6);
  near(fit!.branchingRatio, 3.05259999999999976e-1, 1e-6);
  near(fit!.logLikelihood, -1.07432923734518493e1, 1e-9);
  assert.equal(hawkesFit([], 1), null);
});

test('Wasserstein-1 is exact for point masses and keystroke drift matches Rust', () => {
  near(wasserstein1([[0, 1]], [[3, 1]]), 3);
  near(wasserstein1([[0, 1], [1, 1]], [[0, 1], [1, 1]]), 0);
  near(wasserstein1([[0, 2]], [[1, 1], [3, 1]]), 2);
  near(wasserstein1([[0, 0]], [[1, 1]]), 0);
  near(keystrokeDrift([120, 140, 160, 150], [180, 200, 210, 190]), 5.25e1);
});

test('masked keystroke drift ignores hardware-remapped intervals (Rust parity)', () => {
  const baseline = [120, 140, 160, 150];
  const current = [180, 200, 210, 190];
  near(keystrokeDriftMasked(baseline, current, [true, true, false, false]), 57.5);
  near(keystrokeDriftMasked(baseline, current, [true, true, true, true]), 0);
  near(keystrokeDriftMasked(baseline, current, []), keystrokeDrift(baseline, current));
});

test('BOCPD matches the Rust changepoint posterior to 1e-9', () => {
  const observations = [...new Array(20).fill(5), ...new Array(12).fill(9)];
  const result = bocpd(observations, 1 / 20, 0, 0.01, 1, 60);
  const expected = [4.74691821171382370e-3, 8.15095586342637457e-1, 3.18277701325063653e-2, 4.73449749865716401e-3, 4.16655144993022773e-3];
  expected.forEach((value, offset) => near(result.changepointProbabilities[19 + offset], value));
  assert.deepEqual(result.mapRunLengths.slice(19, 24), [20, 0, 1, 3, 4]);
  assert.deepEqual(result.changeIndices, [20]);
  const flat = bocpd(new Array(30).fill(2), 1 / 20, 0, 0.01, 1, 60);
  assert.deepEqual(flat.changeIndices, []);
});
