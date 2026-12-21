import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applySubjectPriors,
  bloomWeight,
  classifySubjectDomain,
  createMasteryState,
  decayMastery,
  estimateThetaEap,
  estimateThetaMap,
  gpcmCategoryProbabilities,
  gpcmExpectedScore,
  gpcmInformation,
  gpcmProbability,
  normalizeBloomLevel,
  retentionAfter,
  scheduleReview,
  selectNextItemByInformation,
  subjectAdaptiveProfile,
  updateMastery,
  type GpcmItem,
} from './subjectAdaptivity';

const items = [
  { id: 'easy', a: 1, b: -1.5, c: 0.1 },
  { id: 'mid', a: 1.2, b: 0, c: 0.15 },
  { id: 'hard', a: 1.5, b: 1.5, c: 0.05 },
];

const gpcmItem: GpcmItem = { id: 'essay', a: 1.1, thresholds: [-1.2, 0.2, 1.4] };

test('subjects classify into distinct domains and every domain has a profile', () => {
  assert.equal(classifySubjectDomain('Mathematics HL'), 'stem');
  assert.equal(classifySubjectDomain('Physics'), 'stem');
  assert.equal(classifySubjectDomain('English Language and Literature'), 'languages');
  assert.equal(classifySubjectDomain('History'), 'humanities');
  assert.equal(classifySubjectDomain('Visual Art'), 'arts');
  assert.equal(classifySubjectDomain('Economics'), 'social_sciences');
  assert.equal(classifySubjectDomain('Underwater Basket Weaving'), 'default');
  assert.equal(classifySubjectDomain(''), 'default');

  const stem = subjectAdaptiveProfile('Mathematics');
  const language = subjectAdaptiveProfile('English');
  assert.equal(stem.responseModel, '3pl');
  assert.equal(language.responseModel, 'gpcm');
  assert.notEqual(stem.thetaPrior.sd, language.thetaPrior.sd);
  assert.ok(language.passageComplexityWeight > stem.passageComplexityWeight);
  assert.ok(stem.guessingCap > language.guessingCap);
});

test('subject priors clamp item parameters into the calibrated range', () => {
  const stem = subjectAdaptiveProfile('Physics');
  const adjusted = applySubjectPriors({ id: 'q', a: 9, b: 9, c: 0.9 }, stem);
  assert.ok(adjusted.a <= 4 && adjusted.a > 0);
  assert.ok(adjusted.b <= 4);
  assert.equal(adjusted.c, stem.guessingCap);
  const language = subjectAdaptiveProfile('French');
  assert.ok(applySubjectPriors({ id: 'q', a: 1, b: 0, c: 0.5 }, language).c <= language.guessingCap);
});

test('Bloom levels normalise and weight by subject', () => {
  assert.equal(normalizeBloomLevel('analyse'), 'analyze');
  assert.equal(normalizeBloomLevel('Application'), 'apply');
  assert.equal(normalizeBloomLevel('AO3'), null);
  const arts = subjectAdaptiveProfile('Music');
  assert.ok(bloomWeight(arts, 'create') > bloomWeight(arts, 'remember'));
  const stem = subjectAdaptiveProfile('Chemistry');
  assert.ok(bloomWeight(stem, 'apply') > bloomWeight(stem, 'remember'));
});

test('EAP recovers ability from response patterns and tightens with more items', () => {
  const correct = estimateThetaEap(items, [1, 1, 1], { priorMean: 0, priorSd: 1 });
  const wrong = estimateThetaEap(items, [0, 0, 0], { priorMean: 0, priorSd: 1 });
  assert.ok(correct.theta > 0, `theta ${correct.theta}`);
  assert.ok(wrong.theta < 0, `theta ${wrong.theta}`);
  assert.ok(correct.se > 0 && correct.se < 1);
  assert.ok(correct.reliability > 0 && correct.reliability < 1);

  const short = estimateThetaEap(items.slice(0, 1), [1]);
  const long = estimateThetaEap([...items, ...items, ...items], [1, 1, 1, 1, 1, 1, 1, 1, 1]);
  assert.ok(long.se < short.se, `expected ${long.se} < ${short.se}`);

  const shifted = estimateThetaEap(items, [1, 1, 1], { priorMean: -2, priorSd: 1 });
  assert.ok(shifted.theta < correct.theta, 'a lower prior must pull the estimate down');
  const empty = estimateThetaEap([], [], { priorMean: 0.5, priorSd: 1.2 });
  assert.ok(Math.abs(empty.theta - 0.5) < 0.01, `expected prior mean, got ${empty.theta}`);
  assert.equal(empty.source, 'eap');
});

test('MAP agrees with EAP on a clear pattern and stays bounded', () => {
  const eap = estimateThetaEap(items, [1, 0, 0]);
  const map = estimateThetaMap(items, [1, 0, 0]);
  assert.ok(Math.abs(eap.theta - map.theta) < 0.35, `eap ${eap.theta} map ${map.theta}`);
  assert.equal(map.source, 'map');
  assert.ok(map.theta >= -6 && map.theta <= 6);
  assert.ok(map.se > 0);
  const extreme = estimateThetaMap(items, [1, 1, 1], { priorSd: 0.5 });
  assert.ok(extreme.theta <= 6);
});

