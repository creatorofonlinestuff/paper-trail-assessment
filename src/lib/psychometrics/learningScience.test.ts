import test from 'node:test';
import assert from 'node:assert/strict';
import {
  continuousBktUpdate,
  gltrProfile,
  mfrmCalibrate,
  simulatedAnnealingAssemble,
  stylometricFingerprint,
  zipfMandelbrotFit,
  type AssemblyItem,
  type FacetRecord,
} from './learningScience.ts';

function near(actual: number, expected: number, tolerance = 1e-9): void {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} != ${expected} (tol ${tolerance})`);
}

/* Parity vectors produced by python/ai_backend/assessment_models.py. */

const RECORDS: FacetRecord[] = [
  ['s1', 't1', 'r1', 1], ['s1', 't2', 'r2', 0], ['s1', 't3', 'r3', 1],
  ['s2', 't1', 'r2', 1], ['s2', 't2', 'r3', 1], ['s2', 't3', 'r1', 0],
  ['s3', 't1', 'r3', 0], ['s3', 't2', 'r1', 1], ['s3', 't3', 'r2', 1],
  ['s4', 't1', 'r1', 1], ['s4', 't2', 'r2', 1], ['s4', 't3', 'r3', 0],
].map(([student, task, rater, score]) => ({ student: student as string, task: task as string, rater: rater as string, score: score as number }));

const REFERENCE = { the: 50, of: 40, and: 30, water: 12, cell: 10, osmosis: 4, membrane: 2, gradient: 1 };
const TOKENS = 'the water cell and the osmosis membrane of the cell gradient and water'.split(' ');

const ASSEMBLY_ITEMS: AssemblyItem[] = Array.from({ length: 12 }, (_, index) => {
  const i = index + 1;
  return { id: `i${i}`, marks: (i % 4) + 1, difficulty: 0.2 + i * 0.05, minutes: 5 + i, strand: ['algebra', 'geometry', 'stats'][i % 3] };
});
const ASSEMBLY_CONSTRAINTS = {
  itemCount: 6,
  targetMarks: 15,
  targetDifficulty: 0.55,
  maxMinutes: 70,
  requiredStrands: { algebra: 2, geometry: 2 },
  weights: { marks: 1, difficulty: 2, time: 1, coverage: 3 },
};

test('continuous BKT follows the power-law forgetting ODE then Bayes', () => {
  const correct = continuousBktUpdate({ pKnown: 0.5, pSlip: 0.1, pGuess: 0.2, pLearn: 0.1 }, true, 12);
  near(correct.retention, 0.816497);
  near(correct.pKnownAfterDecay, 0.408248);
  near(correct.pCorrect, 0.485774);
  near(correct.pKnownAfterObservation, 0.756367);
  near(correct.pKnownNext, 0.780731);
  assert.equal(correct.needsPractice, false);

  const wrong = continuousBktUpdate({ pKnown: 0.5, pSlip: 0.1, pGuess: 0.2, pLearn: 0.1 }, false, 120);
  near(wrong.retention, 0.408248);
  near(wrong.pKnownAfterDecay, 0.204124);
  near(wrong.pCorrect, 0.342887);
  near(wrong.pKnownAfterObservation, 0.031064);
  near(wrong.pKnownNext, 0.127957);
  assert.equal(wrong.needsPractice, true);
});

test('MFRM calibration matches Python facet by facet', () => {
  const result = mfrmCalibrate(RECORDS);
  assert.deepEqual(result.abilities, { s1: 0.382183, s2: 0.349013, s3: 0.349013, s4: 0.382183 });
  assert.deepEqual(result.difficulties, { t1: -0.62828, t2: -0.62828, t3: 0.159766 });
  assert.deepEqual(result.severities, { r1: -0.307119, r2: -0.307119, r3: 0.614238 });
  near(result.logLikelihood, -7.046997);
  assert.equal(result.iterations, 25);
  near(result.raterFit.r1.outfit, 0.6138);
  near(result.raterFit.r2.infit, 1.1609);
});

test('Zipf-Mandelbrot fit matches Python', () => {
  const fit = zipfMandelbrotFit([40, 21, 13, 9, 7, 5, 4, 3, 2, 2, 1, 1]);
  near(fit.s, 4.349195);
  near(fit.q, 7.65);
  near(fit.c, 426785.480317);
  near(fit.rSquared, 0.989296);
  assert.deepEqual(zipfMandelbrotFit([]), { s: 0, q: 0, c: 0, rSquared: 0 });
});

test('GLTR decile profile matches Python, including boundary ranks', () => {
  const profile = gltrProfile(TOKENS, REFERENCE);
  assert.deepEqual(profile.buckets, [3, 0, 0, 1, 0, 2, 2, 2, 2, 1]);
  near(profile.meanBucket, 4.923077);
  assert.equal(profile.tokens, 13);
  assert.ok(Math.abs(profile.fractions.reduce((sum, value) => sum + value, 0) - 1) < 1e-3);
});

test('stylometric fingerprint matches Python', () => {
  const fingerprint = stylometricFingerprint(TOKENS, REFERENCE);
  near(fingerprint.typeTokenRatio, 0.615385);
  near(fingerprint.hapaxFraction, 0.5);
  near(fingerprint.entropy, 2.8731);
  near(fingerprint.zipfMandelbrot.s, 1.097938);
});

test('simulated annealing assembly is deterministic and matches Python', () => {
  const result = simulatedAnnealingAssemble(ASSEMBLY_ITEMS, ASSEMBLY_CONSTRAINTS, 42, 200, 0.5, 0.01, 25);
  assert.deepEqual(result.selected, ['i1', 'i10', 'i11', 'i4', 'i6', 'i9']);
  near(result.energy, 0.000343);
  assert.equal(result.accepted, 106);
  const expectedTrace = [0.034583, 0.019753, 0.040816, 0.024583, 0.003472, 0.019753, 0.006352, 0.003472];
  result.trace.forEach((value, index) => near(value, expectedTrace[index]));

  const repeat = simulatedAnnealingAssemble(ASSEMBLY_ITEMS, ASSEMBLY_CONSTRAINTS, 7, 120);
  const again = simulatedAnnealingAssemble(ASSEMBLY_ITEMS, ASSEMBLY_CONSTRAINTS, 7, 120);
  assert.deepEqual([repeat.selected, repeat.energy, repeat.accepted], [again.selected, again.energy, again.accepted]);
  const different = simulatedAnnealingAssemble(ASSEMBLY_ITEMS, ASSEMBLY_CONSTRAINTS, 8, 120);
  assert.notDeepEqual(repeat.selected, different.selected);
});
