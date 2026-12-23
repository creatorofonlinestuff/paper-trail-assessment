import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calibrateItemsFromQuestions,
  categoryCount,
  expectedItemScore,
  expectedTestScore,
  gaussHermiteGrid,
  itemInformation,
  itemProbabilityDerivative,
  itemProbabilityDistribution,
  marginalReliability,
  marginalScoreDistribution,
  maximumTestScore,
  measurementCoaching,
  precisionProfile,
  scoreDistribution,
  semFromInformation,
  standardError,
  summarizeScoreDistribution,
  testInformation,
  uniformGrid,
  type IrtItemModel,
} from './irtEngine.ts';

const close = (actual: number, expected: number, tolerance = 1e-6, message?: string) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, message ?? `${actual} != ${expected} (+/- ${tolerance})`);

const dichotomous = (id: string, a: number, b: number, c = 0): IrtItemModel => ({ id, a, b, c });
const polytomous = (id: string, a: number, steps: number[]): IrtItemModel => ({ id, a, steps, maxScore: steps.length });

test('Gauss-Hermite quadrature integrates the standard normal prior exactly enough', () => {
  const grid = gaussHermiteGrid(41);
  assert.equal(grid.theta.length, 41);
  close(grid.theta.reduce((sum, value, index) => sum + grid.weights[index], 0), 1, 1e-12);
  close(
    grid.theta.reduce((sum, value, index) => sum + grid.weights[index] * value * value, 0),
    1,
    1e-10,
    'the second moment of a standard normal is 1',
  );
  close(
    grid.theta.reduce((sum, value, index) => sum + grid.weights[index] * value ** 4, 0),
    3,
    1e-6,
    'the fourth moment of a standard normal is 3',
  );
  close(
    grid.theta.reduce((sum, value, index) => sum + grid.weights[index] * Math.exp(value), 0),
    Math.exp(0.5),
    1e-6,
    'the normal moment generating function at 1 is exp(0.5)',
  );
  for (let index = 1; index < grid.theta.length; index += 1) {
    assert.ok(grid.theta[index] > grid.theta[index - 1], 'nodes are sorted ascending');
  }
});

test('uniform quadrature is normalized and spans the full ability range', () => {
  const grid = uniformGrid(31);
  assert.equal(grid.theta[0], -4);
  assert.equal(grid.theta[grid.theta.length - 1], 4);
  close(grid.weights.reduce((sum, value) => sum + value, 0), 1, 1e-12);
});

test('3PL probabilities stay within the guessing floor and 1 and rise with ability', () => {
  const item = dichotomous('mcq', 1.2, 0.3, 0.25);
  let previous = -1;
  for (let theta = -4; theta <= 4; theta += 0.25) {
    const p = itemProbabilityDistribution(item, theta)[1];
    assert.ok(p >= 0.25 - 1e-12 && p <= 1);
    assert.ok(p > previous, 'the curve is strictly increasing');
    previous = p;
  }
  close(itemProbabilityDistribution(item, -8)[1], 0.25, 1e-6, 'far below the item, only guessing remains');
});

test('GPCM category probabilities sum to one and the expected score is bounded', () => {
  const item = polytomous('extended', 1.4, [-1.1, 0.2, 1.4, 2.3]);
  assert.equal(categoryCount(item), 5);
  for (let theta = -4; theta <= 4; theta += 0.3) {
    const distribution = itemProbabilityDistribution(item, theta);
    close(distribution.reduce((sum, value) => sum + value, 0), 1, 1e-12);
    const expected = expectedItemScore(item, theta);
    assert.ok(expected >= 0 && expected <= 4);
    assert.ok(distribution.every((value) => value >= 0));
  }
  assert.ok(expectedItemScore(item, 3) > expectedItemScore(item, -3), 'higher ability earns more credit');
});

