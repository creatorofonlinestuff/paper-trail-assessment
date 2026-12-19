import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_RETURN_MINUTES,
  MIN_RETURN_MINUTES,
  answerChangedSinceReturn,
  buildReturnReport,
  clampReturnMinutes,
  normalizeAnswerForSnapshot,
  resolveReturnedRevision,
  shouldOfferReturn,
  snapshotAnswers,
} from './attemptReturn.ts';

test('clampReturnMinutes keeps the custom timer inside the supported 1-240 minute window', () => {
  assert.equal(clampReturnMinutes(15), 15);
  assert.equal(clampReturnMinutes('30'), 30);
  assert.equal(clampReturnMinutes(0), MIN_RETURN_MINUTES);
  assert.equal(clampReturnMinutes(-5), MIN_RETURN_MINUTES);
  assert.equal(clampReturnMinutes(999), MAX_RETURN_MINUTES);
  assert.equal(clampReturnMinutes(12.6), 13);
  assert.equal(clampReturnMinutes('not-a-number'), 15);
  assert.equal(clampReturnMinutes(undefined, 20), 20);
});

test('buildReturnReport increments the return count, snapshots answers and clears the revised flag', () => {
  const previous = {
    returnedCount: 2,
    returnedAt: '2026-01-01T10:00:00.000Z',
    revisedAfterReturn: true,
    revisedAt: '2026-01-01T10:30:00.000Z',
    gradingSummary: { total: 12 },
  };
  const report = buildReturnReport(previous, {
    minutes: 25,
    note: 'Check Q2 units and Q3 base case',
    answers: { q1: 'first answer', q2: 'second' },
    returnedAt: '2026-02-02T09:00:00.000Z',
  });
  assert.equal(report.returnedCount, 3);
  assert.equal(report.returnedMinutes, 25);
  assert.equal(report.returnedAt, '2026-02-02T09:00:00.000Z');
  assert.equal(report.returnEndsAt, '2026-02-02T09:25:00.000Z');
  assert.equal(report.revisedAfterReturn, false);
  assert.equal(report.revisedAt, undefined);
  assert.deepEqual(report.gradingSummary, { total: 12 });
  assert.deepEqual(report.preReturnSnapshot, {
    savedAt: '2026-02-02T09:00:00.000Z',
    returnedMinutes: 25,
    note: 'Check Q2 units and Q3 base case',
    answers: { q1: 'first answer', q2: 'second' },
  });
});

test('buildReturnReport clamps the timer and truncates an oversized note', () => {
  const report = buildReturnReport(null, { minutes: 999, note: 'x'.repeat(900), answers: {} });
  assert.equal(report.returnedMinutes, MAX_RETURN_MINUTES);
  assert.equal(report.returnNote.length, 500);
  assert.equal(report.returnedCount, 1);
});

test('snapshots serialize strings, arrays and objects consistently', () => {
  assert.equal(normalizeAnswerForSnapshot('abc'), 'abc');
  assert.equal(normalizeAnswerForSnapshot(['a', 'b']), 'a, b');
  assert.equal(normalizeAnswerForSnapshot({ finalAssessment: 'done' }), '{"finalAssessment":"done"}');
  assert.equal(normalizeAnswerForSnapshot(null), '');
  assert.deepEqual(
    snapshotAnswers([
      { questionId: 'q1', answerJson: 'one' },
      { question_id: 'q2', answer: ['x', 'y'] },
    ]),
    { q1: 'one', q2: 'x, y' },
  );
});

test('answerChangedSinceReturn only flags questions present in the snapshot whose answer changed', () => {
  const snapshot = { q1: 'original', q2: 'unchanged' };
  assert.equal(answerChangedSinceReturn(snapshot, 'q1', 'revised'), true);
  assert.equal(answerChangedSinceReturn(snapshot, 'q2', 'unchanged'), false);
  assert.equal(answerChangedSinceReturn(snapshot, 'q3', 'brand new'), false);
  assert.equal(answerChangedSinceReturn(undefined, 'q1', 'revised'), false);
});

test('shouldOfferReturn covers submitted and time-up scripts only', () => {
  assert.equal(shouldOfferReturn('submitted'), true);
  assert.equal(shouldOfferReturn('time_up'), true);
  assert.equal(shouldOfferReturn('in_progress'), false);
  assert.equal(shouldOfferReturn('joined'), false);
  assert.equal(shouldOfferReturn(undefined), false);
});

test('resolveReturnedRevision is active while the returned attempt is reopened', () => {
  const nowMs = new Date('2026-03-03T12:00:00.000Z').getTime();
  const info = resolveReturnedRevision({
    attemptStatus: 'in_progress',
    endsAt: '2026-03-03T12:15:00.000Z',
    report: {
      returnedCount: 1,
      returnedAt: '2026-03-03T11:59:00.000Z',
      returnedMinutes: 16,
      returnNote: 'Fix Q4',
    },
    nowMs,
  });
  assert.equal(info.active, true);
  assert.equal(info.expired, false);
  assert.equal(info.remainingSeconds, 15 * 60);
  assert.equal(info.headline, 'Your teacher returned this paper for revision');
  assert.match(info.detail, /16 minute revision window/);
  assert.match(info.detail, /Fix Q4/);
});

test('resolveReturnedRevision reports an expired window and stays inactive without a return', () => {
  const expired = resolveReturnedRevision({
    attemptStatus: 'in_progress',
    endsAt: '2026-03-03T11:00:00.000Z',
    report: { returnedCount: 1, returnedAt: '2026-03-03T10:45:00.000Z', returnedMinutes: 15 },
    nowMs: new Date('2026-03-03T12:00:00.000Z').getTime(),
  });
  assert.equal(expired.active, true);
  assert.equal(expired.expired, true);
  assert.equal(expired.remainingSeconds, 0);
  assert.equal(expired.headline, 'Your revision window has ended');

  const untouched = resolveReturnedRevision({
    attemptStatus: 'submitted',
    endsAt: '2026-03-03T12:00:00.000Z',
    report: null,
  });
  assert.equal(untouched.active, false);
  assert.equal(untouched.headline, '');
});
