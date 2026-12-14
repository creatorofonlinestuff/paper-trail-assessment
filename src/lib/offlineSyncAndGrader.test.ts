import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeBackoffDelayMs,
  isRetryableHttpStatus,
  resolveSyncState,
  upsertQueuedTask,
} from './syncQueueEngine.ts';
import { gradeAssessmentOffline, gradeQuestionOffline } from './offlineGrader.ts';

test('resolveSyncState never claims synced when offline or when 503 tasks are queued', () => {
  const { tasks } = upsertQueuedTask([], {
    type: 'palette_refine',
    label: 'Refine palette',
    endpoint: '/api/ai/recommend-palettes',
    body: { mood: 'calm' },
    error: { code: 503, message: 'Service unavailable' },
  });

  const busy = resolveSyncState({
    online: true,
    demoMode: false,
    canOperateLocalFirst: true,
    storageLow: false,
    isSyncing: false,
    pendingUploads: 0,
    queuedTasks: tasks,
    lastProviderErrorCode: 503,
  });
  assert.equal(busy.state, 'provider_error');
  assert.match(busy.shortLabel, /1 improvement waiting/i);
  assert.doesNotMatch(busy.shortLabel, /503|cloud/i);
  assert.doesNotMatch(busy.headline, /503|cloud/i);
  assert.equal(busy.diagnosticCode, 503);

  const staged = resolveSyncState({
    online: true,
    demoMode: false,
    canOperateLocalFirst: true,
    storageLow: false,
    isSyncing: false,
    pendingUploads: 0,
    queuedTasks: [{ ...tasks[0], status: 'ready_to_apply', staged_result: { palettes: [] } }],
  });
  assert.equal(staged.state, 'ready_to_apply');
  assert.match(staged.shortLabel, /1 improvement ready/i);

  const offline = resolveSyncState({
    online: false,
    demoMode: false,
    canOperateLocalFirst: true,
    storageLow: false,
    isSyncing: false,
    pendingUploads: 0,
    queuedTasks: tasks,
  });
  assert.equal(offline.state, 'offline');
  assert.match(offline.headline, /local-first/i);

  const low = resolveSyncState({
    online: true,
    demoMode: false,
    canOperateLocalFirst: true,
    storageLow: true,
    isSyncing: false,
    pendingUploads: 0,
    queuedTasks: [],
  });
  assert.equal(low.state, 'storage_low');
});

test('upsertQueuedTask deduplicates identical in-flight tasks via idempotency key and computes increasing backoff', () => {
  const first = upsertQueuedTask([], {
    type: 'ai_grading',
    label: 'Cloud grading',
    endpoint: '/api/ai-learning',
    body: { id: 'attempt_1' },
    idempotencyKey: 'grade:attempt_1',
    nowMs: 1000,
  });
  assert.equal(first.deduplicated, false);
  assert.equal(first.tasks.length, 1);

  const second = upsertQueuedTask(first.tasks, {
    type: 'ai_grading',
    label: 'Cloud grading',
    endpoint: '/api/ai-learning',
    body: { id: 'attempt_1' },
    idempotencyKey: 'grade:attempt_1',
    nowMs: 2000,
  });
  assert.equal(second.deduplicated, true);
  assert.equal(second.tasks.length, 1);

  assert.equal(isRetryableHttpStatus(503), true);
  assert.equal(isRetryableHttpStatus(400), false);
  assert.ok(computeBackoffDelayMs(3, 0.5) > computeBackoffDelayMs(1, 0.5));
});

test('gradeAssessmentOffline clearly separates definitive MCQ, provisional short answer, and pending extended writing', () => {
  const report = gradeAssessmentOffline(
    [
      {
        id: 'q1',
        label: 'Q1',
        question_type: 'mcq',
        options: ['Ribosome', 'Mitochondrion', 'Golgi'],
        correct_option: 1,
        marks: 2,
      },
      {
        id: 'q2',
        label: 'Q2',
        question_type: 'short_answer',
        command_term: 'Explain',
        marks: 4,
        answer_key: 'Water moves by osmosis from higher to lower water potential across a partially permeable membrane causing plasmolysis.',
      },
      {
        id: 'q3',
        label: 'Q3',
        question_type: 'extended',
        marks: 10,
        answer_key: 'Evaluate cellular respiration efficiency under aerobic and anaerobic conditions.',
      },
    ],
    {
      q1: 'Mitochondrion',
      q2: 'Water moves by osmosis because the membrane allows it to leave.',
      q3: 'Aerobic respiration yields far more ATP than anaerobic respiration during sustained exercise.',
    },
  );

  assert.equal(report.items[0].status, 'definitive');
  assert.equal(report.items[0].score, 2);
  assert.equal(report.items[1].status, 'provisional');
  assert.ok((report.items[1].score ?? 0) > 0 && (report.items[1].score ?? 0) <= 4);
  assert.equal(report.items[2].status, 'pending_review');
  assert.equal(report.items[2].score, null);
  assert.match(report.achievement_level_status, /not finalized/i);
});

test('gradeQuestionOffline marks blank answer as insufficient_evidence and numeric tolerance as definitive', () => {
  const blank = gradeQuestionOffline({ id: 'b1', marks: 3, question_type: 'short_answer' }, '   ');
  assert.equal(blank.status, 'insufficient_evidence');
  assert.equal(blank.score, 0);

  const numOk = gradeQuestionOffline(
    { id: 'n1', marks: 2, question_type: 'numeric', answer_key: '9.81 m/s^2', numeric_tolerance: 0.05 },
    '9.8',
  );
  assert.equal(numOk.status, 'definitive');
  assert.equal(numOk.score, 2);
});
