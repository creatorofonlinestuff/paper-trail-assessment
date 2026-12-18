import test from 'node:test';
import assert from 'node:assert/strict';
import {
  blockedLockdownShortcut,
  computeLockdownStatus,
  resolveLockdownPolicy,
} from './lockdownMode';

test('only lockdown delivery modes enable the custom lockdown', () => {
  for (const mode of ['focus', 'lockdown', 'papertrail_lockdown', 'SEALED']) {
    assert.equal(resolveLockdownPolicy(mode).enabled, true, mode);
  }
  for (const mode of ['browser', 'seb', 'external', '', null, undefined]) {
    assert.equal(resolveLockdownPolicy(mode).enabled, false, String(mode));
  }
});

test('sealed mode is flagged when resuming is disallowed', () => {
  const policy = resolveLockdownPolicy('focus', { resumeAllowed: false });
  assert.equal(policy.mode, 'sealed');
  assert.equal(policy.requireFullscreen, true);
  assert.equal(policy.guardUnload, true);
});

test('clipboard and context-menu guards follow the teacher setting', () => {
  assert.equal(resolveLockdownPolicy('focus', { blockClipboard: true }).blockClipboard, true);
  assert.equal(resolveLockdownPolicy('focus', { blockClipboard: false }).blockClipboard, false);
  assert.equal(resolveLockdownPolicy('browser', { blockClipboard: true }).blockClipboard, false);
});

test('devtools, print and save shortcuts are blocked only during lockdown', () => {
  const policy = resolveLockdownPolicy('focus');
  assert.match(blockedLockdownShortcut({ key: 'F12' }, policy) || '', /Developer tools/);
  assert.match(blockedLockdownShortcut({ key: 'I', ctrlKey: true, shiftKey: true }, policy) || '', /Developer tools/);
  assert.match(blockedLockdownShortcut({ key: 'u', metaKey: true }, policy) || '', /page source/);
  assert.match(blockedLockdownShortcut({ key: 'p', ctrlKey: true }, policy) || '', /Printing/);
  assert.match(blockedLockdownShortcut({ key: 's', ctrlKey: true }, policy) || '', /Saving/);
  assert.equal(blockedLockdownShortcut({ key: 'c', ctrlKey: true }, policy), null);
  assert.equal(blockedLockdownShortcut({ key: 'F12' }, resolveLockdownPolicy('browser')), null);
});

test('status escalates from attention to focused to sealed', () => {
  const policy = resolveLockdownPolicy('focus');
  const attention = computeLockdownStatus({ policy, fullscreen: false, activeStrikes: 0, maxStrikes: 3 });
  assert.equal(attention.level, 'attention');
  assert.equal(attention.strikesRemaining, 3);

  const focused = computeLockdownStatus({ policy, fullscreen: true, activeStrikes: 1, maxStrikes: 3 });
  assert.equal(focused.level, 'focused');
  assert.equal(focused.locked, false);
  assert.equal(focused.strikesRemaining, 2);

  const sealed = computeLockdownStatus({ policy, fullscreen: true, activeStrikes: 3, maxStrikes: 3 });
  assert.equal(sealed.level, 'sealed');
  assert.equal(sealed.locked, true);
});

test('submitting ends the lockdown status even with strikes', () => {
  const policy = resolveLockdownPolicy('focus');
  const status = computeLockdownStatus({ policy, fullscreen: false, activeStrikes: 9, submitted: true });
  assert.equal(status.level, 'off');
  assert.equal(status.locked, false);
  assert.equal(status.message, '');
});

test('a disabled policy never reports a lock', () => {
  const status = computeLockdownStatus({ policy: resolveLockdownPolicy('browser'), fullscreen: false });
  assert.equal(status.level, 'off');
  assert.equal(status.fullscreenRequired, false);
});
