import test from 'node:test';
import assert from 'node:assert/strict';
import {
  apRubric,
  applyTeacherOverride,
  buildRubricCentroids,
  cosineSimilarity,
  customRubric,
  deserializeRubricCentroids,
  embedText,
  gradeFreeResponse,
  mypRubric,
  tokenizeForEmbedding,
  validateRubric,
  wilsonInterval,
} from './freeResponseGrader';

test('embeddings are deterministic, normalized and semantically ordered', () => {
  const base = embedText('Osmosis moves water across a semi-permeable membrane.');
  assert.deepEqual(base, embedText('Osmosis moves water across a semi-permeable membrane.'));
  const norm = Math.sqrt(base.reduce((sum, value) => sum + value * value, 0));
  assert.ok(Math.abs(norm - 1) < 1e-6);
  const related = embedText('Water crosses a membrane by osmosis.');
  const unrelated = embedText('The treaty of Versailles ended the war in 1919.');
  assert.ok(cosineSimilarity(base, related) > cosineSimilarity(base, unrelated));
  assert.deepEqual(embedText(''), embedText('').map(() => 0));
});

test('MYP, AP and custom board presets produce valid rubrics', () => {
  const myp = mypRubric();
  assert.equal(myp.board, 'ib-myp');
  assert.equal(myp.criteria.length, 4);
  assert.deepEqual(myp.criteria.map((criterion) => criterion.id), ['myp-a', 'myp-b', 'myp-c', 'myp-d']);
  assert.ok(myp.criteria.every((criterion) => criterion.maxMarks === 8 && criterion.bands.length === 5));
  assert.equal(validateRubric(myp).ok, true);

  const ap = apRubric();
  assert.equal(ap.board, 'ap');
  assert.equal(ap.criteria[0].maxMarks, 6);
  assert.equal(validateRubric(ap).ok, true);

  const custom = customRubric({
    id: 'school-essay',
    title: 'School essay rubric',
    boardLabel: 'Riverside Academy',
    criteria: [{ id: 'clarity', name: 'Clarity', maxMarks: 4 }],
  });
  assert.equal(custom.board, 'custom');
  assert.equal(custom.boardLabel, 'Riverside Academy');
  assert.equal(validateRubric(custom).ok, true);
});

test('rubric validation catches duplicate ids, empty bands and marks outside the maximum', () => {
  const broken = {
    id: 'broken',
    title: 'Broken',
    board: 'custom' as const,
    criteria: [
      { id: 'x', name: 'One', maxMarks: 4, bands: [{ label: 'top', marks: 9, descriptor: 'Too many.' }] },
      { id: 'x', name: 'Two', maxMarks: 0, bands: [] },
    ],
  };
  const result = validateRubric(broken);
  assert.equal(result.ok, false);
  assert.ok(result.issues.some((issue) => /Duplicate/.test(issue)));
  assert.ok(result.issues.some((issue) => /outside/.test(issue)));
  assert.ok(result.issues.some((issue) => /maxMarks/.test(issue)));
});

test('PQ rubric centroids serialize, restore and keep one byte per subspace', () => {
  const rubric = mypRubric();
  const model = buildRubricCentroids(rubric, { nowMs: 1234 });
  assert.equal(model.rubricId, 'myp-standard');
  assert.equal(model.criteria.length, 4);
  assert.equal(model.createdAtMs, 1234);
  assert.equal(model.criteria[0].bands[0].code.length, 8);
  assert.ok(model.pq.length > 0);
  const restored = deserializeRubricCentroids(JSON.stringify(model));
  assert.deepEqual(restored.criteria[0].bands[2].code, model.criteria[0].bands[2].code);
  assert.throws(() => deserializeRubricCentroids('{"v":2}'), /Not a Papertrail/);
});

const PHOTOSYNTHESIS = customRubric({
  id: 'bio-photosynthesis',
  title: 'Photosynthesis explanation',
  criteria: [
    {
      id: 'explain',
      name: 'Explaining photosynthesis',
      maxMarks: 6,
      bands: [
        { marks: 0, descriptor: 'No explanation of photosynthesis.' },
        { marks: 2, descriptor: 'Names sunlight, water and carbon dioxide but gives no process.' },
        {
          marks: 4,
          descriptor: 'Explains that chloroplasts use light energy to convert carbon dioxide and water into glucose and oxygen.',
        },
        {
          marks: 6,
          descriptor:
            'Explains light-dependent reactions in the thylakoid producing ATP and NADPH, and the Calvin cycle fixing carbon dioxide into glucose in the stroma, with oxygen released from water.',
        },
      ],
    },
  ],
});

