import test from 'node:test';
import assert from 'node:assert/strict';
import {
  auditPaperIntegrity,
  dedupeQuestions,
  ensureQuestionCount,
  findOffSubjectQuestions,
  isNearDuplicate,
  normalizePaperQuestions,
  normalizeStem,
  originalityGenerationDirective,
  scenarioAnchor,
  stemSimilarity,
  stemTokens,
  subjectDomain,
} from './paperIntegrity.ts';

test('normalisation strips markup, math delimiters and URLs', () => {
  const normalized = normalizeStem('Read **this** $x^2$ from https://example.com and [link](https://x.y) now!');
  assert.doesNotMatch(normalized, /https|example|x\^2|\[/);
  assert.match(normalized, /read/);
  assert.match(normalized, /now/);
  assert.deepEqual(stemTokens('the and of a'), []);
});

test('identical and number-swapped stems are near duplicates, different stems are not', () => {
  const base = 'A train travels 60 km in 2 hours. Calculate its average speed and explain the assumption.';
  const swapped = 'A train travels 90 km in 3 hours. Calculate its average speed and explain the assumption.';
  const different = 'A coastal town must decide how to allocate shelter space before a storm. Justify a fair rule.';
  assert.equal(stemSimilarity(base, base), 1);
  assert.ok(stemSimilarity(base, swapped) >= 0.7, String(stemSimilarity(base, swapped)));
  assert.ok(!isNearDuplicate(base, different));
});

test('dedupe keeps the first occurrence and reports the clone', () => {
  const questions = [
    { prompt: 'Explain why osmosis requires a partially permeable membrane.' },
    { prompt: 'Explain why osmosis requires a partially permeable membrane!' },
    { prompt: 'Evaluate the reliability of two rainfall datasets.' },
  ];
  const { kept, duplicates } = dedupeQuestions(questions);
  assert.equal(kept.length, 2);
  assert.equal(duplicates.length, 1);
  assert.equal(duplicates[0].secondIndex, 1);
  assert.equal(kept[0].prompt.includes('osmosis'), true);
});

test('exact question count: trims extras, fills missing slots and rejects duplicate fills', () => {
  const seed = [
    { prompt: 'Question one about kinematics in a cricket match.' },
    { prompt: 'Question two about kinematics in a cricket match.' },
    { prompt: 'Question three about a hospital dosage chart.' },
  ];
  const trimmed = ensureQuestionCount(seed, 2);
  assert.equal(trimmed.questions.length, 2);
  assert.equal(trimmed.trimmed.length, 1);

  const fresh = [
    'A bakery scales a recipe for a fundraiser and must convert units.',
    'A theatre crew budgets power for a new lighting rig.',
    'A pharmacy checks a dosage chart against a patient record.',
  ];
  let counter = 0;
  const filled = ensureQuestionCount(seed.slice(0, 1), 4, () => {
    // First candidate clones the seed; later ones are genuinely distinct.
    const prompt = counter === 0 ? 'Question one about kinematics in a cricket match.' : fresh[counter - 1];
    counter += 1;
    return prompt ? { prompt } : null;
  });
  assert.equal(filled.questions.length, 4);
  assert.equal(new Set(filled.questions.map((question) => question.prompt)).size, 4);

  const impossible = ensureQuestionCount(seed.slice(0, 1), 3, () => null);
  assert.equal(impossible.questions.length, 1);
});

test('subject domains and cliché guard', () => {
  assert.equal(subjectDomain('IB MYP Mathematics'), 'math');
  assert.equal(subjectDomain('Philosophy — ethics'), 'humanities');
  assert.equal(subjectDomain('Biology HL'), 'science');

  const philosophy = [{ prompt: 'Discuss the role of value in math when a proof fails.' }];
  assert.equal(findOffSubjectQuestions(philosophy, 'Philosophy').length, 1);
  assert.equal(findOffSubjectQuestions(philosophy, 'Mathematics').length, 0);

  const realPhilosophy = [{ prompt: 'Using a trolley problem, evaluate the role of value in math for an ethical decision.' }];
  assert.equal(findOffSubjectQuestions(realPhilosophy, 'Philosophy').length, 0);
});

test('integrity audit reports count, repetition and drift together', () => {
  const report = auditPaperIntegrity(
    [
      { prompt: 'Solve for x: 2x + 3 = 11.' },
      { prompt: 'Solve for x: 2x + 3 = 11.' },
    ],
    { expectedCount: 3, subject: 'Philosophy' },
  );
  assert.equal(report.ok, false);
  assert.equal(report.duplicates.length, 1);
  assert.equal(report.offSubject.length, 2);
  assert.ok(report.issues.length >= 3);
});

test('normalizePaperQuestions drops clones and drift, fills the shortfall and preserves section shape', () => {
  const paper = {
    sections: [
      {
        title: 'A',
        questions: [
          { prompt: 'Explain why osmosis requires a partially permeable membrane.' },
          { prompt: 'Explain why osmosis requires a partially permeable membrane!' },
        ],
      },
      { title: 'B', questions: [{ prompt: 'Solve for x: 2x + 3 = 11.' }] },
    ],
  };
  const pool = [
    'A bakery scales a recipe for a school fundraiser and must convert units.',
    'A theatre crew budgets power for a new lighting rig.',
    'A pharmacy checks a dosage chart against a patient record.',
  ];
  let next = 0;
  const result = normalizePaperQuestions(paper, {
    expectedCount: 4,
    subject: 'Philosophy',
    fill: () => (next < pool.length ? { prompt: pool[next++] } : null),
  });
  const questions = result.paper.sections.flatMap((section) => section.questions);
  assert.equal(result.paper.sections.length, 2);
  assert.equal(questions.length, 4);
  assert.equal(result.report.expectedCount, 4);
  assert.equal(result.report.addedCount, 3);
  assert.equal(result.report.trimmedCount, 0);
  assert.equal(result.changed, true);
  assert.equal(
    questions.some((question) => /solve for x/i.test(question.prompt)),
    false,
  );
  assert.equal(new Set(questions.map((question) => question.prompt)).size, 4);
});

test('the originality directive states the exact count and the banned stems', () => {
  const directive = originalityGenerationDirective({
    questionCount: 6,
    subject: 'IB Physics',
    board: 'IB DP',
    avoidPrompts: ['A block slides down a ramp.'],
  });
  assert.match(directive, /EXACTLY 6 questions/);
  assert.match(directive, /A block slides down a ramp\./);
  assert.match(directive, /IB DP/);
});

test('scenario anchors are deterministic and rotate across questions', () => {
  assert.equal(scenarioAnchor('Biology', 0), scenarioAnchor('Biology', 0));
  assert.notEqual(scenarioAnchor('Biology', 0), scenarioAnchor('Biology', 1));
});
