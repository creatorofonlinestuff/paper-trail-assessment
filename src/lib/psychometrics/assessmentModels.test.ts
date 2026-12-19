import test from 'node:test';
import assert from 'node:assert/strict';
import {
  angoffBoundaries,
  bktUpdate,
  burrowsDelta,
  buildTfIdf,
  conceptCoverage,
  cosineSimilarity,
  cronbachAlpha,
  detectDisorderedThresholds,
  distractorEfficiency,
  eapAbility,
  ebbinghausRetention,
  flagItemParameters,
  glicko2Update,
  gradedResponseProbabilities,
  grmExpectedScore,
  invert2x2Covariance,
  irt1plProbability,
  irt2plProbability,
  irt3plProbability,
  itemInformation,
  mahalanobisDistance,
  mantelHaenszel,
  mcdonaldOmega,
  merkleRoot,
  mfiSelectItem,
  optimizePaperBalance,
  pointBiserial,
  scheduleNextReview,
  sentenceLengthBurstiness,
  shannonEntropy,
  standardErrorOfTheta,
  stylometricDriftAdvisory,
  tccExpectedScore,
  updateMemoryStability,
  type CalibratedItem,
} from './assessmentModels.ts';
import { readModelInsights, writeModelInsights } from './modelInsightCache.ts';

/* 1-3: logistic IRT */
test('1PL: theta = b gives exactly 0.5 and difficulty extremes are flagged', () => {
  assert.equal(irt1plProbability(0.4, 0.4), 0.5);
  assert.ok(irt1plProbability(1, 0) > irt1plProbability(0, 0));
  assert.ok(flagItemParameters({ id: 'x', a: 1, b: 3 }).includes('floor_or_ceiling_difficulty'));
});

test('2PL: discrimination steepens the curve and invalid values are flagged', () => {
  assert.equal(irt2plProbability(0.7, 2, 0.7), 0.5);
  assert.ok(irt2plProbability(1.2, 2, 0) > irt2plProbability(1.2, 0.5, 0));
  assert.ok(flagItemParameters({ id: 'x', a: 0.3, b: 0 }).includes('low_discrimination'));
  assert.ok(flagItemParameters({ id: 'x', a: -1, b: 0 }).includes('negative_discrimination_check_key'));
});

test('3PL: guessing is clamped and forms the lower asymptote', () => {
  assert.ok(Math.abs(irt3plProbability(-50, 1, 0, 0.2) - 0.2) < 1e-6);
  assert.equal(irt3plProbability(-50, 1, 0, 0.9), 0.499);
  assert.ok(irt3plProbability(0, 1, 0, 0.2) > 0.2);
});

/* 4: GRM */
test('GRM: category probabilities sum to 1 and detect collapsed thresholds', () => {
  const probabilities = gradedResponseProbabilities(0.5, 1.4, [-1, 0, 1, 2]);
  assert.equal(probabilities.length, 5);
  assert.ok(Math.abs(probabilities.reduce((sum, p) => sum + p, 0) - 1) < 1e-4);
  assert.ok(grmExpectedScore(0.5, 1.4, [-1, 0, 1, 2]) > 0);
  assert.equal(detectDisorderedThresholds([-1, 0, 1]).disordered, false);
  const disordered = detectDisorderedThresholds([-1, 1, 0.5]);
  assert.equal(disordered.disordered, true);
  assert.deepEqual(disordered.pairs, [2]);
});

/* 5: MFI */
test('MFI: information peaks at difficulty and the best unadministered item wins', () => {
  assert.ok(Math.abs(itemInformation(0, 1, 0, 0) - 0.25 * 1.702 ** 2) < 1e-3);
  assert.ok(itemInformation(0, 1, 0, 0) > itemInformation(0, 1, 2, 0));
  const items: CalibratedItem[] = [
    { id: 'easy', a: 1, b: -2 },
    { id: 'target', a: 1, b: 0.1 },
    { id: 'hard', a: 1, b: 2.5 },
  ];
  const chosen = mfiSelectItem(0, items);
  assert.equal(chosen.item?.id, 'target');
  assert.equal(mfiSelectItem(0, items, ['target']).item?.id === 'target', false);
  assert.ok(standardErrorOfTheta(chosen.information) > 0);
  assert.equal(standardErrorOfTheta(0), Number.POSITIVE_INFINITY);
});

