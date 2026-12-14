import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applyPaperRandomization,
  evaluateSafeArithmetic,
} from './paperRandomizationEngine';

test('evaluateSafeArithmetic handles PEMDAS, sqrt, and rejects invalid/unsafe expressions', () => {
  assert.equal(evaluateSafeArithmetic('2 * (a + b)', { a: 3, b: 4 }), 14);
  assert.equal(evaluateSafeArithmetic('sqrt(a^2 + b^2)', { a: 3, b: 4 }), 5);
  assert.equal(evaluateSafeArithmetic('10 / 0', {}), null);
  assert.equal(evaluateSafeArithmetic('process.exit(1)', {}), null);
});

test('applyPaperRandomization honors lock_position, section boundaries, and parent-subpart grouping', () => {
  const canonical = [
    { id: 's1', question_type: 'section', prompt: 'Section 1' },
    { id: 'q1', question_type: 'long', prompt: 'Locked intro', lock_position: true },
    { id: 'q2', question_type: 'mcq', prompt: 'MCQ A', options: ['Red', 'Blue', 'Green'], answer_key: 'Blue' },
    { id: 'q3', question_type: 'long', prompt: 'Parent Q3' },
    { id: 'q3a', question_type: 'short', parent_id: 'q3', prompt: 'Subpart 3a' },
    { id: 'q4', question_type: 'short', prompt: 'Short Q4' },
  ];

  const run1 = applyPaperRandomization(canonical, { mode: 'shuffle', seed: 'student-101' });
  const run2 = applyPaperRandomization(canonical, { mode: 'shuffle', seed: 'student-101' });

  // Deterministic per seed
  assert.deepEqual(
    run1.questions.map((q) => q.id),
    run2.questions.map((q) => q.id),
  );
  // Section stays at 0, locked Q1 stays right after Section 1
  assert.equal(run1.questions[0].id, 's1');
  assert.equal(run1.questions[1].id, 'q1');
  // Subpart q3a remains immediately after q3
  const q3Idx = run1.questions.findIndex((q) => q.id === 'q3');
  assert.equal(run1.questions[q3Idx + 1].id, 'q3a');
  // Canonical array untouched
  assert.deepEqual(canonical[2].options, ['Red', 'Blue', 'Green']);
});

test('applyPaperRandomization resolves {{var:min:max}} and {{=expr}} templates deterministically', () => {
  const templated = [
    {
      id: 'v1',
      question_type: 'short',
      randomize_values: true,
      prompt: 'Find the area of a rectangle {{w:3:7}} cm by {{h:4:8}} cm.',
      answer_key: '{{=w * h}}',
      options: [],
    },
  ];
  const res = applyPaperRandomization(templated, { mode: 'ai_variants', seed: 'stu-A' });
  const promptMatch = res.questions[0].prompt.match(/(\d+) cm by (\d+) cm/);
  assert.ok(promptMatch);
  const expected = Number(promptMatch[1]) * Number(promptMatch[2]);
  assert.equal(res.questions[0].answer_key, String(expected));
});
