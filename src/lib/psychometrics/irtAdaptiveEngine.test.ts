import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ABILITY_MAX,
  ABILITY_MIN,
  abilityQuadrature,
  eapEstimate,
  estimateAbility,
  itemInformation3PL,
  probability3PL,
  recordExposure,
  selectNextItem,
  standardShortfall,
  totalInformation,
  type IrtItem,
} from './irtAdaptiveEngine';

const item = (id: string, a: number, b: number, c = 0, standard?: string): IrtItem => ({
  id,
  a,
  b,
  c,
  standard,
});

test('3PL probabilities stay inside [c, 1] and increase strictly with ability', () => {
  const items = [item('easy', 1.2, -1.5, 0.1), item('mid', 2, 0, 0.25), item('hard', 0.8, 1.8, 0)];
  for (const current of items) {
    let previous = -Infinity;
    for (let theta = -4; theta <= 4; theta += 0.1) {
      const p = probability3PL(theta, current);
      assert.ok(p >= (current.c ?? 0) - 1e-12, `${current.id} below guessing floor`);
      assert.ok(p <= 1 + 1e-12, `${current.id} above 1`);
      assert.ok(p > previous, `${current.id} not strictly increasing at ${theta}`);
      previous = p;
    }
    assert.ok(Math.abs(probability3PL(-12, current) - (current.c ?? 0)) < 1e-6);
  }
});

test('item information is non-negative and matches the 2PL closed form', () => {
  const twoPl = item('2pl', 1.4, 0.3, 0);
  for (let theta = -4; theta <= 4; theta += 0.05) {
    const info = itemInformation3PL(theta, twoPl);
    assert.ok(info >= 0);
    const p = probability3PL(theta, twoPl);
    const expected = 1.702 ** 2 * 1.4 ** 2 * p * (1 - p);
    assert.ok(Math.abs(info - expected) < 1e-9);
  }
  for (const current of [item('a', 1, 0, 0.2), item('b', 2.5, -1, 0.35)]) {
    for (let theta = -4; theta <= 4; theta += 0.1) {
      assert.ok(itemInformation3PL(theta, current) >= 0);
    }
  }
});

test('the quadrature grid covers [-4, 4] and its prior is a probability mass', () => {
  const grid = abilityQuadrature();
  assert.equal(grid.theta.length, 61);
  assert.equal(grid.theta[0], ABILITY_MIN);
  assert.equal(grid.theta[grid.theta.length - 1], ABILITY_MAX);
  const mass = grid.prior.reduce((sum, value) => sum + value, 0);
  assert.ok(Math.abs(mass - 1) < 1e-12);
  assert.ok(grid.prior.every((value) => value > 0));
});

test('EAP stays finite and bounded on all-correct and all-wrong vectors', () => {
  const items = [item('q1', 1.5, -1), item('q2', 2, 0), item('q3', 1, 1)];
  for (const responses of [
    [true, true, true],
    [false, false, false],
  ]) {
    const eap = eapEstimate(items, responses);
    assert.ok(Number.isFinite(eap.theta));
    assert.ok(eap.theta >= ABILITY_MIN && eap.theta <= ABILITY_MAX);
    assert.ok(Number.isFinite(eap.sd) && eap.sd > 0);
    const estimate = estimateAbility(items, responses);
    assert.ok(Number.isFinite(estimate.theta));
    assert.ok(estimate.theta >= ABILITY_MIN && estimate.theta <= ABILITY_MAX);
    assert.ok(estimate.se > 0);
  }
});

test('the posterior variance strictly shrinks as informative items are added', () => {
  const items = [
    item('q1', 1.2, -1),
    item('q2', 1.8, 0),
    item('q3', 1.5, 0.8),
    item('q4', 2.2, -0.4),
    item('q5', 1, 1.6),
  ];
  const responses = [true, true, false, true, false];
  let previousSd = Infinity;
  for (let length = 1; length <= items.length; length += 1) {
    const estimate = estimateAbility(items.slice(0, length), responses.slice(0, length));
    assert.ok(
      estimate.eapSd < previousSd,
      `posterior sd did not shrink at length ${length}: ${estimate.eapSd} >= ${previousSd}`,
    );
    previousSd = estimate.eapSd;
  }
  assert.ok(estimateAbility(items, responses).se < estimateAbility(items.slice(0, 1), responses.slice(0, 1)).se);
});

test('the Newton-refined estimate and its standard error are consistent', () => {
  const items = [item('q1', 1.4, -1), item('q2', 1.8, 0), item('q3', 1.2, 1), item('q4', 2, 0.4)];
  const estimate = estimateAbility(items, [true, true, true, false]);
  assert.ok(Math.abs(estimate.theta - 0.6) < 1.6);
  const expectedSe = 1 / Math.sqrt(1 + totalInformation(estimate.theta, items));
  assert.ok(Math.abs(estimate.se - expectedSe) < 1e-12);
  assert.ok(estimate.iterations <= 8);
});

test('MFI selection skips administered items and respects blueprint maxima', () => {
  const pool = [
    item('s1-strong', 3, 0, 0.1, 'S1'),
    item('s1-second', 2, 0.2, 0, 'S1'),
    item('s2-modest', 1, 0.1, 0, 'S2'),
  ];
  const decision = selectNextItem(pool, 0, {
    administered: ['s1-strong'],
    blueprint: [
      { standard: 'S1', target: 1, max: 1 },
      { standard: 'S2', target: 1 },
    ],
    random: () => 0,
  });
  assert.equal(decision.item?.id, 's2-modest');
  assert.equal(decision.reason, 'content');

  const repeat = selectNextItem(pool, 0, { administered: ['s1-strong', 's2-modest'] });
  assert.equal(repeat.item?.id, 's1-second');
});

test('Sympson-Hetter exposure control gates overexposed items', () => {
  const pool = [item('overexposed', 3, 0), item('fresh', 1, 0)];
  let exposure = recordExposure(recordExposure({}, 'overexposed', true), 'overexposed', true);
  for (let index = 0; index < 8; index += 1) exposure = recordExposure(exposure, 'overexposed', true);
  const decision = selectNextItem(pool, 0, {
    exposure,
    maxExposure: 0.2,
    random: () => 1,
  });
  assert.equal(decision.item?.id, 'fresh');
  const ungated = selectNextItem(pool, 0, { maxExposure: 0.2, random: () => 0 });
  assert.equal(ungated.item?.id, 'overexposed');
});

test('blueprint shortfalls summarise administered coverage', () => {
  const pool = [item('a', 1, 0, 0, 'S1'), item('b', 1, 0, 0, 'S1'), item('c', 1, 0, 0, 'S2')];
  const shortfall = standardShortfall(pool, ['a'], [
    { standard: 'S1', target: 2 },
    { standard: 'S2', target: 1 },
  ]);
  assert.deepEqual(shortfall, [
    { standard: 'S1', count: 1, target: 2, shortfall: 1 },
    { standard: 'S2', count: 0, target: 1, shortfall: 1 },
  ]);
});
