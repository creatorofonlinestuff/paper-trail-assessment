import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeTimerState,
  computeInitialDeadline,
  computeServerClockOffsetMs,
  detectTimerMilestone,
  parseQuickTimeInput,
  previewTimingChange,
  suggestTimeLimit,
  computeClassPaceSummary,
  buildStudentCalmPaceHint,
  isUntimedLimit,
  TIMER_CONFIG,
  WARN_AT_MS,
  URGENT_AT_MS,
} from './examTimingEngine';

test('0-minute limit produces none state ("No time limit") and never triggers expiry', () => {
  const now = 1_700_000_000_000;
  const deadline = computeInitialDeadline(0, now);
  assert.ok(deadline.getTime() - now > 365 * 86_400_000, 'Sentinel deadline should be years in the future');

  const pastDeadlineState = computeTimerState({
    limitMinutes: 0,
    endsAt: new Date(now - 60_000).toISOString(), // even if legacy timestamp were past
    nowMs: now,
  });
  assert.equal(pastDeadlineState.state, 'none');
  assert.equal(pastDeadlineState.isUntimed, true);
  assert.equal(pastDeadlineState.primaryLabel, 'No time limit');
  assert.equal(isUntimedLimit(0, false), true);
  assert.equal(isUntimedLimit(45, true), true);
});

test('Timer state transitions accurately at 3:01, 2:59, 0:59, paused, and 0:00 using WARN_AT_MS config', () => {
  const now = 1_700_000_000_000;
  assert.equal(WARN_AT_MS, 180_000);
  assert.equal(URGENT_AT_MS, 60_000);
  assert.equal(TIMER_CONFIG.WARN_AT_MS, 180_000);

  // 3 min 01 sec -> normal (displays whole minutes, no distracting ticking seconds)
  const at301 = computeTimerState({
    limitMinutes: 30,
    endsAt: new Date(now + 181_000).toISOString(),
    nowMs: now,
  });
  assert.equal(at301.state, 'normal');
  assert.equal(at301.primaryLabel, '4 min');

  // 2 min 59 sec -> warning (switches to amber MM:SS under 3 min)
  const at259 = computeTimerState({
    limitMinutes: 30,
    endsAt: new Date(now + 179_000).toISOString(),
    nowMs: now,
  });
  assert.equal(at259.state, 'warning');
  assert.equal(at259.primaryLabel, '02:59');
  assert.equal(detectTimerMilestone('normal', 'warning', 0, 0), '3m');

  // 0 min 59 sec -> urgent (red alert <1m)
  const at059 = computeTimerState({
    limitMinutes: 30,
    endsAt: new Date(now + 59_000).toISOString(),
    nowMs: now,
  });
  assert.equal(at059.state, 'urgent');
  assert.equal(at059.primaryLabel, '00:59');
  assert.equal(detectTimerMilestone('warning', 'urgent', 0, 0), '1m');

  // Paused -> paused
  const paused = computeTimerState({
    limitMinutes: 30,
    endsAt: new Date(now + 120_000).toISOString(),
    isPaused: true,
    pausedRemainingSeconds: 185,
    nowMs: now,
  });
  assert.equal(paused.state, 'paused');
  assert.equal(paused.primaryLabel, 'Paused');
  assert.equal(detectTimerMilestone('warning', 'paused', 0, 0), 'paused');

  // 0 -> ended
  const ended = computeTimerState({
    limitMinutes: 30,
    endsAt: new Date(now - 500).toISOString(),
    nowMs: now,
  });
  assert.equal(ended.state, 'ended');
  assert.equal(ended.primaryLabel, "Time's up");
  assert.equal(detectTimerMilestone('urgent', 'ended', 0, 0), 'ended');

  // Extra time announcement triggers when extraMinutes rises
  assert.equal(detectTimerMilestone('warning', 'normal', 0, 5), 'extended');
});

test('Server clock offset neutralizes skewed local device clocks', () => {
  const realServerNow = 1_700_000_000_000;
  const skewedClientClock = realServerNow + 600_000; // student clock is 10 minutes fast!
  const offset = computeServerClockOffsetMs(realServerNow, skewedClientClock);
  assert.equal(offset, -600_000);

  // Ends 2 minutes after real server now (<3m warning)
  const endsAt = new Date(realServerNow + 120_000).toISOString();
  const state = computeTimerState({
    limitMinutes: 30,
    endsAt,
    serverOffsetMs: offset,
    nowMs: skewedClientClock,
  });
  assert.equal(state.state, 'warning');
  assert.equal(state.primaryLabel, '02:00');
});

