import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildPairwiseQueue,
  detectTransitivityCycles,
  fitBradleyTerryLuce,
  projectToMypLevels,
  summarizePairwiseModeration,
  type PairwiseComparison,
} from './pairwiseModeration';

const transitive: PairwiseComparison[] = [
  { winnerId: 'A', loserId: 'B' },
  { winnerId: 'A', loserId: 'C' },
  { winnerId: 'B', loserId: 'C' },
];

test('a clear ordering converges to monotonic latent scores', () => {
  const fit = fitBradleyTerryLuce(['A', 'B', 'C'], transitive);
  assert.equal(fit.converged, true);
  const [a, b, c] = fit.scores;
  assert.ok(a.theta > b.theta);
  assert.ok(b.theta > c.theta);
  assert.ok(Number.isFinite(fit.logLikelihood));
  assert.equal(fit.scores.reduce((sum, entry) => sum + entry.theta, 0).toFixed(6), '0.000000');
});

test('the fit is deterministic and an undefeated player stays finite', () => {
  const first = fitBradleyTerryLuce(['A', 'B'], [{ winnerId: 'A', loserId: 'B' }]);
  const second = fitBradleyTerryLuce(['A', 'B'], [{ winnerId: 'A', loserId: 'B' }]);
  assert.deepEqual(first, second);
  assert.ok(Number.isFinite(first.scores[0].theta));
  assert.ok(first.scores[0].theta > first.scores[1].theta);
});

test('an empty cohort is a clean zero result', () => {
  const fit = fitBradleyTerryLuce([], []);
  assert.deepEqual(fit.scores, []);
  assert.equal(fit.logLikelihood, 0);
  assert.deepEqual(projectToMypLevels([]), []);
});

test('projection lands inside MYP 1-8 and preserves order', () => {
  const fit = fitBradleyTerryLuce(['A', 'B', 'C'], transitive);
  const levels = projectToMypLevels(fit.scores);
  assert.equal(levels.length, 3);
  for (const entry of levels) {
    assert.ok(entry.level >= 1 && entry.level <= 8);
    assert.ok(entry.percentile >= 0 && entry.percentile <= 1);
  }
  assert.ok(levels[0].level >= levels[1].level);
  assert.ok(levels[1].level >= levels[2].level);
  assert.ok(levels[0].level > levels[2].level);
});

test('a flat cohort projects to the middle band', () => {
  const levels = projectToMypLevels([
    { submissionId: 'A', theta: 0, wins: 0, losses: 0, comparisons: 0 },
    { submissionId: 'B', theta: 0, wins: 0, losses: 0, comparisons: 0 },
  ]);
  assert.deepEqual(levels.map((entry) => entry.level), [4, 4]);
});

test('a genuine cycle is detected once, in canonical form', () => {
  const cycles = detectTransitivityCycles([
    { winnerId: 'A', loserId: 'B' },
    { winnerId: 'B', loserId: 'C' },
    { winnerId: 'C', loserId: 'A' },
    { winnerId: 'C', loserId: 'A' },
  ]);
  assert.equal(cycles.length, 1);
  assert.deepEqual(cycles[0].slice(0, -1).sort(), ['A', 'B', 'C']);
  assert.equal(cycles[0][0], cycles[0][cycles[0].length - 1]);
});

test('a transitive set has no cycles, but a split decision is a 2-cycle', () => {
  assert.deepEqual(detectTransitivityCycles(transitive), []);
  const split = detectTransitivityCycles([
    { winnerId: 'A', loserId: 'B' },
    { winnerId: 'B', loserId: 'A' },
  ]);
  assert.equal(split.length, 1);
});

test('the queue prefers unplayed and least-exposed pairs', () => {
  const queue = buildPairwiseQueue(['A', 'B', 'C', 'D'], [{ winnerId: 'A', loserId: 'B' }], 4);
  assert.equal(queue.length, 4);
  assert.equal(queue[0].leftId === 'A' && queue[0].rightId === 'B', false);
  for (const pair of queue) assert.notEqual(pair.leftId, pair.rightId);
  assert.equal(new Set(queue.map((pair) => `${pair.leftId}|${pair.rightId}`)).size, queue.length);
});

test('the summary combines scale, levels and cycles', () => {
  const summary = summarizePairwiseModeration(['A', 'B', 'C'], [
    ...transitive,
    { winnerId: 'C', loserId: 'A' },
  ]);
  assert.equal(summary.totalComparisons, 4);
  assert.equal(summary.uniqueSubmissions, 3);
  assert.equal(summary.scale.scores.length, 3);
  assert.ok(summary.cycles.length >= 1);
  assert.equal(summary.levels.length, 3);
});
