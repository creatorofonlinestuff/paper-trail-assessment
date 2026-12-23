import test from 'node:test';
import assert from 'node:assert/strict';
import {
  disagreementMetric,
  estimateRaterSeverity,
  krippendorffAlpha,
  moderationAlerts,
  type AgreementLevel,
  type RatingUnit,
  type RaterObservation,
} from './raterAgreement.ts';

const unit = (unitId: string, ratings: Record<string, number | null | undefined>): RatingUnit => ({ unitId, ratings });

function pearson(left: number[], right: number[]): number {
  const meanLeft = left.reduce((sum, value) => sum + value, 0) / left.length;
  const meanRight = right.reduce((sum, value) => sum + value, 0) / right.length;
  let numerator = 0;
  let denominatorLeft = 0;
  let denominatorRight = 0;
  for (let index = 0; index < left.length; index += 1) {
    const a = left[index] - meanLeft;
    const b = right[index] - meanRight;
    numerator += a * b;
    denominatorLeft += a * a;
    denominatorRight += b * b;
  }
  return numerator / Math.sqrt(denominatorLeft * denominatorRight);
}

/** Independent O(sum m^2) reference for the alpha definition. */
function naiveAlpha(units: RatingUnit[], level: AgreementLevel): number {
  const all: number[] = [];
  const perUnit: number[][] = [];
  for (const entry of units) {
    const values = Object.values(entry.ratings).map(Number).filter(Number.isFinite);
    if (values.length < 2) continue;
    perUnit.push(values);
    all.push(...values);
  }
  const n = all.length;
  if (n < 2) return Number.NaN;
  let observed = 0;
  for (const values of perUnit) {
    let pairSum = 0;
    for (let i = 0; i < values.length; i += 1) {
      for (let j = 0; j < values.length; j += 1) {
        if (i === j) continue;
        pairSum += disagreementMetric(level, values[i], values[j]);
      }
    }
    observed += pairSum / (values.length - 1);
  }
  let expected = 0;
  for (let i = 0; i < n; i += 1) {
    for (let j = 0; j < n; j += 1) {
      if (i === j) continue;
      expected += disagreementMetric(level, all[i], all[j]);
    }
  }
  expected /= n - 1;
  if (expected === 0) return 1;
  return 1 - observed / expected;
}

test('perfect agreement is alpha one for every level', () => {
  const units = Array.from({ length: 6 }, (_value, index) => unit(`u${index}`, { A: index % 3, B: index % 3 }));
  for (const level of ['nominal', 'ordinal', 'interval', 'ratio'] as AgreementLevel[]) {
    const result = krippendorffAlpha(units, level);
    assert.equal(result.defined, true);
    assert.ok(Math.abs(result.alpha - 1) < 1e-12, level);
    assert.match(result.interpretation, /agree closely/i);
  }
});

test('alpha matches an independent pairwise reference for nominal and interval data', () => {
  const units: RatingUnit[] = [
    unit('1', { A: 1, B: 2, C: 3 }),
    unit('2', { A: 1, B: 2 }),
    unit('3', { B: 3, C: 3, D: 4 }),
    unit('4', { A: 2, C: 2, D: 5 }),
    unit('5', { A: 1, B: 1, C: 2, D: 4 }),
    unit('6', { B: 4, C: 4 }),
    unit('7', { A: 5, D: 5, C: 1 }),
  ];
  for (const level of ['nominal', 'interval'] as AgreementLevel[]) {
    const result = krippendorffAlpha(units, level);
    assert.ok(Math.abs(result.alpha - naiveAlpha(units, level)) < 1e-9, level);
    assert.ok(result.alpha > -1 && result.alpha < 1);
  }
});

test('units with a single rating are ignored and missing raters do not distort the count', () => {
  const units: RatingUnit[] = [
    unit('1', { A: 2, B: null, C: undefined }),
    unit('2', { A: 1, B: 1, C: 1 }),
    unit('3', { A: 3, B: 3 }),
  ];
  const result = krippendorffAlpha(units, 'interval');
  assert.equal(result.units, 2);
  assert.equal(result.raters, 3);
  assert.equal(result.pairableRatings, 5);
  assert.ok(Math.abs(result.alpha - 1) < 1e-12);
});