test('analytic category derivatives match a central difference for both models', () => {
  const items: IrtItemModel[] = [
    dichotomous('d', 1.3, -0.4, 0.18),
    polytomous('p', 0.9, [-1, 0, 1.2]),
  ];
  for (const item of items) {
    for (let theta = -2.5; theta <= 2.5; theta += 0.5) {
      const h = 1e-5;
      const analytic = itemProbabilityDerivative(item, theta);
      const up = itemProbabilityDistribution(item, theta + h);
      const down = itemProbabilityDistribution(item, theta - h);
      analytic.forEach((value, category) => {
        close(value, (up[category] - down[category]) / (2 * h), 2e-7, `${item.id} category ${category} at theta ${theta}`);
      });
    }
  }
});

test('Fisher information equals sum (P squared) / P and matches a numeric derivative', () => {
  for (const item of [dichotomous('d', 1.1, 0.2, 0.2), polytomous('p', 1.2, [-0.8, 0.4, 1.1])]) {
    for (const theta of [-2, -0.5, 0, 1, 2.5]) {
      const h = 1e-5;
      const distribution = itemProbabilityDistribution(item, theta);
      const up = itemProbabilityDistribution(item, theta + h);
      const down = itemProbabilityDistribution(item, theta - h);
      const numeric = distribution.reduce((sum, probability, category) => {
        if (probability <= 1e-12) return sum;
        const derivative = (up[category] - down[category]) / (2 * h);
        return sum + (derivative * derivative) / probability;
      }, 0);
      close(itemInformation(item, theta), numeric, 2e-6);
      assert.ok(itemInformation(item, theta) >= 0);
    }
  }
});

test('information is additive and SEM shrinks as informative questions are added', () => {
  const base = [dichotomous('a', 1, -0.5), dichotomous('b', 1.2, 0.4)];
  const extra = dichotomous('c', 1.5, 0.1);
  for (const theta of [-1, 0, 1]) {
    close(testInformation([...base, extra], theta), testInformation(base, theta) + itemInformation(extra, theta), 1e-12);
  }
  assert.ok(standardError([...base, extra], 0) < standardError(base, 0));
  close(semFromInformation(4), 0.5, 1e-12);
  assert.equal(semFromInformation(0), Number.POSITIVE_INFINITY);
});

test('expected test score is the sum of expected item scores', () => {
  const items = [dichotomous('a', 1, -1), polytomous('b', 1.2, [-0.5, 0.5, 1.5]), dichotomous('c', 0.8, 2)];
  for (const theta of [-2, 0, 1.5]) {
    close(
      expectedTestScore(items, theta),
      items.reduce((sum, item) => sum + expectedItemScore(item, theta), 0),
      1e-12,
    );
  }
});

test('the exact score distribution sums to one and its mean is the expected score', () => {
  const items = [dichotomous('a', 1, -1, 0.2), polytomous('b', 1.3, [-0.4, 0.6, 1.8]), dichotomous('c', 0.9, 1.2)];
  for (const theta of [-1.5, 0, 2]) {
    const distribution = scoreDistribution(items, theta);
    close(distribution.reduce((sum, value) => sum + value, 0), 1, 1e-12);
    const mean = distribution.reduce((sum, value, score) => sum + value * score, 0);
    close(mean, expectedTestScore(items, theta), 1e-9);
    assert.equal(distribution.length, maximumTestScore(items) + 1);
  }
});

test('the marginal score distribution integrates to one and summarizes sensibly', () => {
  const items = [dichotomous('a', 1, -1, 0.2), polytomous('b', 1.1, [-0.6, 0.4]), dichotomous('c', 1.4, 0.8)];
  const marginal = marginalScoreDistribution(items);
  close(marginal.reduce((sum, value) => sum + value, 0), 1, 1e-9);
  const summary = summarizeScoreDistribution(marginal);
  assert.ok(summary.mean > 0 && summary.mean < summary.max);
  assert.ok(summary.low <= summary.median && summary.median <= summary.high);
  assert.ok(summary.sd > 0);
});

