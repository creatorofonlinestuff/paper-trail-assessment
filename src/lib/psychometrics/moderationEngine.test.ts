import test from 'node:test';
import assert from 'node:assert/strict';
import {
  connectedRatingComponents,
  fitRaterParameters,
  moderateScores,
  normalizeRatings,
  roundMarksPreservingTotal,
  type ModerationRating,
} from './moderationEngine.ts';
import { krippendorffAlpha } from './raterAgreement.ts';

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randomMatrix(seed: number, scripts: number, raters: number, density: number, islands = false): ModerationRating[] {
  const random = mulberry32(seed);
  const ratings: ModerationRating[] = [];
  for (let script = 0; script < scripts; script += 1) {
    for (let rater = 0; rater < raters; rater += 1) {
      if (islands && (script < scripts / 2 ? rater >= raters / 2 : rater < raters / 2)) continue;
      if (random() > density) continue;
      const maxMarks = [4, 6, 10][script % 3];
      ratings.push({
        scriptId: `s${script}`,
        raterId: `R${rater}`,
        score: Math.round(random() * maxMarks),
        maxMarks,
      });
    }
  }
  return ratings;
}

test('the script-rater graph decomposes into connected islands', () => {
  const ratings: ModerationRating[] = [
    { scriptId: 'a', raterId: 'R1', score: 3, maxMarks: 5 },
    { scriptId: 'a', raterId: 'R2', score: 4, maxMarks: 5 },
    { scriptId: 'b', raterId: 'R2', score: 2, maxMarks: 5 },
    { scriptId: 'c', raterId: 'R3', score: 5, maxMarks: 5 },
    { scriptId: 'd', raterId: 'R4', score: 1, maxMarks: 5 },
    { scriptId: 'd', raterId: 'R3', score: 2, maxMarks: 5 },
  ];
  const graph = connectedRatingComponents(ratings);
  assert.equal(graph.components.length, 2);
  assert.deepEqual(graph.components[0].raterIds, ['R1', 'R2']);
  assert.deepEqual(graph.components[0].scriptIds, ['a', 'b']);
  assert.deepEqual(graph.components[1].raterIds, ['R3', 'R4']);
  assert.equal(graph.scriptComponent.get('c'), graph.scriptComponent.get('d'));
  assert.notEqual(graph.scriptComponent.get('a'), graph.scriptComponent.get('c'));
});

test('severities sum to zero and scales multiply to one inside every island', () => {
  for (const seed of [3, 11, 27]) {
    const ratings = randomMatrix(seed, 14, 5, 0.6, true);
    const fit = fitRaterParameters(ratings);
    assert.ok(fit.graph.components.length >= 2, `seed ${seed} should have islands`);
    for (const component of fit.graph.components) {
      const parameters = fit.parameters.filter((entry) => entry.componentId === component.id);
      const severitySum = parameters.reduce((sum, entry) => sum + entry.severity, 0);
      const scaleProduct = parameters.reduce((product, entry) => product * entry.scale, 1);
      assert.ok(Math.abs(severitySum) < 1e-10, `seed ${seed} ${component.id} severity sum ${severitySum}`);
      assert.ok(Math.abs(scaleProduct - 1) < 1e-10, `seed ${seed} ${component.id} scale product ${scaleProduct}`);
    }
  }
});

