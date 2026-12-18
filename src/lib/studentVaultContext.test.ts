import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildStrictnessRubric,
  buildStudentVaultEntryFromRequest,
  buildVaultContextDirective,
  inferStrictnessMode,
  legacyStrictnessForMode,
  normalizeStrictnessMode,
  normalizeStudentVaultState,
} from './studentVaultContext';

test('strictness modes normalize from product language', () => {
  assert.equal(normalizeStrictnessMode('foundation'), 'foundation');
  assert.equal(normalizeStrictnessMode('PYP daily check-in'), 'foundation');
  assert.equal(normalizeStrictnessMode('school unit test'), 'standard');
  assert.equal(normalizeStrictnessMode('MYP 4'), 'standard');
  assert.equal(normalizeStrictnessMode('board_exam_strict'), 'board_exam_strict');
  assert.equal(normalizeStrictnessMode('JEE competitive'), 'board_exam_strict');
  assert.equal(normalizeStrictnessMode('nonsense', 'standard'), 'standard');
});

test('inferStrictnessMode respects an explicit request first, then level clues', () => {
  assert.equal(inferStrictnessMode({ requested: 'foundation', gradeLevel: 'IB DP' }), 'foundation');
  assert.equal(inferStrictnessMode({ gradeLevel: 'Kindergarten', programme: 'IB PYP' }), 'foundation');
  assert.equal(inferStrictnessMode({ gradeLevel: 'Class 10 CBSE', examStakes: 'Final Exam' }), 'board_exam_strict');
  assert.equal(inferStrictnessMode({ gradeLevel: 'MYP 4', programme: 'IB MYP' }), 'standard');
  assert.equal(inferStrictnessMode({}), 'standard');
});

test('legacy strictness mapping preserves the existing prompt tiers', () => {
  assert.equal(legacyStrictnessForMode('foundation'), 'balanced');
  assert.equal(legacyStrictnessForMode('standard'), 'brutal_ib');
  assert.equal(legacyStrictnessForMode('board_exam_strict'), 'ultra_strict');
});

test('normalizeStudentVaultState accepts an array, a single object, or a JSON string', () => {
  const entry = {
    student_id: 'stu_904',
    grade_level: 'Class 10 CBSE',
    strictness_mode: 'board_exam_strict',
    subject: 'Physics',
  };
  for (const raw of [[entry], entry, JSON.stringify([entry])]) {
    const vault = normalizeStudentVaultState(raw);
    assert.equal(vault.length, 1);
    assert.equal(vault[0].subject, 'Physics');
    assert.equal(vault[0].strictnessMode, 'board_exam_strict');
  }
  assert.deepEqual(normalizeStudentVaultState('not json'), []);
  assert.deepEqual(normalizeStudentVaultState(null), []);
});

test('normalizeStudentVaultState caps entries and note payloads, dedupes errors, and drops junk', () => {
  const vault = normalizeStudentVaultState(
    Array.from({ length: 20 }, (_, i) => ({
      student_id: `s${i}`,
      subject: `Subject ${i}`,
      diagnostic_history: {
        recurring_errors: ['sign convention', 'sign convention', { misconceptionHint: 'skipped units' }],
      },
      raw_note_payload: 'x'.repeat(9000),
    })),
  );
  assert.equal(vault.length, 12);
  assert.deepEqual(vault[0].recurringErrors, ['sign convention', 'skipped units']);
  assert.equal(vault[0].rawNotePayload.length, 6000);

  const junk = normalizeStudentVaultState([{ student_id: 'only-an-id' }, null, 'x', 42]);
  assert.deepEqual(junk, []);
});

test('buildStudentVaultEntryFromRequest derives context from existing weak-spot fields', () => {
  const entry = buildStudentVaultEntryFromRequest({
    student_id: 'stu_1',
    grade: 'MYP 4',
    ib_programme: 'IB MYP',
    subject: 'Biology',
    topic: 'Enzymes',
    weak_spots: [
      { label: 'Q2', misconceptionHint: 'confuses denaturation with digestion', lostMarks: 2 },
      'forgets units',
    ],
    mastered_concepts: ['osmosis'],
    upload_streak_days: 4,
  });
  assert.ok(entry);
  const vault = normalizeStudentVaultState([entry]);
  assert.equal(vault[0].recurringErrors.length, 2);
  assert.match(vault[0].recurringErrors.join(' '), /denaturation/);
  assert.deepEqual(vault[0].masteredConcepts, ['osmosis']);
  assert.equal(vault[0].uploadStreakDays, 4);
  assert.equal(vault[0].strictnessMode, 'standard');
});

test('buildStudentVaultEntryFromRequest stays out of the way when a real array is supplied', () => {
  assert.equal(buildStudentVaultEntryFromRequest({ student_vault_state: [{ subject: 'Physics' }] }), null);
});

test('rubrics encode genuinely different levels of leniency', () => {
  const foundation = buildStrictnessRubric('foundation');
  const board = buildStrictnessRubric('board_exam_strict');
  assert.match(foundation.partialCredit, /generously/i);
  assert.match(foundation.feedbackStyle, /what is right/i);
  assert.match(board.deductions.join(' '), /no benefit of the doubt/i);
  assert.match(board.deductions.join(' '), /sign convention/i);
  assert.notDeepEqual(foundation.deductions, board.deductions);
});

test('directive carries recurring errors, level rubrics, fairness rules and a purpose hook', () => {
  const vault = normalizeStudentVaultState([
    {
      student_id: 'stu_904',
      grade_level: 'Class 10 CBSE',
      strictness_mode: 'board_exam_strict',
      subject: 'Physics',
      chapter: 'Light',
      diagnostic_history: { recurring_errors: ['forgets sign convention', 'skips ray labels'] },
    },
  ]);
  const maker = buildVaultContextDirective(vault, { purpose: 'maker' });
  assert.match(maker, /forgets sign convention/);
  assert.match(maker, /Board \/ competitive/);
  assert.match(maker, /MAKER APPLICATION/);
  assert.match(maker, /Never reveal, quote, or reference student_id/);
  assert.match(maker, /Strictness changes the evidence bar, never the maximum marks/);
  assert.doesNotMatch(maker, /stu_904/);

  const grader = buildVaultContextDirective(vault, { purpose: 'grader' });
  assert.match(grader, /GRADER APPLICATION/);
  assert.match(grader, /deduction table/);
});

test('an empty vault produces no directive', () => {
  assert.equal(buildVaultContextDirective([]), '');
});