const STRONG_ANSWER =
  'Chloroplasts absorb light in the thylakoid membranes, splitting water to release oxygen and making ATP and NADPH. The Calvin cycle in the stroma uses ATP and NADPH to fix carbon dioxide into glucose.';
const WEAK_ANSWER = 'Photosynthesis is when plants eat sunlight and make food.';

test('a developed answer outranks a vague one against the same rubric', () => {
  const strong = gradeFreeResponse({ responseId: 'r1', text: STRONG_ANSWER, rubric: PHOTOSYNTHESIS }, { nowMs: 10 });
  const weak = gradeFreeResponse({ responseId: 'r2', text: WEAK_ANSWER, rubric: PHOTOSYNTHESIS }, { nowMs: 10 });
  assert.ok(strong.criteria[0].awarded > weak.criteria[0].awarded);
  assert.ok(strong.percentage > weak.percentage);
  assert.ok(strong.criteria[0].topBands[0].similarity >= strong.criteria[0].topBands[1].similarity);
});

test('grades are deterministic and carry bounded confidence intervals', () => {
  const first = gradeFreeResponse({ responseId: 'r1', text: STRONG_ANSWER, rubric: PHOTOSYNTHESIS }, { nowMs: 10 });
  const second = gradeFreeResponse({ responseId: 'r1', text: STRONG_ANSWER, rubric: PHOTOSYNTHESIS }, { nowMs: 10 });
  assert.deepEqual(first, second);
  for (const criterion of first.criteria) {
    assert.ok(criterion.confidenceLow >= 0 && criterion.confidenceLow <= 1);
    assert.ok(criterion.confidenceHigh >= criterion.confidenceLow);
    assert.ok(criterion.confidence >= 0 && criterion.confidence <= 1);
    assert.equal(criterion.confidence, Number((1 - (criterion.confidenceHigh - criterion.confidenceLow)).toFixed(4)));
  }
  assert.equal(first.totalMax, 6);
  assert.equal(first.percentage, Number(((first.totalAwarded / 6) * 100).toFixed(1)));
});

test('SimHash flags plagiarism and collusion but not unrelated responses', () => {
  const rubric = apRubric();
  const shared = 'Mitochondria produce ATP through oxidative phosphorylation, using the electron transport chain and a proton gradient.';
  const grade = gradeFreeResponse(
    {
      responseId: 'r1',
      studentId: 'student-1',
      text: shared,
      rubric,
      peerResponses: [
        { responseId: 'r2', studentId: 'student-1', text: shared },
        { responseId: 'r3', studentId: 'student-2', text: shared },
        { responseId: 'r4', studentId: 'student-3', text: 'The French Revolution began in 1789 with the storming of the Bastille.' },
      ],
    },
    { nowMs: 20, plagiarismThreshold: 0.8 },
  );
  const kinds = grade.integrity.map((match) => `${match.referenceId}:${match.kind}`);
  assert.ok(kinds.includes('r2:plagiarism'));
  assert.ok(kinds.includes('r3:collusion'));
  assert.equal(grade.integrity.some((match) => match.referenceId === 'r4'), false);
  assert.ok(grade.integrity.every((match) => match.severity === 'high' && match.confidenceHigh >= match.similarity));
  assert.equal(grade.needsTeacherReview, true);
});

test('teacher overrides are validated, recorded and recompute totals', () => {
  const rubric = apRubric();
  const grade = gradeFreeResponse({ responseId: 'r1', text: 'A short thesis.', rubric }, { nowMs: 30 });
  const overridden = applyTeacherOverride(grade, {
    criterionId: 'ap-argument',
    marks: 3,
    teacherId: 'teacher-1',
    note: 'The thesis is defensible even if the evidence is thin.',
    atMs: 99,
  });
  assert.equal(overridden.criteria[0].awarded, 3);
  assert.equal(overridden.criteria[0].override?.teacherId, 'teacher-1');
  assert.equal(overridden.overrides.length, 1);
  assert.equal(overridden.totalAwarded, 3);
  assert.equal(overridden.needsTeacherReview, false);

  assert.throws(
    () => applyTeacherOverride(grade, { criterionId: 'ap-argument', marks: 99, teacherId: 't', note: 'x' }),
    RangeError,
  );
  assert.throws(
    () => applyTeacherOverride(grade, { criterionId: 'missing', marks: 1, teacherId: 't', note: 'x' }),
    /Unknown criterion/,
  );
  assert.throws(
    () => applyTeacherOverride(grade, { criterionId: 'ap-argument', marks: 1, teacherId: '', note: 'x' }),
    /teacher id/,
  );
  assert.throws(
    () => applyTeacherOverride(grade, { criterionId: 'ap-argument', marks: 1, teacherId: 't', note: '' }),
    /note/,
  );
});

