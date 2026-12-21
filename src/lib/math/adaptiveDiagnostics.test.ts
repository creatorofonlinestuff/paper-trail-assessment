import test from 'node:test';
import assert from 'node:assert/strict';
import { diagnoseDina, estimateMirtTheta } from './mirtDiagnosis';
import { ompRecover } from './compressedSensing';
import { solveKnapsack, updateBelief, type PomdpModel } from './pomdpKnapsack';
import { decodeGrowthState, encodeGrowthState, kalmanPredict, initialGrowthState } from './growthKalman';
import { CountMinSketch, HyperLogLog, TDigest } from './streamingSketches';
import { hammingDistance64, simHash64 } from './semanticHash';
import { csrStats } from './csrMatrix';
import { emptyGradebook } from './gradebookMatrix';

test('M-CIRT with no items stays at the prior with unit posterior variance', () => {
  const estimate = estimateMirtTheta([], [], { dimensions: 3, priorPrecision: 1 });
  assert.deepEqual(estimate.theta, [0, 0, 0]);
  assert.deepEqual(estimate.standardErrors, [1, 1, 1]);
  assert.equal(estimate.converged, true);
});

test('DINA posterior marginals always form a probability distribution', () => {
  const items = [
    { id: 'a', q: [1, 1], guess: 0.1, slip: 0.1 },
    { id: 'b', q: [0, 1], guess: 0.2, slip: 0.2 },
  ];
  const diagnosis = diagnoseDina(items, [1, 0], 2);
  assert.equal(diagnosis.exact, true);
  assert.ok(diagnosis.mapProbability > 0 && diagnosis.mapProbability <= 1);
  for (const marginal of diagnosis.marginal) assert.ok(marginal >= 0 && marginal <= 1);
});

test('OMP clamps an oversized sparsity request to the objective count', () => {
  const phi = [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ];
  const result = ompRecover(phi, [2, -1, 0.5], { sparsity: 99 });
  assert.equal(result.x.length, 3);
  assert.ok(result.x[0] > 0 && result.x[1] < 0);
});

test('OMP handles an all-negative measurement vector', () => {
  const phi = [
    [1, 0],
    [0, 1],
  ];
  const result = ompRecover(phi, [-3, -2], { sparsity: 2, tolerance: 1e-9 });
  assert.deepEqual(result.support.sort((a, b) => a - b), [0, 1]);
  assert.ok(result.x[0] < 0 && result.x[1] < 0);
});

test('knapsack never selects an item heavier than the capacity', () => {
  const solution = solveKnapsack([{ id: 'heavy', value: 100, timeMinutes: 50 }], { maxTimeMinutes: 10 });
  assert.deepEqual(solution.selectedIds, []);
  assert.equal(solution.totalValue, 0);
  assert.equal(solution.totalTime, 0);
});

test('knapsack prefers positive value over zero-value items', () => {
  const solution = solveKnapsack(
    [
      { id: 'free', value: 0, timeMinutes: 1 },
      { id: 'useful', value: 5, timeMinutes: 1 },
    ],
    { maxTimeMinutes: 1 },
  );
  assert.deepEqual(solution.selectedIds, ['useful']);
});

test('POMDP update with an impossible observation returns the prediction', () => {
  const model: PomdpModel = {
    states: ['a', 'b'],
    actions: ['look'],
    transition: { look: [[0.7, 0.3], [0.2, 0.8]] },
    observation: { look: [[1, 0], [1, 0]] },
  };
  const posterior = updateBelief(model, [0.5, 0.5], 'look', 9);
  assert.ok(Math.abs(posterior.reduce((sum, value) => sum + value, 0) - 1) < 1e-12);
  assert.ok(Math.abs(posterior[0] - 0.45) < 1e-9, `${posterior[0]}`);
});

test('Kalman prediction with zero elapsed time changes nothing', () => {
  const state = initialGrowthState(0.4);
  assert.deepEqual(kalmanPredict(state, 0), state);
});

test('growth state decoding rejects short payloads', () => {
  assert.equal(decodeGrowthState('k1.AAAA'), null);
  assert.equal(decodeGrowthState(encodeGrowthState(initialGrowthState(0.3)))?.mastery.toFixed(4), '0.3000');
});

test('t-Digest handles empty and single-value inputs', () => {
  const empty = new TDigest();
  assert.ok(Number.isNaN(empty.quantile(0.5)));
  assert.ok(Number.isNaN(empty.cdf(1)));
  const single = new TDigest();
  single.add(7);
  assert.equal(single.quantile(0.5), 7);
  assert.equal(single.cdf(6), 0);
  assert.equal(single.cdf(8), 1);
});

test('Count-Min Sketch reports zero for unseen items and rejects bad payloads', () => {
  const sketch = new CountMinSketch({ width: 64, depth: 3, seed: 1 });
  sketch.add('seen', 2);
  assert.equal(sketch.estimate('unseen'), 0);
  assert.throws(() => CountMinSketch.deserialize('cm1|1|2'), /Count-Min/);
});

test('HyperLogLog starts at zero and round-trips an empty sketch', () => {
  const hll = new HyperLogLog(10);
  assert.equal(hll.estimate(), 0);
  const restored = HyperLogLog.deserialize(hll.serialize());
  assert.equal(restored.estimate(), 0);
  assert.ok(restored.byteLength() < 1536);
});

test('SimHash Hamming distance is symmetric and counts every bit', () => {
  assert.equal(hammingDistance64(0xffffffffffffffffn, 0n), 64);
  assert.equal(hammingDistance64(0n, 0xffffffffffffffffn), 64);
  const left = simHash64([1, 2, 3]);
  const right = simHash64([-1, 0.5, 2]);
  assert.equal(hammingDistance64(left, right), hammingDistance64(right, left));
  assert.ok(hammingDistance64(left, right) <= 64);
});

test('CSR stats on an empty gradebook report zero reduction', () => {
  const stats = csrStats(emptyGradebook());
  assert.equal(stats.rows, 0);
  assert.equal(stats.nonZeros, 0);
  assert.equal(stats.density, 0);
  assert.equal(stats.reductionPercent, 0);
});