test('known marker offsets are recovered from overlapping scripts', () => {
  const random = mulberry32(42);
  const trueSeverity = [0.8, 0.4, 0, -0.3, -0.9];
  const ratings: ModerationRating[] = [];
  for (let script = 0; script < 80; script += 1) {
    const ability = random();
    for (let rater = 0; rater < trueSeverity.length; rater += 1) {
      if (random() < 0.3) continue;
      const maxMarks = 20;
      const z = Math.min(1, Math.max(0, ability - trueSeverity[rater] * 0.25 + (random() - 0.5) * 0.08));
      ratings.push({ scriptId: `s${script}`, raterId: `R${rater}`, score: Math.round(z * maxMarks), maxMarks });
    }
  }
  const fit = fitRaterParameters(ratings);
  const recovered = fit.parameters.map((entry) => entry.severity);
  const order = fit.parameters.map((entry) => entry.raterId);
  assert.deepEqual(order, ['R0', 'R1', 'R2', 'R3', 'R4']);
  const meanTrue = trueSeverity.reduce((sum, value) => sum + value, 0) / trueSeverity.length;
  const meanRecovered = recovered.reduce((sum, value) => sum + value, 0) / recovered.length;
  let numerator = 0;
  let left = 0;
  let right = 0;
  for (let index = 0; index < trueSeverity.length; index += 1) {
    const a = trueSeverity[index] - meanTrue;
    const b = recovered[index] - meanRecovered;
    numerator += a * b;
    left += a * a;
    right += b * b;
  }
  const correlation = numerator / Math.sqrt(left * right);
  assert.ok(correlation > 0.85, `correlation ${correlation}`);
  assert.ok(recovered[0] > recovered[4], 'the harshest marker is identified');
});

test('empirical Bayes shrinks a sparsely observed marker more than a well observed one', () => {
  const scenario = (count: number) => {
    const ratings: ModerationRating[] = [];
    for (let script = 0; script < 30; script += 1) {
      ratings.push({ scriptId: `s${script}`, raterId: 'Peer', score: 5, maxMarks: 10 });
    }
    for (let script = 0; script < count; script += 1) {
      ratings.push({ scriptId: `s${script}`, raterId: 'X', score: 10, maxMarks: 10 });
    }
    return fitRaterParameters(ratings).parameters.find((entry) => entry.raterId === 'X')!;
  };
  const oneRating = scenario(1);
  const manyRatings = scenario(20);
  assert.equal(oneRating.ratings, 1);
  assert.equal(oneRating.shrunk, true, 'the prior pulls a single rating');
  assert.ok(Math.abs(oneRating.severity) < 0.5, 'never fully trusts one rating');
  assert.ok(
    Math.abs(oneRating.severity) < Math.abs(manyRatings.severity),
    `one rating ${oneRating.severity} should shrink below twenty ${manyRatings.severity}`,
  );
});

test('moderated marks stay bounded, land on half marks and preserve the paper total', () => {
  const ratings = randomMatrix(9, 18, 4, 0.7);
  const report = moderateScores(ratings);
  assert.equal(report.ok, true);
  for (const script of report.scripts) {
    assert.ok(script.continuousMark >= 0 && script.continuousMark <= script.maxMarks + 1e-9);
    assert.ok(script.roundedMark >= 0 && script.roundedMark <= script.maxMarks + 1e-9);
    assert.ok(Math.abs(script.roundedMark * 2 - Math.round(script.roundedMark * 2)) < 1e-9, 'half-mark grid');
  }
  assert.ok(Math.abs(report.roundingDelta) <= 0.5 + 1e-9, `rounding delta ${report.roundingDelta}`);
});

test('minimum-distortion rounding keeps the total and prefers the closest scripts', () => {
  const tied = roundMarksPreservingTotal([
    { scriptId: 'a', marks: 2.2, maxMarks: 10 },
    { scriptId: 'b', marks: 2.2, maxMarks: 10 },
  ], 0.5);
  assert.deepEqual(tied.map((entry) => [entry.scriptId, entry.mark]), [['a', 2.5], ['b', 2]]);
  assert.ok(Math.abs(tied.reduce((sum, entry) => sum + entry.mark, 0) - 4.4) <= 0.25 + 1e-9);

  const spread = roundMarksPreservingTotal([
    { scriptId: 'a', marks: 2.1, maxMarks: 10 },
    { scriptId: 'b', marks: 2.2, maxMarks: 10 },
  ], 0.5);
  assert.equal(spread.find((entry) => entry.scriptId === 'b')!.mark, 2.5, 'the script closest to rounding up absorbs the adjustment');
  assert.equal(spread.find((entry) => entry.scriptId === 'a')!.mark, 2);
  const total = spread.reduce((sum, entry) => sum + entry.mark, 0);
  assert.ok(Math.abs(total - 4.3) <= 0.5 + 1e-9);
});

