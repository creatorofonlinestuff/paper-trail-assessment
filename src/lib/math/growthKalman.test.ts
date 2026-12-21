import test from 'node:test';
import assert from 'node:assert/strict';
import {
  absorbingMarkovForecast,
  decodeGrowthState,
  encodeGrowthState,
  growthStateBytes,
  initialGrowthState,
  kalmanPredict,
  kalmanUpdate,
  smoothGrowth,
} from './growthKalman';

test('Kalman prediction grows uncertainty and advances mastery by velocity', () => {
  const initial = initialGrowthState(0.4);
  const predicted = kalmanPredict({ ...initial, velocity: 0.05 }, 7, { processNoise: 0.02 });
  assert.ok(Math.abs(predicted.mastery - (0.4 + 0.05 * 7)) < 1e-12);
  assert.equal(predicted.velocity, 0.05);
  assert.ok(predicted.p00 > initial.p00);
  assert.ok(predicted.p11 > initial.p11);
  assert.ok(predicted.p00 * predicted.p11 - predicted.p01 ** 2 > 0, 'covariance must stay positive definite');
});

test('Kalman updates move toward the observation and stay positive definite', () => {
  const state = initialGrowthState(0.5);
  const up = kalmanUpdate(state, 0.9, 0.1);
  const down = kalmanUpdate(state, 0.1, 0.1);
  assert.ok(up.mastery > 0.5 && down.mastery < 0.5);
  assert.ok(up.p00 < state.p00);
  assert.ok(up.p00 * up.p11 - up.p01 ** 2 >= 0);
  assert.equal(kalmanUpdate(state, 0.9, 0.1).mastery, up.mastery);
});

test('Kalman smoothing separates velocity from noisy test days', () => {
  const observations = [
    { score: 0.4, dtDays: 7 },
    { score: 0.45, dtDays: 7 },
    { score: 0.8, dtDays: 7 },
    { score: 0.35, dtDays: 7 },
    { score: 0.7, dtDays: 7 },
  ];
  const trajectory = smoothGrowth(observations, { processNoise: 0.05, measurementNoise: 0.3 });
  assert.equal(trajectory.length, observations.length + 1);
  const final = trajectory[trajectory.length - 1];
  assert.ok(final.velocity > 0, `velocity ${final.velocity}`);
  assert.ok(final.mastery > 0.5, `mastery ${final.mastery}`);
  assert.deepEqual(smoothGrowth(observations, { processNoise: 0.05, measurementNoise: 0.3 }), trajectory);
});

test('growth state payload is under 150 bytes and round-trips', () => {
  const state = smoothGrowth([{ score: 0.8, dtDays: 14 }])[1];
  const encoded = encodeGrowthState(state);
  assert.ok(encoded.length < 150, `payload ${encoded.length}`);
  assert.ok(growthStateBytes(state) < 150);
  const restored = decodeGrowthState(encoded)!;
  assert.ok(Math.abs(restored.mastery - state.mastery) < 1e-6);
  assert.ok(Math.abs(restored.velocity - state.velocity) < 1e-6);
  assert.equal(decodeGrowthState('nope'), null);
  assert.equal(decodeGrowthState('k1.AAAA'), null);
  assert.equal(decodeGrowthState(null), null);
});

test('absorbing Markov chain forecasts sessions to mastery', () => {
  const transition = [
    [0.5, 0.25, 0.25],
    [0, 0.25, 0.75],
    [0, 0, 1],
  ];
  const forecast = absorbingMarkovForecast(transition, 2);
  assert.deepEqual(forecast.fundamental, [
    [2, 0.666666666667],
    [0, 1.333333333333],
  ]);
  assert.deepEqual(forecast.expectedSteps, [2.666667, 1.333333]);
  assert.deepEqual(forecast.absorption, [[1], [1]]);
  assert.deepEqual(forecast.absorptionProbabilities, [1, 1]);
});

test('absorbing Markov chain validates its input', () => {
  assert.throws(() => absorbingMarkovForecast([[0.5, 0.5]], 0), /at least one transient/);
  assert.throws(() => absorbingMarkovForecast([[0.5, 0.2], [0, 1]], 1), /not stochastic/);
  assert.throws(() => absorbingMarkovForecast([[0.5, 0.4], [0, 1]], 1), /not stochastic/);
  assert.throws(() => absorbingMarkovForecast([[1, 0], [0, 1]], 1), /singular/);
});