test('disagreement lowers alpha and ordinal tolerance is metric-specific', () => {
  const agreeing = krippendorffAlpha([
    unit('1', { A: 1, B: 1 }),
    unit('2', { A: 2, B: 2 }),
    unit('3', { A: 3, B: 3 }),
  ], 'interval');
  const disagreeing = krippendorffAlpha([
    unit('1', { A: 1, B: 3 }),
    unit('2', { A: 2, B: 2 }),
    unit('3', { A: 3, B: 1 }),
  ], 'interval');
  assert.ok(disagreeing.alpha < agreeing.alpha);
  assert.match(disagreeing.interpretation, /moderation|second look/i);
  assert.equal(disagreementMetric('nominal', 1, 2), 1);
  assert.equal(disagreementMetric('interval', 1, 3), 4);
  assert.equal(disagreementMetric('ratio', 1, 3), (2 / 4) ** 2);
  const ordinalSmall = disagreementMetric('ordinal', 1, 2, { values: [1, 2, 3], counts: [4, 4, 4] });
  const ordinalLarge = disagreementMetric('ordinal', 1, 3, { values: [1, 2, 3], counts: [4, 4, 4] });
  assert.ok(ordinalLarge > ordinalSmall);
});

test('sparse data is reported as undefined instead of a fake number', () => {
  const result = krippendorffAlpha([unit('1', { A: 4 })], 'nominal');
  assert.equal(result.defined, false);
  assert.equal(Number.isNaN(result.alpha), true);
  assert.match(result.interpretation, /Not enough ratings/i);
});

function simulateRaterData(trueSeverity: number[], seed = 11): RaterObservation[] {
  let state = seed;
  const random = () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
  };
  const observations: RaterObservation[] = [];
  const abilities = Array.from({ length: 40 }, (_value, index) => -2 + (4 * index) / 39);
  abilities.forEach((ability, submission) => {
    trueSeverity.forEach((severity, rater) => {
      if (random() < 0.25) return;
      const probability = 1 / (1 + Math.exp(-(ability - severity)));
      const score = Math.max(0, Math.min(10, Math.round(probability * 10)));
      observations.push({ submissionId: `s${submission}`, raterId: `R${rater}`, score, maxScore: 10 });
    });
  });
  return observations;
}

test('rater severity recovers the simulated marker offsets with a zero-sum constraint', () => {
  const trueSeverity = [-0.8, -0.4, 0, 0.2, 0.5, 0.9];
  const result = estimateRaterSeverity(simulateRaterData(trueSeverity));
  assert.equal(result.severities.length, 6);
  assert.equal(result.converged, true);
  assert.ok(Math.abs(result.zeroSum) < 1e-9, 'offsets are identified by their sum');
  const recovered = result.severities.map((entry) => entry.severity);
  assert.ok(pearson(recovered, trueSeverity) > 0.9, `correlation ${pearson(recovered, trueSeverity)}`);
  const harshest = result.severities.slice().sort((left, right) => right.severity - left.severity)[0];
  assert.equal(harshest.raterId, 'R5', 'the harshest simulated marker is recovered');
  const mostGenerous = result.severities.slice().sort((left, right) => left.severity - right.severity)[0];
  assert.equal(mostGenerous.raterId, 'R0');
  assert.ok(harshest.markDelta > 0, 'a harsh marker has a positive mark gap');
});

test('severity alerts are plain English and only fire for real outliers', () => {
  const trueSeverity = [-1.2, -0.5, 0, 0.3, 0.5, 1.4];
  const result = estimateRaterSeverity(simulateRaterData(trueSeverity, 5));
  const alerts = moderationAlerts(result, { severityThreshold: 0.3 });
  assert.ok(alerts.length >= 1);
  assert.ok(alerts.every((alert) => alert.raterId.startsWith('R')));
  assert.ok(alerts.some((alert) => alert.direction === 'harsher'));
  const banned = /IRT|2PL|3PL|Rasch|Fisher|Krippendorff|Cronbach|Newton|branch-and-bound|knapsack|logit|latent|theta|simplex|schema|DTO|standard deviation|heuristic/i;
  for (const alert of alerts) assert.equal(banned.test(alert.message), false, alert.message);
  assert.equal(banned.test(result.interpretation), false, result.interpretation);
  assert.match(alerts[0].message, /calibration/i);

  const tight = estimateRaterSeverity(simulateRaterData([0, 0.02, -0.02, 0.01], 9));
  assert.deepEqual(moderationAlerts(tight, { severityThreshold: 0.3 }), []);
  assert.match(tight.interpretation, /agree closely/i);
});

test('severity degrades gracefully with one rater or no ratings', () => {
  const single = estimateRaterSeverity([{ submissionId: 's1', raterId: 'R0', score: 5, maxScore: 10 }]);
  assert.equal(single.severities.length, 1);
  assert.equal(single.spread, 0);
  assert.equal(single.severities[0].severity, 0, 'a single marker is centred at zero');
  assert.match(single.interpretation, /second marker/i);

  const empty = estimateRaterSeverity([]);
  assert.deepEqual(empty.severities, []);
  assert.equal(empty.converged, true);
});