/* 6: EAP */
test('EAP: estimates are finite for perfect and zero scores, with a credible interval', () => {
  const items = [
    { correct: true, b: -0.5 },
    { correct: true, b: 0 },
    { correct: true, b: 0.5 },
  ];
  const allCorrect = eapAbility(items);
  assert.ok(allCorrect.theta > 0.5);
  assert.ok(Number.isFinite(allCorrect.posteriorStdDev));
  assert.ok(allCorrect.ci95[0] <= allCorrect.theta && allCorrect.theta <= allCorrect.ci95[1]);

  const allWrong = eapAbility(items.map((item) => ({ ...item, correct: false })));
  assert.ok(allWrong.theta < -0.5);

  const mixed = eapAbility([
    { correct: true, b: 0 },
    { correct: false, b: 0 },
  ]);
  assert.ok(Math.abs(mixed.theta) < 0.5);
});

/* 7-8: reliability */
test('Cronbach alpha: identical items give 1, noisy data gives lower, if-deleted is reported', () => {
  const perfect = cronbachAlpha([
    [1, 1, 1],
    [2, 2, 2],
    [3, 3, 3],
    [4, 4, 4],
  ]);
  assert.equal(perfect.alpha, 1);
  assert.equal(perfect.interpretation, 'strong');
  assert.equal(perfect.alphaIfDeleted.length, 3);

  const noisy = cronbachAlpha([
    [1, 4, 2],
    [3, 1, 5],
    [2, 5, 1],
    [5, 2, 4],
  ]);
  assert.ok(noisy.alpha < 1);
  assert.ok(noisy.alphaIfDeleted.every((value) => Number.isFinite(value)));
  assert.equal(cronbachAlpha([[1]]).alpha, 0);
});

test("McDonald's omega combines loadings and residuals", () => {
  const omega = mcdonaldOmega([0.8, 0.7], [0.36, 0.51]);
  assert.ok(Math.abs(omega - 0.7212) < 0.001);
  assert.equal(mcdonaldOmega([], []), 0);
});

/* 8: point-biserial */
test('point-biserial: an item aligned with the total discriminates more than a random one', () => {
  const aligned = pointBiserial([1, 0, 1, 0, 1, 0], [10, 2, 9, 3, 8, 1]);
  const random = pointBiserial([1, 1, 0, 0, 1, 0], [10, 2, 9, 3, 8, 1]);
  assert.ok(aligned > random);
  assert.ok(aligned > 0.5);
  assert.equal(pointBiserial([1, 1], [5, 6]), 0);
});

/* 9: Mantel-Haenszel */
test('Mantel-Haenszel: flags severe DIF as ETS category C', () => {
  const biased = mantelHaenszel([
    { a: 10, b: 2, c: 2, d: 10 },
    { a: 8, b: 3, c: 3, d: 9 },
  ]);
  assert.ok(biased.alphaMH > 1);
  assert.ok(biased.deltaMH < -1.5);
  assert.equal(biased.etsCategory, 'C');

  const neutral = mantelHaenszel([{ a: 5, b: 5, c: 5, d: 5 }]);
  assert.equal(neutral.alphaMH, 1);
  assert.equal(neutral.etsCategory, 'A');
});

/* 10: Angoff / TCC */
test('Angoff boundaries increase with mastery anchors', () => {
  const items: CalibratedItem[] = [
    { id: 'a', a: 1.2, b: -1 },
    { id: 'b', a: 1.0, b: 0 },
    { id: 'c', a: 0.9, b: 1 },
  ];
  const boundaries = angoffBoundaries(items, [2, -2, 0]);
  assert.deepEqual(boundaries.map((entry) => entry.theta), [-2, 0, 2]);
  assert.ok(boundaries[0].cutScore < boundaries[1].cutScore);
  assert.ok(boundaries[1].cutScore < boundaries[2].cutScore);
  assert.equal(tccExpectedScore(-2, items), boundaries[0].cutScore);
});