test('parseQuickTimeInput handles integers, units, H:MM, 0, and clamps 0..300', () => {
  assert.equal(parseQuickTimeInput('45'), 45);
  assert.equal(parseQuickTimeInput('45m'), 45);
  assert.equal(parseQuickTimeInput('0:45'), 45);
  assert.equal(parseQuickTimeInput('1:30'), 90);
  assert.equal(parseQuickTimeInput('1.5h'), 90);
  assert.equal(parseQuickTimeInput('0'), 0);
  assert.equal(parseQuickTimeInput('no limit'), 0);
  assert.equal(parseQuickTimeInput('999'), 300);
  assert.equal(parseQuickTimeInput(''), null);
  assert.equal(parseQuickTimeInput('abc'), null);
});

test('previewTimingChange flags shortening below running elapsed time and honors accommodations', () => {
  const now = 1_700_000_000_000;
  const preview = previewTimingChange({
    mode: 'set_total',
    minutes: 15,
    previousDurationMinutes: 45,
    scope: 'all',
    attempts: [
      {
        id: 'att-1',
        student_id: 'stu-1',
        studentName: 'Maya',
        status: 'in_progress',
        started_at: new Date(now - 20 * 60_000).toISOString(), // 20 min elapsed > 15m!
      },
      {
        id: 'att-2',
        student_id: 'stu-2',
        studentName: 'Noah',
        status: 'in_progress',
        started_at: new Date(now - 20 * 60_000).toISOString(), // 1.5x accommodation -> 22.5 min effective!
      },
    ],
    accommodationsByStudent: { 'stu-2': 1.5 },
    nowMs: now,
  });

  assert.equal(preview.wouldExpireImmediatelyCount, 1); // Maya would end immediately, Noah has 23m effective
  assert.deepEqual(preview.affectedStudents, ['Maya']);
  assert.equal(preview.requiresConfirmation, true);
  assert.ok(preview.warningText.includes('already used up to 20 min'));
});

test('suggestTimeLimit deterministically models item difficulty and past history cleanly offline', () => {
  const suggestion = suggestTimeLimit([
    { question_type: 'section', prompt: 'Part A' },
    { question_type: 'multiple_choice', marks: 1, prompt: 'Pick the right derivative of x squared.' },
    { question_type: 'multiple_choice', marks: 2, prompt: 'Solve for x.' },
    { question_type: 'long', marks: 8, bloom_level: 'Evaluate', prompt: 'Evaluate the economic policy impacts over a decade.' },
  ]);

  assert.ok(suggestion.suggestedMinutes >= 15 && suggestion.suggestedMinutes % 5 === 0);
  assert.equal(suggestion.gradableCount, 3);
  assert.equal(suggestion.totalMarks, 11);
  assert.equal(suggestion.historyUsed, false);
  assert.ok(suggestion.explanation.includes('marks'));

  const withHistory = suggestTimeLimit([{ question_type: 'short', marks: 4, prompt: 'Explain osmosis.' }], 40);
  assert.equal(withHistory.historyUsed, true);
  assert.ok(withHistory.suggestedMinutes >= 20);
});

test('computeClassPaceSummary & buildStudentCalmPaceHint surface neutral actionable pacing', () => {
  const now = 1_700_000_000_000;
  const summary = computeClassPaceSummary({
    totalQuestions: 10,
    durationMinutes: 30,
    nowMs: now,
    students: [
      {
        attemptId: 'a1',
        studentId: 's1',
        studentName: 'Aria',
        status: 'in_progress',
        answeredCount: 8,
        startedAt: new Date(now - 26 * 60_000).toISOString(),
        endsAt: new Date(now + 4 * 60_000).toISOString(),
      },
      {
        attemptId: 'a2',
        studentId: 's2',
        studentName: 'Leo',
        status: 'in_progress',
        answeredCount: 2,
        startedAt: new Date(now - 26 * 60_000).toISOString(),
        endsAt: new Date(now + 4 * 60_000).toISOString(),
      },
    ],
  });

  assert.equal(summary.activeCount, 2);
  assert.equal(summary.onTrackCount, 1);
  assert.equal(summary.behindCount, 1);
  assert.deepEqual(summary.behindStudentAttemptIds, ['a2']);
  assert.ok(summary.suggestionAction && summary.suggestionAction.recommendedAddMinutes === 5);

  const studentHint = buildStudentCalmPaceHint({
    answeredCount: 5,
    totalQuestions: 10,
    remainingSeconds: 900,
    isUntimed: false,
    totalDurationSeconds: 1800,
  });
  assert.equal(studentHint, '5 of 10 done · 15 min left · On track');

  const untimedHint = buildStudentCalmPaceHint({
    answeredCount: 2,
    totalQuestions: 10,
    remainingSeconds: 0,
    isUntimed: true,
    totalDurationSeconds: 0,
  });
  assert.equal(untimedHint, '2 of 10 done · Take your time');
});
