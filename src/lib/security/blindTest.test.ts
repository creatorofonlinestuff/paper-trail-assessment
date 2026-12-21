import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isBlindTest,
  resolveBlindTestAccess,
  sanitizeBlindTestMetadata,
  studentHasStarted,
  type BlindTestAttempt,
} from './blindTest';

const NOW = Date.UTC(2026, 11, 21, 10, 0, 0);
const paper = { ownerUid: 'teacher-1', sealUntilStart: true, scheduledStartAt: null };

const joinedAttempt: BlindTestAttempt = { studentUid: 'student-1', status: 'joined', startedAt: null };
const startedAttempt: BlindTestAttempt = {
  studentUid: 'student-1',
  status: 'in_progress',
  startedAt: new Date(NOW - 60_000),
};

test('an unstarted student sees metadata only but may start inside the window', () => {
  const access = resolveBlindTestAccess({ paper, viewer: { uid: 'student-1', role: 'student' }, attempt: joinedAttempt, nowMs: NOW });
  assert.equal(access.canViewQuestions, false);
  assert.equal(access.canStart, true);
  assert.equal(access.metadataOnly, false);
  assert.equal(access.reason, 'student-awaiting-start');

  const noAttempt = resolveBlindTestAccess({ paper, viewer: { uid: 'student-1', role: 'student' }, nowMs: NOW });
  assert.equal(noAttempt.canViewQuestions, false);
  assert.equal(noAttempt.canStart, true);
});

test('a started student sees the paper', () => {
  const access = resolveBlindTestAccess({ paper, viewer: { uid: 'student-1', role: 'student' }, attempt: startedAttempt, nowMs: NOW });
  assert.equal(access.canViewQuestions, true);
  assert.equal(access.canStart, false);
  assert.equal(access.reason, 'student-started');
  assert.equal(studentHasStarted(startedAttempt), true);
  assert.equal(studentHasStarted(joinedAttempt), false);
});

test('a scheduled window blocks starting but not metadata', () => {
  const future = { ...paper, scheduledStartAt: new Date(NOW + 3_600_000) };
  const access = resolveBlindTestAccess({ paper: future, viewer: { uid: 'student-1', role: 'student' }, attempt: joinedAttempt, nowMs: NOW });
  assert.equal(access.windowOpen, false);
  assert.equal(access.canStart, false);
  assert.equal(access.canViewQuestions, false);
});

test('administrators are blind even after the student started', () => {
  for (const role of ['admin', 'sub_admin'] as const) {
    const access = resolveBlindTestAccess({
      paper,
      viewer: { uid: 'admin-9', role },
      attempt: startedAttempt,
      nowMs: NOW,
    });
    assert.equal(access.canViewQuestions, false);
    assert.equal(access.metadataOnly, true);
    assert.equal(access.canEditSettings, false);
    assert.equal(access.reason, 'admin-blind-isolation');
  }
});

test('the owning teacher previews and edits, other teachers do not', () => {
  const owner = resolveBlindTestAccess({ paper, viewer: { uid: 'teacher-1', role: 'teacher' }, nowMs: NOW });
  assert.equal(owner.canViewQuestions, true);
  assert.equal(owner.canEditSettings, true);
  assert.equal(owner.metadataOnly, false);

  const other = resolveBlindTestAccess({ paper, viewer: { uid: 'teacher-2', role: 'teacher' }, nowMs: NOW });
  assert.equal(other.canViewQuestions, false);
  assert.equal(other.metadataOnly, true);
});

test('unsealed papers are not isolated', () => {
  const open = { ownerUid: 'teacher-1', sealUntilStart: false };
  assert.equal(isBlindTest(open), false);
  const admin = resolveBlindTestAccess({ paper: open, viewer: { uid: 'admin-9', role: 'admin' }, nowMs: NOW });
  assert.equal(admin.canViewQuestions, true);
  assert.equal(admin.metadataOnly, false);
});

test('admin metadata is a strict allowlist that cannot leak questions or keys', () => {
  const metadata = sanitizeBlindTestMetadata(
    {
      id: 'paper-1',
      title: 'Blind Biology Mock',
      owner_uid: 'teacher-1',
      status: 'open',
      seal_until_start: true,
      scheduled_start_at: new Date(NOW + 1000).toISOString(),
      duration_minutes: 90,
      attempt_limit: 1,
      instructions: 'SECRET INSTRUCTIONS',
      questions: [{ prompt: 'SECRET QUESTION', answer_key: 'SECRET KEY' }],
      answer_key: 'SECRET KEY',
    },
    12,
  );
  const serialized = JSON.stringify(metadata);
  assert.ok(!serialized.includes('SECRET'));
  assert.equal(metadata.participants, 12);
  assert.equal(metadata.questionsRedacted, true);
  assert.equal(metadata.sealed, true);
  assert.equal(metadata.durationMinutes, 90);
  assert.ok(metadata.note.length > 0);
});
