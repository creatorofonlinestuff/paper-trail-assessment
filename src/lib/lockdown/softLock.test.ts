import test from 'node:test';
import assert from 'node:assert/strict';
import { applyTeacherUnlock, evaluateSoftLock, normalizeStrictness } from './softLock';

test('OPEN mode logs but never locks', () => {
  const state = evaluateSoftLock({ strictness: 'OPEN', violationCount: 50 });
  assert.equal(state.locked, false);
  assert.equal(state.timerPaused, false);
});

test('SOFT_LOCK_DETERRENT locks on the second violation and pauses the timer', () => {
  const first = evaluateSoftLock({ strictness: 'SOFT_LOCK_DETERRENT', violationCount: 1 });
  assert.equal(first.locked, false);
  assert.equal(first.remainingStrikes, 1);

  const second = evaluateSoftLock({ strictness: 'SOFT_LOCK_DETERRENT', violationCount: 2 });
  assert.equal(second.locked, true);
  assert.equal(second.requiresTeacherUnlock, true);
  assert.equal(second.requiresProctorPin, false);
  assert.equal(second.timerPaused, true);
  assert.match(second.message, /locked/i);
});

test('pardoned violations reduce strikes', () => {
  const state = evaluateSoftLock({ strictness: 'SOFT_LOCK_DETERRENT', violationCount: 3, pardonedCount: 2 });
  assert.equal(state.strikes, 1);
  assert.equal(state.locked, false);
});

test('STRICT_LOCK locks immediately and requires the proctor PIN', () => {
  const state = evaluateSoftLock({ strictness: 'STRICT_LOCK', violationCount: 1 });
  assert.equal(state.locked, true);
  assert.equal(state.requiresProctorPin, true);
});

test('teacher unlock clears the lock only when it follows the last violation', () => {
  const locked = evaluateSoftLock({
    strictness: 'SOFT_LOCK_DETERRENT',
    violationCount: 2,
    lastViolationAt: 1000,
    teacherUnlockedAt: 900,
  });
  assert.equal(locked.locked, true, 'an unlock older than the violation must not clear it');

  const unlocked = evaluateSoftLock({
    strictness: 'SOFT_LOCK_DETERRENT',
    violationCount: 2,
    lastViolationAt: 1000,
    teacherUnlockedAt: 1500,
  });
  assert.equal(unlocked.locked, false);
});

test('applyTeacherUnlock works in soft mode and writes an audit entry', () => {
  const state = evaluateSoftLock({ strictness: 'SOFT_LOCK_DETERRENT', violationCount: 2 });
  const result = applyTeacherUnlock(state, [], { teacherId: 'teacher_1', reason: 'Wi-Fi dropped', now: 5000 });
  assert.equal(result.unlocked, true);
  assert.equal(result.state.locked, false);
  assert.equal(result.audit.length, 1);
  assert.equal(result.audit[0].action, 'unlock');
  assert.equal(result.audit[0].actor, 'teacher_1');
  assert.equal(result.audit[0].reason, 'Wi-Fi dropped');
});

test('strict unlock rejects a wrong proctor PIN', () => {
  const state = evaluateSoftLock({ strictness: 'STRICT_LOCK', violationCount: 1 });
  const rejected = applyTeacherUnlock(state, [], {
    teacherId: 'teacher_1',
    proctorPin: '0000',
    expectedProctorPin: '2468',
  });
  assert.equal(rejected.unlocked, false);
  assert.match(String(rejected.error), /proctor pin/i);
  assert.equal(rejected.state.locked, true);

  const accepted = applyTeacherUnlock(state, [], {
    teacherId: 'teacher_1',
    proctorPin: '2468',
    expectedProctorPin: '2468',
    now: 9000,
  });
  assert.equal(accepted.unlocked, true);
  assert.equal(accepted.audit[0].strikes, 1);
});

test('unknown strictness values fall back to the deterrent default', () => {
  assert.equal(normalizeStrictness('nonsense'), 'SOFT_LOCK_DETERRENT');
  assert.equal(normalizeStrictness('strict_lock'), 'STRICT_LOCK');
  assert.equal(normalizeStrictness(undefined), 'SOFT_LOCK_DETERRENT');
});
