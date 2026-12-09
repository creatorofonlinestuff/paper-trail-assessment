import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_TEA_QUESTION_BANK,
  DEFAULT_TEA_STANDARDS,
  createEmptyTeaQuestionDraft,
  filterTeaQuestions,
  summarizeTeaCoverage,
  toBuilderQuestions,
  validateTeaQuestion,
} from './teaQuestionBank';

test('TEA Question Bank seeds standards with prerequisites and mixed approval states', () => {
  assert.ok(DEFAULT_TEA_STANDARDS.length >= 8);
  assert.ok(DEFAULT_TEA_QUESTION_BANK.some((q) => q.status === 'approved'));
  assert.ok(DEFAULT_TEA_QUESTION_BANK.some((q) => q.status === 'draft'));

  const byId = Object.fromEntries(DEFAULT_TEA_STANDARDS.map((s) => [s.id, s]));
  const mathItems = filterTeaQuestions(DEFAULT_TEA_QUESTION_BANK, byId, {
    domain: 'Mathematics',
    status: 'approved',
  });
  assert.ok(mathItems.length >= 3);
  assert.ok(mathItems.every((i) => i.status === 'approved'));

  const stretch = filterTeaQuestions(DEFAULT_TEA_QUESTION_BANK, byId, { tier: 'stretch' });
  assert.ok(stretch.length >= 2);
});

test('validateTeaQuestion enforces answerSpec, TEA standard tag, distinct MCQ options, and baseline seconds', () => {
  const empty = createEmptyTeaQuestionDraft();
  const res = validateTeaQuestion(empty);
  assert.equal(res.valid, false);
  assert.ok(res.errors.length >= 3);

  const validSample = DEFAULT_TEA_QUESTION_BANK[0];
  const okRes = validateTeaQuestion(validSample);
  assert.equal(okRes.valid, true);
  assert.equal(okRes.errors.length, 0);
});

test('summarizeTeaCoverage and toBuilderQuestions produce Paper Builder ready items', () => {
  const summary = summarizeTeaCoverage(DEFAULT_TEA_QUESTION_BANK, DEFAULT_TEA_STANDARDS);
  assert.equal(summary.totalItems, DEFAULT_TEA_QUESTION_BANK.length);
  assert.ok(summary.coveredStandards >= 6);

  const byId = Object.fromEntries(DEFAULT_TEA_STANDARDS.map((s) => [s.id, s]));
  const built = toBuilderQuestions(DEFAULT_TEA_QUESTION_BANK.slice(0, 2), byId);
  assert.equal(built.length, 2);
  assert.ok(built[0].source.includes('TEKS 7.4A'));
  assert.equal(built[0].options.length, 4);
});
