import test from 'node:test';
import assert from 'node:assert/strict';
import { buildCoachAssessmentContext, buildCoachContextBlock } from './coachContext';

const BUNDLE = {
  attempt: { id: 'attempt-1' },
  assessment: {
    id: 'assessment-1',
    title: 'Physics Midterm',
    subject: 'Physics',
    ib_programme: 'IB MYP 4–5',
    instructions: 'Answer all questions.',
  },
  questions: [
    {
      id: 'q1',
      label: '1.1',
      question_type: 'short_answer',
      marks: 4,
      prompt: 'Using Table 1, describe the motion.',
      source: 'Table 1: time vs distance',
      options: [],
      criterion_label: 'Criterion A',
      bloom_level: 'Analyze',
      answer_key: 'SECRET KEY SHOULD NEVER APPEAR',
      explanation: 'SECRET EXPLANATION',
    },
    {
      id: 'q2',
      label: '1.2',
      question_type: 'multiple_choice',
      marks: 2,
      prompt: 'Which quantity is a vector?',
      options: ['Speed', 'Velocity', 'Mass'],
      answer_key: 'Velocity',
    },
  ],
  responses: [
    { question_id: 'q1', answer: 'The distance increases steadily.', flagged: true },
    { question_id: 'q2', answer: 'B' },
  ],
};

test('builds a context that contains every question and stimulus', () => {
  const context = buildCoachAssessmentContext(BUNDLE);
  assert.ok(context);
  assert.equal(context!.questions.length, 2);
  assert.equal(context!.totalMarks, 6);
  assert.equal(context!.questions[0].label, '1.1');
  assert.match(context!.questions[0].stimulus, /Table 1/);
  assert.deepEqual(context!.questions[1].options, ['Speed', 'Velocity', 'Mass']);
});

test('never leaks answer keys or explanations', () => {
  const block = buildCoachContextBlock(buildCoachAssessmentContext(BUNDLE));
  assert.doesNotMatch(block, /SECRET KEY/);
  assert.doesNotMatch(block, /SECRET EXPLANATION/);
  assert.doesNotMatch(block, /"answer_key"/);
});

test('includes the student answers so the coach can respond to them', () => {
  const context = buildCoachAssessmentContext(BUNDLE);
  assert.equal(context!.questions[0].studentAnswer, 'The distance increases steadily.');
  assert.equal(context!.questions[0].flagged, true);
  assert.equal(context!.questions[1].studentAnswer, 'B');
});

test('returns null for empty or malformed bundles', () => {
  assert.equal(buildCoachAssessmentContext(null), null);
  assert.equal(buildCoachAssessmentContext({}), null);
  assert.equal(buildCoachAssessmentContext({ questions: [] }), null);
  assert.equal(buildCoachContextBlock(null), '');
});

test('the block carries the anti-leak instructions and caps its size', () => {
  const huge = {
    ...BUNDLE,
    questions: Array.from({ length: 200 }, (_, i) => ({
      id: `q${i}`,
      label: String(i + 1),
      marks: 2,
      prompt: 'x'.repeat(3000),
      source: 'y'.repeat(3000),
    })),
  };
  const block = buildCoachContextBlock(buildCoachAssessmentContext(huge));
  assert.match(block, /Never reveal answer keys/);
  assert.match(block, /never mention another student/);
  assert.ok(block.length <= 30_000);
});