test('the Wilson interval stays in [0,1] and narrows with more evidence', () => {
  const small = wilsonInterval(8, 10);
  const large = wilsonInterval(80, 100);
  assert.ok(small.low < 0.8 && small.high > 0.8);
  assert.ok(small.low >= 0 && small.high <= 1);
  assert.ok(large.high - large.low < small.high - small.low);
  const empty = wilsonInterval(0, 1);
  assert.equal(empty.low, 0);
  assert.ok(empty.high > 0.79 && empty.high < 0.8);
});

test('centroids trained for another rubric are rejected', () => {
  const model = buildRubricCentroids(mypRubric(), { nowMs: 1 });
  assert.throws(
    () => gradeFreeResponse({ responseId: 'r1', text: 'Hello', rubric: apRubric() }, { centroids: model, nowMs: 1 }),
    /Centroids were trained for/,
  );
});

test('tokenization adds bigrams and character n-grams', () => {
  const tokens = tokenizeForEmbedding('Water moves fast');
  assert.ok(tokens.includes('water'));
  assert.ok(tokens.includes('water_moves'));
  assert.ok(tokens.some((token) => token.startsWith('#')));
  assert.deepEqual(tokenizeForEmbedding(''), []);
  const noChars = tokenizeForEmbedding('Water moves fast', { charNgrams: false });
  assert.equal(noChars.some((token) => token.startsWith('#')), false);
});

test('cosine similarity is 0 when either vector is empty', () => {
  assert.equal(cosineSimilarity([0, 0, 0], [1, 2, 3]), 0);
  assert.equal(cosineSimilarity([], []), 0);
});

test('a very short response is always sent to teacher review', () => {
  const grade = gradeFreeResponse({ responseId: 'short', text: 'Sunlight.', rubric: mypRubric() }, { nowMs: 1 });
  assert.ok(grade.criteria.every((criterion) => criterion.needsReview));
  assert.equal(grade.needsTeacherReview, true);
});

test('band marks never exceed the criterion maximum', () => {
  const rubric = customRubric({
    id: 'capped',
    title: 'Capped',
    criteria: [{ id: 'c1', name: 'Capped', maxMarks: 4 }],
  });
  const grade = gradeFreeResponse({ responseId: 'r', text: STRONG_ANSWER, rubric }, { nowMs: 1 });
  for (const criterion of grade.criteria) {
    assert.ok(criterion.awarded <= criterion.maxMarks);
    assert.ok(criterion.topBands.every((band) => band.marks <= criterion.maxMarks));
  }
});

test('a peer with the same response id is never compared against itself', () => {
  const grade = gradeFreeResponse(
    {
      responseId: 'same',
      text: STRONG_ANSWER,
      rubric: PHOTOSYNTHESIS,
      peerResponses: [{ responseId: 'same', text: STRONG_ANSWER, studentId: 's1' }],
    },
    { nowMs: 1 },
  );
  assert.deepEqual(grade.integrity, []);
});

test('overrides supplied at grade time are applied', () => {
  const grade = gradeFreeResponse(
    { responseId: 'r', text: STRONG_ANSWER, rubric: PHOTOSYNTHESIS },
    {
      nowMs: 50,
      overrides: [{ criterionId: 'explain', marks: 5, teacherId: 't1', note: 'Reviewed', atMs: 51 }],
    },
  );
  assert.equal(grade.criteria[0].awarded, 5);
  assert.equal(grade.overrides.length, 1);
  assert.equal(grade.overrides[0].atMs, 51);
});

test('a custom rubric honors explicit band labels and exemplars', () => {
  const rubric = customRubric({
    id: 'exemplar',
    title: 'Exemplar',
    criteria: [
      {
        id: 'q',
        name: 'Quality',
        maxMarks: 5,
        bands: [
          { label: 'Exemplar', marks: 5, descriptor: 'Complete and precise.', exemplars: ['All steps shown with units.'] },
          { label: 'None', marks: 0, descriptor: 'Nothing.' },
        ],
      },
    ],
  });
  const model = buildRubricCentroids(rubric, { nowMs: 1 });
  assert.equal(model.criteria[0].bands[0].label, 'Exemplar');
  assert.equal(model.criteria[0].bands.length, 2);
  const grade = gradeFreeResponse(
    { responseId: 'r', text: 'All steps shown with units.', rubric },
    { nowMs: 1, centroids: model },
  );
  assert.equal(grade.totalMax, 5);
});
