import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_ITEM_PRIOR,
  auditItemDif,
  auditMantelHaenszel,
  calibrateMirtItem,
  classifyDrift,
  evaluateItemLogPosteriorDerivatives,
  predictMirtProbability,
  type GradedResponseObservation,
} from './calibrationDriftEngine.ts';

const close = (actual: number, expected: number, tolerance = 1e-6, message?: string) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, message ?? `${actual} != ${expected} (+/- ${tolerance})`);

function seededRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state += 0x6d2b79f5;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function normal(rng: () => number): number {
  const u1 = Math.max(1e-9, rng());
  const u2 = rng();
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}

test('analytic gradient and Hessian match central finite differences', () => {
  const observations: GradedResponseObservation[] = [
    { theta1: -1.4, theta2: 0.5, score: 0, weight: 1 },
    { theta1: -0.3, theta2: -0.8, score: 0.5, weight: 1.2 },
    { theta1: 0.6, theta2: 0.9, score: 1, weight: 1 },
    { theta1: 1.5, theta2: -0.2, score: 1, weight: 0.8 },
    { theta1: 0.1, theta2: 0.2, score: 0, weight: 1 },
  ];
  const phi: [number, number, number] = [1.25, 0.55, -0.35];
  const c = 0.2;
  const { gradient, hessian } = evaluateItemLogPosteriorDerivatives(phi, c, observations, DEFAULT_ITEM_PRIOR);
  const eps = 1e-6;

  for (let j = 0; j < 3; j += 1) {
    const plus = [...phi] as [number, number, number];
    const minus = [...phi] as [number, number, number];
    plus[j] += eps;
    minus[j] -= eps;
    const evalPlus = evaluateItemLogPosteriorDerivatives(plus, c, observations, DEFAULT_ITEM_PRIOR);
    const evalMinus = evaluateItemLogPosteriorDerivatives(minus, c, observations, DEFAULT_ITEM_PRIOR);

    close(gradient[j], (evalPlus.logPosterior - evalMinus.logPosterior) / (2 * eps), 1e-6, `gradient ${j}`);
    for (let k = 0; k < 3; k += 1) {
      close(hessian[j][k], (evalPlus.gradient[k] - evalMinus.gradient[k]) / (2 * eps), 1e-5, `hessian ${j},${k}`);
    }
  }
});

test('calibration recovers a synthetic 2D MIRT item and flags its drift', () => {
  const rng = seededRng(202612);
  const truth = { a1: 1.85, a2: 0.95, d: -2.4, c: 0.15 };
  const observations: GradedResponseObservation[] = [];
  for (let i = 0; i < 1600; i += 1) {
    const theta1 = normal(rng);
    const theta2 = normal(rng);
    const probability = predictMirtProbability(theta1, theta2, truth);
    observations.push({ theta1, theta2, score: rng() < probability ? 1 : 0 });
  }

  const result = calibrateMirtItem(
    { itemId: 'q_thermodynamics_04', a1: 1, a2: 0.4, d: 0, c: 0.15 },
    observations,
  );

  assert.equal(result.converged, true);
  close(result.calibrated.a1, truth.a1, 0.2, 'a1 recovery');
  close(result.calibrated.a2, truth.a2, 0.2, 'a2 recovery');
  close(result.calibrated.d, truth.d, 0.2, 'd recovery');
  assert.notEqual(result.driftFlag, 'stable');
  assert.ok(result.standardErrors.every((se) => Number.isFinite(se) && se > 0));
});

test('drift classification follows the documented Z bands', () => {
  assert.equal(classifyDrift(0.4), 'stable');
  assert.equal(classifyDrift(1.34), 'stable');
  assert.equal(classifyDrift(1.35), 'moderate_drift');
  assert.equal(classifyDrift(2.24), 'moderate_drift');
  assert.equal(classifyDrift(2.25), 'severe_drift');
});

test('logistic DIF grades a fair item A and a biased item C with quarantine', () => {
  const rng = seededRng(9911);
  const fair: GradedResponseObservation[] = [];
  const biased: GradedResponseObservation[] = [];
  for (let i = 0; i < 300; i += 1) {
    const group: 0 | 1 = i % 2 === 0 ? 0 : 1;
    const theta1 = (rng() - 0.5) * 3.6;
    const theta2 = (rng() - 0.5) * 3.6;

    const pFair = predictMirtProbability(theta1, theta2, { a1: 1.2, a2: 0.5, d: 0.1, c: 0 });
    fair.push({ theta1, theta2, score: rng() < pFair ? 1 : 0, group });

    const pBiased = predictMirtProbability(theta1, theta2, {
      a1: 1.2,
      a2: 0.5,
      d: group === 1 ? -1.85 : 0.1,
      c: 0,
    });
    biased.push({ theta1, theta2, score: rng() < pBiased ? 1 : 0, group });
  }

  const fairAudit = auditItemDif('item_fair_01', fair);
  assert.equal(fairAudit.etsGrade, 'A');
  assert.equal(fairAudit.quarantineRecommended, false);

  const biasedAudit = auditItemDif('item_biased_02', biased);
  assert.equal(biasedAudit.etsGrade, 'C');
  assert.equal(biasedAudit.quarantineRecommended, true);
  assert.ok(biasedAudit.uniformLogOdds < -1, `expected a large negative uniform DIF, got ${biasedAudit.uniformLogOdds}`);
  assert.ok(biasedAudit.etsDeltaEffect > 1.5);
});

test('Mantel-Haenszel DIF is null for matched groups and positive under focal disadvantage', () => {
  const base: Array<{ score: number; group: 0 | 1; band: number }> = [];
  for (let band = 0; band < 5; band += 1) {
    const probability = 0.25 + band * 0.12;
    const correct = Math.round(probability * 50);
    for (let i = 0; i < 50; i += 1) {
      base.push({ score: i < correct ? 1 : 0, group: 0, band });
      base.push({ score: i < correct ? 1 : 0, group: 1, band });
    }
  }
  const fair = auditMantelHaenszel('item_mh_fair', base);
  assert.ok(fair.strata > 0);
  assert.equal(fair.etsGrade, 'A');
  close(fair.etsDelta, 0, 1e-9);

  let focalSeen = 0;
  const biasedRows = base.map((row) => {
    if (row.group !== 1) return row;
    focalSeen += 1;
    return { ...row, score: row.score >= 0.5 && focalSeen % 2 === 0 ? 0 : row.score };
  });
  const biased = auditMantelHaenszel('item_mh_biased', biasedRows);
  assert.ok(biased.oddsRatio >= 0 && biased.oddsRatio < 1);
  assert.ok(biased.etsDelta >= 1.5, `expected a large positive ETS delta, got ${biased.etsDelta}`);
  assert.equal(biased.etsGrade, 'C');
});
