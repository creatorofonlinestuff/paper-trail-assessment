import test from 'node:test';
import assert from 'node:assert/strict';
import {
  estimateAbility,
  itemProbabilitySecondDerivative,
  klItemInformation,
  mfiGain,
  mirtCategoryProbabilities,
  mirtFisherInformation,
  mirtItemInformation,
  responseGradient,
  responseHessian,
  responseLogLikelihood,
  selectNextAdaptiveItem,
  type Ability2D,
  type Matrix2,
  type MirtItem,
  type PosteriorNode,
} from './adaptiveEngine.ts';
import { itemInformation, itemProbabilityDistribution, type IrtItemModel } from './irtEngine.ts';

const close = (actual: number, expected: number, tolerance: number, message?: string) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, message ?? `${actual} != ${expected} (+/- ${tolerance})`);

const mixedItems: IrtItemModel[] = [
  { id: 'm1', a: 1.3, b: -0.6, c: 0.2 },
  { id: 'm2', a: 0.9, b: 0.4 },
  { id: 'm3', a: 1.1, steps: [-0.8, 0.3, 1.2], maxScore: 3 },
  { id: 'm4', a: 1.5, b: 1.1, c: 0.1 },
  { id: 'm5', a: 0.7, steps: [-1, 0, 1], maxScore: 3 },
];
const mixedResponses = [1, 0, 2, 1, 3];

test('analytic likelihood gradient matches a central difference', () => {
  for (const theta of [-2, -0.7, 0, 0.6, 1.8]) {
    const h = 1e-5;
    const numeric = (responseLogLikelihood(mixedItems, mixedResponses, theta + h)
      - responseLogLikelihood(mixedItems, mixedResponses, theta - h)) / (2 * h);
    close(responseGradient(mixedItems, mixedResponses, theta), numeric, 1e-7, `theta ${theta}`);
  }
});

test('analytic likelihood Hessian matches the derivative of the gradient', () => {
  for (const theta of [-1.5, -0.2, 0.8, 2]) {
    const h = 1e-5;
    const numeric = (responseGradient(mixedItems, mixedResponses, theta + h)
      - responseGradient(mixedItems, mixedResponses, theta - h)) / (2 * h);
    close(responseHessian(mixedItems, mixedResponses, theta), numeric, 1e-6, `theta ${theta}`);
  }
});

test('category second derivatives agree with a finite difference', () => {
  for (const item of mixedItems) {
    for (const theta of [-1.4, 0, 1.2]) {
      const h = 1e-5;
      const analytic = itemProbabilitySecondDerivative(item, theta);
      const up = itemProbabilityDistribution(item, theta + h);
      const centre = itemProbabilityDistribution(item, theta);
      const down = itemProbabilityDistribution(item, theta - h);
      analytic.forEach((value, category) => {
        close(value, (up[category] - 2 * centre[category] + down[category]) / (h * h), 2e-5, `${item.id} ${category} @ ${theta}`);
      });
    }
  }
});

test('EAP produces a normalized posterior with matching moments', () => {
  const result = estimateAbility(mixedItems, mixedResponses);
  close(result.posterior.reduce((sum, value) => sum + value, 0), 1, 1e-12);
  const mean = result.posterior.reduce((sum, weight, index) => sum + weight * result.grid[index], 0);
  close(result.eap, mean, 1e-12);
  const variance = result.posterior.reduce((sum, weight, index) => sum + weight * (result.grid[index] - mean) ** 2, 0);
  close(result.eapSd, Math.sqrt(variance), 1e-12);
  assert.ok(result.se > 0 && Number.isFinite(result.se));
  assert.ok(result.reliability >= 0 && result.reliability < 1);
  assert.ok(result.ci95[0] <= result.theta && result.theta <= result.ci95[1]);
});

test('MAP recovers a simulated ability and beats the prior alone', () => {
  let state = 7;
  const random = () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
  };
  const items: IrtItemModel[] = Array.from({ length: 24 }, (_value, index) => ({
    id: `q${index}`,
    a: 1.2,
    b: -2 + (4 * index) / 23,
    c: index % 4 === 0 ? 0.2 : 0,
  }));
  const trueTheta = 0.8;
  const responses = items.map((item) => {
    const probability = itemProbabilityDistribution(item, trueTheta)[1];
    return random() < probability ? 1 : 0;
  });
  const result = estimateAbility(items, responses);
  assert.ok(Math.abs(result.map - trueTheta) < 0.7, `MAP ${result.map}`);
  assert.ok(Math.abs(result.eap - trueTheta) < 0.7, `EAP ${result.eap}`);
  assert.ok(result.reliability > 0.4, `reliability ${result.reliability}`);
});

test('the Jeffreys prior is a normalized alternative that changes the posterior', () => {
  const normal = estimateAbility(mixedItems, mixedResponses, { prior: 'normal' });
  const jeffreys = estimateAbility(mixedItems, mixedResponses, { prior: 'jeffreys' });
  close(jeffreys.posterior.reduce((sum, value) => sum + value, 0), 1, 1e-12);
  assert.ok(Number.isFinite(jeffreys.map));
  assert.notEqual(jeffreys.posterior, normal.posterior);
  const difference = jeffreys.posterior.reduce((sum, value, index) => sum + Math.abs(value - normal.posterior[index]), 0);
  assert.ok(difference > 1e-6);
});

const mirtPool: MirtItem[] = [
  { id: 'procedural', a: [1.3, 0.2], d: -0.4, c: 0.15 },
  { id: 'conceptual', a: [0.3, 1.1], d: 0.2 },
  { id: 'mixed', a: [0.9, 0.8], d: 0.1, c: 0.1 },
  { id: 'extended', a: [0.7, 0.6], d: 0, steps: [-0.5, 0.4, 1.3], maxScore: 3 },
];

