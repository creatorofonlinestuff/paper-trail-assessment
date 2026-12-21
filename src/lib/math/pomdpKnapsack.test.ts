import test from 'node:test';
import assert from 'node:assert/strict';
import {
  beliefEntropy,
  choosePedagogicalAction,
  normalizeBelief,
  solveKnapsack,
  updateBelief,
  type KnapsackItem,
  type PomdpModel,
} from './pomdpKnapsack';

const model: PomdpModel = {
  states: ['weak', 'strong'],
  actions: ['probe', 'verify'],
  transition: {
    probe: [
      [0.9, 0.1],
      [0.2, 0.8],
    ],
    verify: [
      [0.6, 0.4],
      [0.3, 0.7],
    ],
  },
  observation: {
    probe: [
      [0.9, 0.1],
      [0.1, 0.9],
    ],
    verify: [
      [0.5, 0.5],
      [0.5, 0.5],
    ],
  },
};

test('POMDP belief update is normalized and Bayesian', () => {
  const prior = [0.5, 0.5];
  const posterior = updateBelief(model, prior, 'probe', 0);
  assert.ok(Math.abs(posterior.reduce((sum, value) => sum + value, 0) - 1) < 1e-12);
  assert.ok(posterior[0] > posterior[1], 'observing a weak signal should raise the weak belief');
  const concentrated = updateBelief(model, [1, 0], 'probe', 0);
  assert.ok(concentrated[0] > 0.98, `expected a concentrated belief, got ${concentrated}`);

  const impossible = updateBelief(
    { ...model, observation: { ...model.observation, probe: [[0, 0], [0, 0]] } },
    prior,
    'probe',
    0,
  );
  assert.ok(Math.abs(impossible.reduce((sum, value) => sum + value, 0) - 1) < 1e-12);
  assert.deepEqual(normalizeBelief([0, 0]), [0.5, 0.5]);
  assert.deepEqual(normalizeBelief([-3, 1]), [0, 1]);
  assert.throws(() => updateBelief(model, prior, 'nope', 0), /Unknown POMDP action/);
});

test('POMDP entropy and information gain rank the informative probe first', () => {
  assert.equal(beliefEntropy([1, 0]), 0);
  assert.equal(beliefEntropy([0.5, 0.5]), 1);
  assert.equal(beliefEntropy([0, 0]), 1, 'degenerate beliefs fall back to uniform');

  const choice = choosePedagogicalAction(model, [0.5, 0.5], { costs: { probe: 1, verify: 5 } });
  assert.equal(choice.action, 'probe');
  const probe = choice.scores.find((score) => score.action === 'probe')!;
  const verify = choice.scores.find((score) => score.action === 'verify')!;
  assert.ok(probe.expectedInformationGain > verify.expectedInformationGain);
  assert.ok(probe.utility > verify.utility);
  assert.deepEqual(choosePedagogicalAction(model, [0.5, 0.5], { costs: { probe: 1, verify: 5 } }), choice);
});

test('knapsack DP matches brute force on a small instance', () => {
  const items: KnapsackItem[] = [
    { id: 'a', value: 6, timeMinutes: 5 },
    { id: 'b', value: 10, timeMinutes: 9 },
    { id: 'c', value: 7, timeMinutes: 4 },
    { id: 'd', value: 3, timeMinutes: 2 },
    { id: 'e', value: 12, timeMinutes: 11 },
    { id: 'f', value: 4, timeMinutes: 3 },
    { id: 'g', value: 9, timeMinutes: 7 },
    { id: 'h', value: 5, timeMinutes: 6 },
  ];
  const capacity = 20;
  let best = 0;
  for (let mask = 0; mask < 1 << items.length; mask += 1) {
    let time = 0;
    let value = 0;
    for (let index = 0; index < items.length; index += 1) {
      if (mask & (1 << index)) {
        time += items[index].timeMinutes;
        value += items[index].value;
      }
    }
    if (time <= capacity) best = Math.max(best, value);
  }
  const solution = solveKnapsack(items, { maxTimeMinutes: capacity });
  assert.equal(solution.exact, true);
  assert.equal(solution.feasible, true);
  assert.equal(solution.totalValue, best);
  assert.ok(solution.totalTime <= capacity);
  assert.deepEqual(solveKnapsack(items, { maxTimeMinutes: capacity }), solution);
});

test('knapsack honours blueprint quotas and time budget', () => {
  const items: KnapsackItem[] = [
    { id: 'm1', value: 5, timeMinutes: 2, category: 'mcq' },
    { id: 'm2', value: 8, timeMinutes: 3, category: 'mcq' },
    { id: 'm3', value: 4, timeMinutes: 2, category: 'mcq' },
    { id: 'l1', value: 12, timeMinutes: 10, category: 'long' },
    { id: 'l2', value: 9, timeMinutes: 8, category: 'long' },
    { id: 's1', value: 6, timeMinutes: 4, category: 'short' },
    { id: 's2', value: 7, timeMinutes: 5, category: 'short' },
  ];
  const solution = solveKnapsack(items, {
    maxTimeMinutes: 30,
    categoryTargets: { mcq: 2, long: 1, short: 1 },
  });
  assert.equal(solution.feasible, true);
  assert.deepEqual(solution.categoryCounts, { long: 1, mcq: 2, short: 1 });
  assert.ok(solution.totalTime <= 30);
  assert.deepEqual(solution.shortfall, {});
  assert.equal(solution.selectedIds.length, 4);
});

test('knapsack reports infeasible blueprints with their shortfall', () => {
  const items: KnapsackItem[] = [{ id: 'm1', value: 1, timeMinutes: 1, category: 'mcq' }];
  const solution = solveKnapsack(items, { maxTimeMinutes: 10, categoryTargets: { mcq: 3 } });
  assert.equal(solution.feasible, false);
  assert.deepEqual(solution.shortfall, { mcq: 2 });
});

test('knapsack falls back to a deterministic beam when the state space explodes', () => {
  const items: KnapsackItem[] = Array.from({ length: 40 }, (_, index) => ({
    id: `q${index}`,
    value: (index * 7) % 13,
    timeMinutes: 1 + (index % 9),
    category: index % 2 ? 'mcq' : 'long',
  }));
  const constraints = { maxTimeMinutes: 600, categoryTargets: { mcq: 8, long: 8 }, maxStates: 1000, beamWidth: 64 };
  const first = solveKnapsack(items, constraints);
  const second = solveKnapsack(items, constraints);
  assert.equal(first.exact, false);
  assert.deepEqual(first, second);
  assert.ok(first.totalTime <= 600);
});

test('knapsack handles empty input', () => {
  const empty = solveKnapsack([], { maxTimeMinutes: 10 });
  assert.deepEqual(empty.selectedIds, []);
  assert.equal(empty.totalValue, 0);
  assert.equal(empty.feasible, true);
});