test('wide marker spreads are queued for a third marker', () => {
  const ratings: ModerationRating[] = [
    { scriptId: 'wide', raterId: 'A', score: 2, maxMarks: 10 },
    { scriptId: 'wide', raterId: 'B', score: 8, maxMarks: 10 },
    { scriptId: 'close-1', raterId: 'A', score: 5, maxMarks: 10 },
    { scriptId: 'close-1', raterId: 'B', score: 5, maxMarks: 10 },
    { scriptId: 'close-2', raterId: 'A', score: 6, maxMarks: 10 },
    { scriptId: 'close-2', raterId: 'B', score: 6, maxMarks: 10 },
    { scriptId: 'close-3', raterId: 'A', score: 4, maxMarks: 10 },
    { scriptId: 'close-3', raterId: 'B', score: 4, maxMarks: 10 },
  ];
  const report = moderateScores(ratings, { alphaThreshold: 0 });
  assert.deepEqual(report.arbitrationQueue, ['wide']);
  assert.match(report.scripts.find((script) => script.scriptId === 'wide')!.reasons[0], /differ by 60%/);

  // With the agreement trigger left on, low overall agreement widens the queue.
  const strict = moderateScores(ratings);
  assert.ok(strict.alpha < 0.67, `alpha ${strict.alpha}`);
  assert.equal(strict.arbitrationQueue.length, 4);
  assert.ok(strict.arbitrationQueue.includes('wide'));
  assert.ok(strict.scripts.find((script) => script.scriptId === 'close-1')!.reasons.some((reason) => /agreement is low/.test(reason)));
});

test('agreement is alpha one on exact agreement and matches the shared engine', () => {
  const ratings: ModerationRating[] = [];
  for (let script = 0; script < 10; script += 1) {
    for (const rater of ['A', 'B', 'C']) ratings.push({ scriptId: `s${script}`, raterId: rater, score: script % 6, maxMarks: 10 });
  }
  const report = moderateScores(ratings);
  assert.equal(report.alphaDefined, true);
  assert.ok(Math.abs(report.alpha - 1) < 1e-12);
  const units = [...new Set(ratings.map((entry) => entry.scriptId))].map((scriptId) => ({
    unitId: scriptId,
    ratings: Object.fromEntries(ratings.filter((entry) => entry.scriptId === scriptId).map((entry) => [entry.raterId, Math.round((entry.score / entry.maxMarks) * 100)])),
  }));
  assert.equal(report.alpha, krippendorffAlpha(units, 'ordinal').alpha);
  assert.match(report.summary, /agree closely/i);
});

test('a disconnected design warns instead of silently comparing incomparable markers', () => {
  const ratings = randomMatrix(5, 10, 4, 0.8, true);
  const report = moderateScores(ratings);
  assert.equal(report.disconnected, true);
  assert.ok(report.warnings.some((warning) => /never shared a script/i.test(warning)));
});

test('summaries are plain English and the report is deterministic', () => {
  const ratings = randomMatrix(17, 16, 4, 0.7);
  const first = moderateScores(ratings);
  const second = moderateScores(ratings);
  assert.deepEqual(first, second);
  const banned = /IRT|2PL|3PL|Rasch|Fisher|Krippendorff|Cronbach|Newton|branch-and-bound|knapsack|logit|latent|theta|simplex|schema|DTO|standard deviation|heuristic|deterministic|EMA|quorum|tariff/i;
  for (const line of [first.summary, ...first.insights, ...first.warnings]) {
    assert.equal(banned.test(line), false, line);
    assert.equal(/[αβγδθμσ]/.test(line), false, line);
  }
});

test('degenerate input returns an empty but valid report', () => {
  assert.deepEqual(normalizeRatings([]), []);
  assert.deepEqual(normalizeRatings([{ scriptId: '', raterId: 'A', score: 1, maxMarks: 2 }]), []);
  assert.deepEqual(normalizeRatings([{ scriptId: 's', raterId: 'A', score: 1, maxMarks: 0 }]), []);
  const report = moderateScores([]);
  assert.equal(report.ok, false);
  assert.deepEqual(report.scripts, []);
  assert.deepEqual(report.arbitrationQueue, []);
  assert.equal(report.alphaDefined, false);
  assert.match(report.summary, /Add two markers/i);
});
