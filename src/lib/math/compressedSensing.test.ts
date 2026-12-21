import test from 'node:test';
import assert from 'node:assert/strict';
import { deficitProfile, diagnosticBandwidthReduction, ompRecover } from './compressedSensing';
import { createPcg64 } from './pcg64';

function sensingMatrix(measurements: number, objectives: number, seed: string): number[][] {
  const generator = createPcg64(seed);
  const phi = Array.from({ length: measurements }, () =>
    Array.from({ length: objectives }, () => (generator.next() * 2 - 1) / Math.sqrt(measurements)),
  );
  // Unit-normalize every column so correlations are comparable.
  for (let column = 0; column < objectives; column += 1) {
    let length = 0;
    for (let row = 0; row < measurements; row += 1) length += phi[row][column] ** 2;
    length = Math.sqrt(length) || 1;
    for (let row = 0; row < measurements; row += 1) phi[row][column] /= length;
  }
  return phi;
}

function multiply(phi: number[][], x: number[]): number[] {
  return phi.map((row) => row.reduce((sum, value, column) => sum + value * x[column], 0));
}

test('OMP exactly recovers a sparse mastery profile from 15 composite questions', () => {
  const objectives = 120;
  const measurements = 15;
  const phi = sensingMatrix(measurements, objectives, 'omp-seed');
  const sparse = new Array(objectives).fill(0);
  const truth = new Map([
    [7, 2.5],
    [33, -1.75],
    [80, 3],
    [111, 0.5],
  ]);
  for (const [index, value] of truth) sparse[index] = value;

  const y = multiply(phi, sparse);
  const result = ompRecover(phi, y, { sparsity: 4, tolerance: 1e-6 });
  assert.deepEqual(result.support.sort((a, b) => a - b), [...truth.keys()].sort((a, b) => a - b));
  assert.ok(result.residualNorm < 1e-8, `residual ${result.residualNorm}`);
  assert.equal(result.converged, true);
  assert.equal(result.x.length, objectives);
  for (const [index, value] of truth) assert.ok(Math.abs(result.x[index] - value) < 1e-6, `x[${index}]`);
  assert.equal(diagnosticBandwidthReduction(measurements, objectives), 0.875);
});

test('OMP is deterministic and tolerates small measurement noise', () => {
  const phi = sensingMatrix(12, 80, 'omp-noise');
  const sparse = new Array(80).fill(0);
  sparse[5] = 2;
  sparse[44] = -1.2;
  sparse[70] = 0.8;
  const generator = createPcg64('noise');
  const y = multiply(phi, sparse).map((value) => value + (generator.next() - 0.5) * 0.002);
  const first = ompRecover(phi, y, { sparsity: 3 });
  const second = ompRecover(phi, y, { sparsity: 3 });
  assert.deepEqual(first, second);
  assert.deepEqual(first.support.sort((a, b) => a - b), [5, 44, 70]);
  assert.ok(first.residualNorm < 0.01);
});

test('OMP stops early on a zero signal and validates dimensions', () => {
  const phi = sensingMatrix(8, 30, 'zero');
  const empty = ompRecover(phi, new Array(8).fill(0), { sparsity: 5 });
  assert.deepEqual(empty.support, []);
  assert.equal(empty.iterations, 0);
  assert.ok(empty.x.every((value) => value === 0));

  assert.throws(() => ompRecover([], [], {}), /measurement/);
  assert.throws(() => ompRecover([[1, 2]], [1, 2], {}), /rows/);
  assert.throws(() => ompRecover([[1, 2], [3]], [1, 2], {}), /same number of columns/);
});

test('deficit profiles rank the strongest gaps first', () => {
  const x = [0, 0.2, 3, -2.1, 0.4];
  assert.deepEqual(deficitProfile(x), [
    { index: 2, weight: 3 },
    { index: 3, weight: -2.1 },
    { index: 4, weight: 0.4 },
  ]);
  assert.deepEqual(deficitProfile(x, 1), [
    { index: 2, weight: 3 },
    { index: 3, weight: -2.1 },
  ]);
});