test('2D information is symmetric positive semidefinite and adds prior precision', () => {
  for (const theta of [[0, 0], [-1.2, 0.8], [2, -2]] as Ability2D[]) {
    for (const item of mirtPool) {
      const matrix = mirtItemInformation(theta, item);
      assert.equal(matrix[0][1], matrix[1][0]);
      assert.ok(matrix[0][0] >= -1e-12);
      assert.ok(matrix[0][0] * matrix[1][1] - matrix[0][1] ** 2 >= -1e-12);
    }
    const test = mirtFisherInformation(theta, mirtPool);
    assert.equal(test.positiveSemidefinite, true);
    assert.ok(test.trace >= 0);
    assert.ok(test.determinant >= -1e-12);
    close(test.dOptimal, test.determinant, 1e-12);
    close(test.aOptimal, test.trace / test.determinant, 1e-9);

    const prior: Matrix2 = [[2, 0.3], [0.3, 1.5]];
    const withPrior = mirtFisherInformation(theta, mirtPool, prior);
    close(withPrior.matrix[0][0], test.matrix[0][0] + 2, 1e-12);
    close(withPrior.matrix[0][1], test.matrix[0][1] + 0.3, 1e-12);
    close(withPrior.matrix[1][1], test.matrix[1][1] + 1.5, 1e-12);
  }
});

test('the 2D matrix reduces exactly to the unidimensional engine', () => {
  const item1d: IrtItemModel = { id: 'u', a: 1.25, b: 0.35, c: 0.2 };
  const item2d: MirtItem = { id: 'u', a: [1.25 * 1.702, 0], d: -1.25 * 1.702 * 0.35, c: 0.2 };
  for (const theta of [-1.5, 0, 1.1]) {
    close(mirtItemInformation([theta, 0.7], item2d)[0][0], itemInformation(item1d, theta), 1e-10);
  }
});

test('multidimensional GPCM probabilities are normalized and carry variance information', () => {
  const item = mirtPool[3];
  const theta: Ability2D = [0.4, -0.6];
  const probabilities = mirtCategoryProbabilities(theta, item);
  close(probabilities.reduce((sum, value) => sum + value, 0), 1, 1e-12);
  assert.equal(probabilities.length, 4);
  const expected = probabilities.reduce((sum, value, category) => sum + category * value, 0);
  const variance = probabilities.reduce((sum, value, category) => sum + value * (category - expected) ** 2, 0);
  close(mirtItemInformation(theta, item)[0][0], variance * 0.7 * 0.7, 1e-12);
  close(mirtItemInformation(theta, item)[1][1], variance * 0.6 * 0.6, 1e-12);
});

function posterior(nodes: Array<[number, number, number]>): PosteriorNode[] {
  return nodes.map(([t1, t2, weight]) => ({ theta: [t1, t2], weight }));
}

test('expected KL is non-negative, zero for a flat item and higher for a sharp one', () => {
  const nodes = posterior([[-1, 0, 0.25], [0, 0, 0.5], [1, 0.5, 0.25]]);
  const flat: MirtItem = { id: 'flat', a: [0, 0], d: 0 };
  const sharp: MirtItem = { id: 'sharp', a: [2.5, 0], d: 0 };
  assert.equal(klItemInformation(flat, nodes), 0);
  assert.ok(klItemInformation(sharp, nodes) > 0.2);
  for (const item of mirtPool) assert.ok(klItemInformation(item, nodes) >= 0);
});

test('MFI selection picks the most informative item deterministically', () => {
  const pool: MirtItem[] = [
    { id: 'sharp', a: [3, 0], d: 0 },
    { id: 'weak', a: [0.4, 0], d: 0 },
    { id: 'sideways', a: [0, 1], d: 0 },
  ];
  const selection = selectNextAdaptiveItem(pool, { random: () => 1 });
  assert.equal(selection.item?.id, 'sharp');
  assert.equal(selection.reason, 'selected');
  assert.equal(selection.candidates[0].itemId, 'sharp');
  const again = selectNextAdaptiveItem(pool, { random: () => 1 });
  assert.deepEqual(again, selection);
});

test('exposure control skips an over-used item', () => {
  const pool: MirtItem[] = [
    { id: 'sharp', a: [3, 0], d: 0 },
    { id: 'next', a: [1, 0], d: 0 },
  ];
  const selected = selectNextAdaptiveItem(pool, {
    exposure: { sharp: { selected: 10, administered: 10 } },
    maxExposure: 0.3,
    random: () => 0.9,
  });
  assert.notEqual(selected.item?.id, 'sharp');
  assert.equal(selected.candidates.find((candidate) => candidate.itemId === 'sharp')?.accepted, false);
  assert.equal(selected.item?.id, 'next');
});

test('topic quotas keep an over-used topic out of the next pick', () => {
  const pool: MirtItem[] = [
    { id: 'algebra-sharp', a: [3, 0], d: 0, topic: 'algebra' },
    { id: 'geometry', a: [0.8, 0], d: 0, topic: 'geometry' },
  ];
  const selection = selectNextAdaptiveItem(pool, {
    administered: ['algebra-1'],
    administeredTopics: { algebra: 1 },
    topicQuotas: [{ topic: 'algebra', max: 1 }],
    random: () => 1,
  });
  assert.equal(selection.item?.id, 'geometry');
  assert.equal(selection.candidates.find((candidate) => candidate.itemId === 'algebra-sharp')?.blockedByTopic, true);
});

test('an empty pool is reported honestly', () => {
  const selection = selectNextAdaptiveItem([], {});
  assert.equal(selection.item, null);
  assert.equal(selection.reason, 'exhausted');
});
