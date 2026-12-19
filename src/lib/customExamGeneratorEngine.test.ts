import test from 'node:test';
import assert from 'node:assert/strict';
import { synthesizeCustomExamPaper, type CustomExamGenParams } from './customExamGeneratorEngine.ts';

function params(overrides: Partial<CustomExamGenParams> = {}): CustomExamGenParams {
  return {
    mode: 'scratch',
    board: 'IB MYP',
    subjectAndTopics: 'Biology — Osmosis and transport',
    totalMarks: 40,
    durationMinutes: 60,
    difficulty: 'Standard',
    questionMix: { mcq: true, structured: true, proofs: false },
    matchPastApproved: false,
    includeDiagrams: true,
    includeStimuli: true,
    includeYouTube: false,
    ...overrides,
  };
}

function allQuestions(exam: ReturnType<typeof synthesizeCustomExamPaper>) {
  return exam.sections.flatMap((section) => section.questions);
}

test('generates a complete paper with varied text stimuli', () => {
  const exam = synthesizeCustomExamPaper(params());
  assert.ok(exam.sections.length >= 1);
  const questions = allQuestions(exam);
  assert.ok(questions.length >= 3);
  assert.equal(exam.duration_minutes, 60);
  assert.equal(exam.total_marks, 40);

  const stimulated = questions.filter((question) => question.stimulus_text);
  assert.ok(stimulated.length >= 2);
  const kinds = new Set(stimulated.map((question) => question.stimulus_kind));
  assert.ok(kinds.size >= 2, [...kinds].join(','));
  for (const question of stimulated) {
    assert.ok(question.source && question.source.length > 30);
    assert.ok(question.stimulus_title);
  }
});

test('stimuli can be disabled while diagrams stay available', () => {
  const exam = synthesizeCustomExamPaper(params({ includeStimuli: false }));
  const questions = allQuestions(exam);
  assert.equal(questions.some((question) => question.stimulus_text), false);
  assert.ok(questions.some((question) => String(question.image_data_url || '').startsWith('data:image/svg+xml')));
});

test('variant mode keeps the base question count and marks', () => {
  const base = [
    { id: 'b1', prompt: 'Original one', marks: 5, question_type: 'long' },
    { id: 'b2', prompt: 'Original two', marks: 3, question_type: 'long' },
    { id: 'b3', prompt: 'Original three', marks: 4, question_type: 'long' },
  ];
  const exam = synthesizeCustomExamPaper(params({ mode: 'variant', baseAssessment: { title: 'Base', subject: 'Biology', questions: base } }));
  const questions = allQuestions(exam);
  assert.equal(questions.length, 3);
  assert.deepEqual(questions.map((question) => question.marks), [5, 3, 4]);
  assert.ok(questions.every((question) => question.prompt.includes('Variant Retake')));
});

test('weakness mode targets the underlying principle', () => {
  const base = [{ id: 'b1', prompt: 'Photo synthesis details', marks: 4, question_type: 'long' }];
  const exam = synthesizeCustomExamPaper(params({ mode: 'weakness', baseAssessment: { questions: base } }));
  assert.match(allQuestions(exam)[0].prompt, /Targeted Weakness Practice/);
});

test('proof mix and multiple choice produce their question types', () => {
  const exam = synthesizeCustomExamPaper(
    params({ questionMix: { mcq: true, structured: true, proofs: true }, includeDiagrams: false }),
  );
  const questions = allQuestions(exam);
  assert.equal(questions[0].question_type, 'multiple_choice');
  assert.ok(questions[0].options && questions[0].options.length >= 3);
  assert.ok(questions.some((question) => question.question_type === 'proof'));
});
