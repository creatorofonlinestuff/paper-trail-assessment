import test from 'node:test';
import assert from 'node:assert/strict';
import { gradeObjectiveQuestion, isObjectiveQuestion, normalizeObjectiveType } from './objectiveGrading';

test('MCQ grades letters, indexes, prefixes, and full option text deterministically', () => {
  const question = {
    question_type: 'multiple_choice',
    options: ['Pascal (Pa)', 'Joule (J)', 'Watt (W)'],
    correct_option: 'A',
    marks: 2,
  };
  for (const answer of ['A', 'a', 'A) Pascal (Pa)', 'Pascal (Pa)', 0, '1']) {
    const result = gradeObjectiveQuestion(question, answer);
    assert.equal(result.verdict, 'correct', `expected "${answer}" to be correct`);
    assert.equal(result.awarded, 2);
  }
  const wrong = gradeObjectiveQuestion(question, 'B');
  assert.equal(wrong.verdict, 'incorrect');
  assert.equal(wrong.awarded, 0);
});

test('object-style options with a numeric correct option resolve correctly', () => {
  const question = {
    question_type: 'mcq',
    options: [
      { label: 'Mitochondrion', value: 'mito' },
      { label: 'Nucleus', value: 'nuc' },
    ],
    correct_option: 1,
    marks: 1,
  };
  assert.equal(gradeObjectiveQuestion(question, 'mito').verdict, 'incorrect');
  assert.equal(gradeObjectiveQuestion(question, 'Nucleus').verdict, 'correct');
  assert.equal(gradeObjectiveQuestion(question, 'nuc').verdict, 'correct');
});

test('true/false and numeric keys use the shared answer-key matcher', () => {
  const tf = { question_type: 'true_false', answer_key: 'True', marks: 1 };
  assert.equal(gradeObjectiveQuestion(tf, 'true').verdict, 'correct');
  assert.equal(gradeObjectiveQuestion(tf, 'false').verdict, 'incorrect');

  const numeric = { question_type: 'numeric', answer_key: '75', marks: 2 };
  assert.equal(gradeObjectiveQuestion(numeric, '75').verdict, 'correct');
  assert.equal(gradeObjectiveQuestion(numeric, '75.0000001').verdict, 'correct');
  assert.equal(gradeObjectiveQuestion(numeric, '50').verdict, 'incorrect');
});

test('ambiguous or open-ended items are left to the AI/teacher', () => {
  assert.equal(gradeObjectiveQuestion({ question_type: 'extended', marks: 8 }, 'essay').gradable, false);
  assert.equal(gradeObjectiveQuestion({ question_type: 'multiple_choice', options: ['a', 'b'], marks: 1 }, 'a').gradable, false);
  assert.equal(
    gradeObjectiveQuestion({ question_type: 'multiple_choice', options: ['a', 'b'], answer_key: 'b', marks: 1 }, 'B').gradable,
    true,
  );
});

test('type normalization recognizes common question-type aliases', () => {
  assert.equal(normalizeObjectiveType('MCQ'), 'multiple_choice');
  assert.equal(normalizeObjectiveType('true-false'), 'true_false');
  assert.equal(normalizeObjectiveType('multiple select'), 'multiple_select');
  assert.equal(isObjectiveQuestion({ question_type: 'numeric' }), true);
  assert.equal(isObjectiveQuestion({ question_type: 'essay' }), false);
  assert.equal(isObjectiveQuestion(null), false);
});
