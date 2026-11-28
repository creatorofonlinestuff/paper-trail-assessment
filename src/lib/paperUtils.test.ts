import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parsePaper,
  normalizeQuestionRowsForUpsert,
  answerMatchesKey,
  buildAssessmentSavePayload,
  buildGradingMatrix,
  buildResponsesCsv,
} from './paperUtils';
import { mutateWithColumnFallback, isAttemptLimitConstraintError } from './supabaseResilience';

test('mutateWithColumnFallback recovers from legacy assessments_attempt_limit_check (0 -> 50)', async () => {
  const calls: Array<Record<string, unknown>> = [];
  const payload = buildAssessmentSavePayload({
    ownerId: 'teacher-1',
    practiceOnly: false,
    form: { title: 'Unit Test Paper', multiple_attempts: true, attempt_limit: 0, duration_minutes: 60, status: 'draft' },
  });

  const res = await mutateWithColumnFallback(
    payload,
    ['delivery_mode', 'lockdown_url', 'practice_only', 'subject_label'],
    async (clean) => {
      calls.push({ ...clean });
      if (Number(clean.attempt_limit) === 0) {
        return {
          data: null,
          error: {
            code: '23514',
            message: 'new row for relation "assessments" violates check constraint "assessments_attempt_limit_check"',
          },
        };
      }
      return { data: { id: 'paper-123' }, error: null };
    },
  );

  assert.equal(res.error, null);
  assert.deepEqual(res.data, { id: 'paper-123' });
  assert.equal(res.usedAttemptLimitFallback, true);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].attempt_limit, 0);
  assert.equal(calls[1].attempt_limit, 50);
  assert.ok(res.strippedColumns?.some((item) => item.includes('assessments_attempt_limit_check')));
});

test('mutateWithColumnFallback strips unmigrated optional columns on PGRST204 and succeeds', async () => {
  const payload = buildAssessmentSavePayload({
    ownerId: 'teacher-1',
    practiceOnly: false,
    form: { title: 'Drift Paper', multiple_attempts: true, attempt_limit: 0 },
  });

  const res = await mutateWithColumnFallback(
    payload,
    ['delivery_mode', 'lockdown_url', 'practice_only', 'subject_label'],
    async (clean) => {
      if ('delivery_mode' in clean) {
        return {
          data: null,
          error: { code: 'PGRST204', message: "Could not find the 'delivery_mode' column of 'assessments' in the schema cache" },
        };
      }
      if ('practice_only' in clean) {
        return {
          data: null,
          error: { code: 'PGRST204', message: "Could not find the 'practice_only' column of 'assessments' in the schema cache" },
        };
      }
      return { data: { id: 'paper-456' }, error: null };
    },
  );

  assert.equal(res.error, null);
  assert.deepEqual(res.data, { id: 'paper-456' });
  assert.deepEqual(res.strippedColumns, ['delivery_mode', 'practice_only']);
});

test('isAttemptLimitConstraintError identifies code 23514 and constraint name', () => {
  assert.equal(
    isAttemptLimitConstraintError({
      code: '23514',
      message: 'new row for relation "assessments" violates check constraint "assessments_attempt_limit_check"',
    }),
    true,
  );
  assert.equal(isAttemptLimitConstraintError({ code: '42501', message: 'permission denied' }), false);
});

test('normalizeQuestionRowsForUpsert always assigns non-null string ids to prevent PostgREST null-id errors', () => {
  let seq = 0;
  const rows = normalizeQuestionRowsForUpsert(
    'assess-1',
    [
      { id: 'existing-q1', label: '1', prompt: 'Existing', source: '', question_type: 'long', marks: 4, options: [], criteria: [] },
      { label: '2', prompt: 'New question', source: '', question_type: 'short', marks: 2, options: [], criteria: [] },
    ],
    () => `generated-${++seq}`,
  );
  assert.equal(rows[0].id, 'existing-q1');
  assert.equal(rows[1].id, 'generated-1');
  assert.equal(rows[1].position, 1);
});

test('parsePaper splits numbered questions, marks, and MCQ options', () => {
  const parsed = parsePaper(
    '1. Explain scarcity in two sentences. [4 marks]\n2. Which resource is renewable?\nA) Solar\nB) Coal',
    [],
  );
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].marks, 4);
  assert.equal(parsed[1].question_type, 'multiple_choice');
  assert.deepEqual(parsed[1].options, ['Solar', 'Coal']);
});

test('answerMatchesKey grades objective question types accurately', () => {
  assert.equal(answerMatchesKey({ question_type: 'multiple_choice', answer_key: 'Solar', answer: 'solar' }), true);
  assert.equal(answerMatchesKey({ question_type: 'numeric', answer_key: '3.5', answer: '3.50' }), true);
  assert.equal(answerMatchesKey({ question_type: 'multiple_select', answer_key: 'A; B', answer: ['B', 'A'] }), true);
  assert.equal(answerMatchesKey({ question_type: 'long', answer_key: 'Any rubric', answer: 'Essay' }), null);
});

test('buildGradingMatrix computes Q-by-Q cells, totals, percentages, and publication flags', () => {
  const matrix = buildGradingMatrix({
    assessment: { results_published: false },
    questions: [
      { id: 'q1', position: 0, label: '1', marks: 4 },
      { id: 'q2', position: 1, label: '2', marks: 6 },
      { id: 'q3', position: 2, label: '3', marks: 5 },
    ],
    attempts: [
      {
        id: 'att-1',
        student_id: 'stu-1',
        student: { display_name: 'Asha' },
        status: 'submitted',
        started_at: '2026-01-01T10:00:00Z',
        submitted_at: '2026-01-01T10:25:00Z',
        ends_at: '2026-01-01T10:30:00Z',
        extra_time_minutes: 5,
        result_visibility_override: 'published',
      },
    ],
    responses: [
      { attempt_id: 'att-1', question_id: 'q1', answer: 'Full explanation', marks_awarded: 3.5, feedback: 'Clear reasoning' },
      { attempt_id: 'att-1', question_id: 'q2', answer: 'Draft notes' },
    ],
  });

  assert.equal(matrix.rows.length, 1);
  const row = matrix.rows[0];
  assert.equal(row.studentName, 'Asha');
  assert.equal(row.isPublished, true);
  assert.equal(row.totalAwarded, 3.5);
  assert.equal(row.maxMarks, 15);
  assert.equal(row.percent, 23);
  assert.equal(row.cells[0].status, 'graded');
  assert.equal(row.cells[0].marksAwarded, 3.5);
  assert.equal(row.cells[1].status, 'answered');
  assert.equal(row.cells[1].marksAwarded, null);
  assert.equal(row.cells[2].status, 'blank');
});

test('buildResponsesCsv escapes RFC-4180 quotes and neutralizes spreadsheet formula injection', () => {
  const csv = buildResponsesCsv({
    assessmentTitle: 'TEA "Mock" Paper',
    questions: [{ id: 'q1', position: 0, label: '1', prompt: 'Explain "scarcity"', marks: 4 }],
    attempts: [
      {
        id: 'att-1',
        student: { display_name: '=CMD()' },
        submitted_at: '2026-01-01T10:25:00Z',
      },
    ],
    responses: [{ attempt_id: 'att-1', question_id: 'q1', answer: '+1+1', marks_awarded: 4, feedback: '@good' }],
    includeMarks: true,
  });

  assert.ok(csv.includes('"\'=CMD()"'));
  assert.ok(csv.includes('"TEA ""Mock"" Paper"'));
  assert.ok(csv.includes('"\'+1+1"'));
  assert.ok(csv.includes('"\'@good"'));
});