test('GPCM probabilities form a distribution with monotone cumulative score', () => {
  for (const theta of [-3, -1, 0, 0.8, 3]) {
    const probabilities = gpcmCategoryProbabilities(theta, gpcmItem);
    assert.equal(probabilities.length, gpcmItem.thresholds.length + 1);
    assert.ok(Math.abs(probabilities.reduce((sum, value) => sum + value, 0) - 1) < 1e-12);
    assert.ok(probabilities.every((value) => value >= 0 && value <= 1));
    const expected = gpcmExpectedScore(theta, gpcmItem);
    assert.ok(expected >= 0 && expected <= gpcmItem.thresholds.length);
    assert.ok(gpcmProbability(theta, gpcmItem, 99) === probabilities[probabilities.length - 1]);
    assert.ok(gpcmInformation(theta, gpcmItem) >= 0);
  }
  assert.ok(gpcmExpectedScore(2, gpcmItem) > gpcmExpectedScore(-2, gpcmItem));
  assert.ok(gpcmInformation(0, gpcmItem) > gpcmInformation(6, gpcmItem));
  assert.equal(gpcmInformation(0, { id: 'flat', a: 0, thresholds: [] }), 0);
});

test('Fisher selection is deterministic, skips seen items and prefers the informative item', () => {
  const bank = [
    ...items,
    { id: 'flat', a: 0.2, b: 0, c: 0 },
    { id: 'seen', a: 4, b: 0, c: 0 },
  ];
  const first = selectNextItemByInformation(bank, 0, { seen: new Set(['seen']) });
  const second = selectNextItemByInformation(bank, 0, { seen: new Set(['seen']) });
  assert.deepEqual(first.map((entry) => entry.item.id), second.map((entry) => entry.item.id));
  assert.ok(!first.some((entry) => entry.item.id === 'seen'));
  assert.notEqual(first[0].item.id, 'flat');
  assert.ok(first[0].information >= first[1].information);

  const nearHard = selectNextItemByInformation(bank, 1.4)[0];
  assert.equal(nearHard.item.id, 'hard');

  const profile = subjectAdaptiveProfile('English');
  const adjusted = selectNextItemByInformation(bank, 0, { profile });
  assert.equal(adjusted.length, selectNextItemByInformation(bank, 0).length);
  assert.equal(selectNextItemByInformation(bank, 0, { limit: 2 }).length, 2);

  const exposure = new Map([['mid', 3]]);
  const capped = selectNextItemByInformation(bank, 0, { maxExposure: 3, exposureCounts: exposure });
  assert.ok(!capped.some((entry) => entry.item.id === 'mid'));
});

test('Ebbinghaus retention and review scheduling follow the closed form', () => {
  assert.ok(Math.abs(retentionAfter(0, 4) - 1) < 1e-12);
  assert.ok(Math.abs(retentionAfter(4, 4) - Math.exp(-1)) < 1e-12);
  assert.ok(retentionAfter(8, 4) < retentionAfter(4, 4));
  assert.ok(retentionAfter(4, 8) > retentionAfter(4, 4));

  const mastery = 0.9;
  const days = scheduleReview(mastery, 20, { targetRetention: 0.8 });
  assert.ok(Math.abs(days - -20 * Math.log(0.8 / mastery)) < 0.02);
  assert.equal(scheduleReview(mastery, 5, { targetRetention: 0.8 }), 1);
  assert.equal(scheduleReview(0.4, 5, { targetRetention: 0.8 }), 1);
  assert.ok(scheduleReview(0.99, 1000) <= 365);
  assert.ok(decayMastery(0.8, 10, 3) < 0.8);
  assert.ok(decayMastery(0.8, 10, 3) >= 0.02);
});

test('BKT plus forgetting updates mastery, stability and the next review', () => {
  const initial = createMasteryState(0.3, 1_000);
  const reviewMs = 1_000 + 2 * 86_400_000;
  const correct = updateMastery(initial, true, { nowMs: reviewMs });
  assert.ok(correct.mastery > initial.mastery);
  assert.ok(correct.stabilityDays > initial.stabilityDays);
  assert.ok(correct.retention < 1);
  assert.ok(correct.dueInDays >= 1);
  assert.equal(correct.lastReviewedMs, reviewMs);

  const lapse = updateMastery({ ...correct, lastReviewedMs: reviewMs }, false, { nowMs: reviewMs + 86_400_000 });
  assert.ok(lapse.mastery < correct.mastery);
  assert.ok(lapse.stabilityDays < correct.stabilityDays);
  assert.ok(lapse.stabilityDays >= 0.5);

  const sameTime = updateMastery(initial, true, { nowMs: 1_000, elapsedDays: 0 });
  assert.equal(sameTime.retention, 1);
  assert.ok(sameTime.mastery > initial.mastery);
});