/* 11: Glicko-2 */
test('Glicko-2: a win raises rating, a loss lowers it, uncertainty shrinks', () => {
  const player = { mu: 0, phi: 1.5 };
  const opponent = { mu: 0.3, phi: 0.8 };
  const win = glicko2Update(player, opponent, 1);
  const loss = glicko2Update(player, opponent, 0);
  assert.ok(win.mu > player.mu);
  assert.ok(loss.mu < player.mu);
  assert.ok(win.phi < player.phi);
  assert.ok(win.expected > 0 && win.expected < 1);
});

/* 12: Burrows' Delta */
test("Burrows' Delta: identical profiles are 0 and drift is advisory", () => {
  const means = [1, 2, 3];
  const sds = [1, 1, 1];
  assert.equal(burrowsDelta([1, 2, 3], [1, 2, 3], means, sds), 0);
  const delta = burrowsDelta([1, 5, 3], [1, 2, 3], means, sds);
  assert.ok(delta > 0);
  assert.equal(stylometricDriftAdvisory(1).drift, false);
  assert.equal(stylometricDriftAdvisory(3).drift, true);
  assert.match(stylometricDriftAdvisory(3).note, /advisory|not an accusation/i);
});

/* 13: Mahalanobis */
test('Mahalanobis distance: identity covariance equals Euclidean distance', () => {
  const identity = [
    [1, 0],
    [0, 1],
  ];
  assert.ok(Math.abs(mahalanobisDistance([3, 4], [0, 0], identity) - 5) < 1e-6);
  assert.equal(mahalanobisDistance([2, 2], [2, 2], identity), 0);
  const inverse = invert2x2Covariance(4, 1, 3)!;
  assert.ok(mahalanobisDistance([1, 1], [0, 0], inverse) > 0);
  assert.equal(invert2x2Covariance(1, 1, 1), null);
});

/* 14: entropy & burstiness */
test('Shannon entropy and sentence burstiness match their definitions', () => {
  assert.equal(shannonEntropy(['a', 'a', 'b', 'b']), 1);
  assert.equal(shannonEntropy(['a', 'b', 'c', 'd']), 2);
  assert.equal(shannonEntropy([]), 0);

  assert.equal(sentenceLengthBurstiness([10, 10, 10]), -1);
  const bursty = sentenceLengthBurstiness([1, 2, 3, 4, 100]);
  assert.ok(bursty > 0 && bursty <= 1);
  assert.ok(sentenceLengthBurstiness([1, 2]) >= -1);
});