test('precision bands mark a sharp paper as strong near its centre and weak at the edges', () => {
  const items = Array.from({ length: 12 }, (_value, index) => dichotomous(`q${index}`, 1.6, (index - 5.5) * 0.18));
  const profile = precisionProfile(items, { semThreshold: 0.4 });
  assert.ok(profile.strongBands.length >= 1);
  assert.ok(profile.strongBands.some((band) => band.minTheta <= 0 && band.maxTheta >= 0));
  assert.ok(profile.weakBands.some((band) => band.maxTheta <= -1 || band.minTheta >= 1));
  assert.ok(profile.bestSem < 0.4);
  assert.ok(profile.bestTheta > -1 && profile.bestTheta < 1);
});

test('marginal reliability rises with more informative questions', () => {
  const short = [dichotomous('a', 1, -0.5), dichotomous('b', 1, 0.5)];
  const long = [...short, dichotomous('c', 1.2, 0), dichotomous('d', 1.2, 0.2), dichotomous('e', 1.2, -0.2)];
  const shortReliability = marginalReliability(short);
  const longReliability = marginalReliability(long);
  assert.ok(shortReliability >= 0 && shortReliability < 1);
  assert.ok(longReliability > shortReliability);
});

test('question calibration respects marks, thinking level and choice format', () => {
  const items = calibrateItemsFromQuestions([
    { id: 'easy', prompt: 'State two examples.', marks: 2, bloomLevel: 'remember', commandTerm: 'state' },
    { id: 'hard', prompt: 'Evaluate the model.', marks: 12, bloomLevel: 'evaluate', commandTerm: 'evaluate' },
    { id: 'choice', prompt: 'Which is correct?', marks: 1, questionType: 'mcq' },
  ]);
  assert.equal(items.length, 3);
  assert.ok(Number(items[1].b) > Number(items[0].b), 'more demanding questions sit higher on the scale');
  assert.ok(Number(items[1].a) > Number(items[0].a), 'longer questions discriminate more');
  assert.equal(items[0].c, undefined);
  assert.equal(items[2].c, 0.2, 'multiple choice carries a guessing floor');
  assert.equal(items[1].steps?.length, 11, 'a 12-mark question has eleven credit steps');
  assert.deepEqual(calibrateItemsFromQuestions([{ marks: 3 }]), calibrateItemsFromQuestions([{ marks: 3 }]), 'deterministic');
});

test('coaching speaks plain teacher language and never leaks statistics vocabulary', () => {
  const paper = calibrateItemsFromQuestions([
    { prompt: 'State the unit.', marks: 1, bloomLevel: 'remember' },
    { prompt: 'Apply the formula.', marks: 4, bloomLevel: 'apply' },
    { prompt: 'Evaluate the argument.', marks: 8, bloomLevel: 'evaluate' },
  ]);
  const coaching = measurementCoaching(paper);
  assert.ok(coaching.headline.length > 0);
  assert.ok(coaching.insights.length >= 2);
  assert.ok(coaching.reliability >= 0 && coaching.reliability < 1);
  assert.ok(coaching.expectedScores.max >= coaching.expectedScores.high);
  const banned = /IRT|2PL|3PL|Rasch|Fisher|Krippendorff|Cronbach|Newton|branch-and-bound|knapsack|logit|latent|theta|simplex|schema|DTO|standard deviation|heuristic/i;
  for (const line of [coaching.headline, ...coaching.insights]) {
    assert.equal(banned.test(line), false, line);
  }
  assert.match(coaching.insights.join(' '), /warm-up|stretch|confidence|separates|easy|hard/i);
});

test('an empty paper degrades gracefully', () => {
  const coaching = measurementCoaching([]);
  assert.match(coaching.headline, /Add a few questions/i);
  assert.deepEqual(coaching.insights, []);
  assert.equal(coaching.reliability, 0);
  assert.equal(maximumTestScore([]), 0);
});