/* 15: Merkle chain */
test('Merkle root is deterministic, order-sensitive and changes with any leaf', async () => {
  const empty = await merkleRoot([]);
  assert.equal(empty, 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  const first = await merkleRoot(['rev1', 'rev2', 'rev3']);
  assert.equal(first, await merkleRoot(['rev1', 'rev2', 'rev3']));
  assert.notEqual(first, await merkleRoot(['rev2', 'rev1', 'rev3']));
  assert.notEqual(first, await merkleRoot(['rev1', 'rev2', 'rev3-edited']));
  assert.notEqual(await merkleRoot(['a']), await merkleRoot(['b']));
});

/* 16: BKT */
test('BKT: correct answers raise mastery, mistakes lower it, practice is requested under 0.85', () => {
  const state = { pKnown: 0.5, pSlip: 0.1, pGuess: 0.2, pLearn: 0.15 };
  const correct = bktUpdate(state, true);
  const incorrect = bktUpdate(state, false);
  assert.ok(correct.pKnown > state.pKnown);
  assert.ok(incorrect.pKnown < correct.pKnown);
  assert.ok(correct.pKnown <= 1 && incorrect.pKnown >= 0);
  assert.equal(correct.needsPractice, correct.pKnown < 0.85);
  assert.ok(correct.pCorrect > 0 && correct.pCorrect < 1);
});

/* 17: TF-IDF */
test('TF-IDF cosine and concept coverage measure rubric alignment', () => {
  const model = buildTfIdf([
    ['osmosis', 'water', 'membrane'],
    ['osmosis', 'gradient', 'water'],
    ['photosynthesis', 'chloroplast', 'light'],
    ['respiration', 'mitochondria', 'energy'],
  ]);
  assert.equal(cosineSimilarity(model.documentVectors[0], model.documentVectors[0]), 1);
  assert.ok(cosineSimilarity(model.documentVectors[0], model.documentVectors[1]) > 0);

  const coverage = conceptCoverage('Water moves by osmosis across the membrane.', [
    { id: 'premise', terms: ['osmosis'] },
    { id: 'mechanism', terms: ['membrane', 'gradient'] },
    { id: 'conclusion', terms: ['equilibrium'] },
  ]);
  assert.deepEqual(coverage.covered, ['premise', 'mechanism']);
  assert.deepEqual(coverage.missing, ['conclusion']);
  assert.ok(coverage.coverage > 0.6 && coverage.coverage < 0.7);
});

/* 18: Ebbinghaus */
test('Ebbinghaus: retention decays, reviews fire at the 0.80 threshold and success grows stability', () => {
  assert.ok(ebbinghausRetention(5, 10) < ebbinghausRetention(1, 10));
  assert.ok(Math.abs(ebbinghausRetention(10 * Math.log(1 / 0.8), 10) - 0.8) < 0.001);
  assert.equal(ebbinghausRetention(1, 0), 0);

  const good = updateMemoryStability(10, 1, 0.8);
  const poor = updateMemoryStability(10, 0.2, 0.8);
  assert.ok(good > 10);
  assert.ok(good > poor);

  const now = 1_700_000_000_000;
  assert.ok(scheduleNextReview(now, 10) > now);
  assert.equal(scheduleNextReview(now, 0), now);
});

/* 19: distractor efficiency */
test('distractor efficiency: uniform choices score higher than one dominant trap', () => {
  const uniform = distractorEfficiency({ keyCount: 20, distractorCounts: { A: 10, B: 10, C: 10 } });
  const dominant = distractorEfficiency({ keyCount: 20, distractorCounts: { A: 55, B: 2, C: 1 } });
  assert.ok(uniform.efficiency > dominant.efficiency);
  assert.ok(uniform.efficiency <= 1 && uniform.efficiency >= 0);
  assert.ok(dominant.flags.some((flag) => flag.startsWith('a_distractor_outpulls_the_key')));
  const implausible = distractorEfficiency({ keyCount: 50, distractorCounts: { A: 45, B: 1 } });
  assert.ok(implausible.flags.some((flag) => flag.includes('implausible_distractor:B')));
});

/* 20: knapsack */
test('paper balance optimizer respects time and topic caps and reports unmet targets', () => {
  const items = [
    { id: 'q1', information: 3, marks: 5, minutes: 8, topic: 'algebra' },
    { id: 'q2', information: 5, marks: 6, minutes: 6, topic: 'algebra' },
    { id: 'q3', information: 4, marks: 4, minutes: 5, topic: 'geometry' },
    { id: 'q4', information: 2, marks: 8, minutes: 2, topic: 'geometry' },
  ];
  const result = optimizePaperBalance(items, {
    maxMinutes: 14,
    totalMarks: 10,
    topicBounds: { algebra: { max: 1 }, geometry: { max: 1 } },
  });
  assert.ok(result.totalMinutes <= 14);
  assert.ok(result.topicCounts.algebra <= 1);
  assert.ok(result.topicCounts.geometry <= 1);
  assert.ok(result.selected.includes('q4'));
  assert.ok(result.unmet.length > 0);
});

test('model insights round-trip through safeLocalStore and recover from corruption', () => {
  const map = new Map<string, string>();
  const storage = {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
    removeItem: (key: string) => void map.delete(key),
  };
  const insight = {
    id: 'alpha',
    label: 'Test Consistency',
    plainLanguage: 'How well the questions agree with each other',
    formula: 'alpha = K/(K-1) * (1 - sum(item variance)/total variance)',
    variables: { alpha: 0.82, items: 12 },
    computedAtMs: 1,
  };
  assert.equal(writeModelInsights([insight], storage).ok, true);
  assert.deepEqual(readModelInsights(storage), [insight]);

  map.set('papertrail:model-insights:v1', '{corrupt');
  assert.deepEqual(readModelInsights(storage), []);
  assert.match(String(map.get('papertrail:model-insights:v1::corrupt')), /corrupt/);
});
