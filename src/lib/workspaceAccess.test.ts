import test from 'node:test';
import assert from 'node:assert/strict';
import {
  accessiblePortals,
  canAccessPortal,
  resolveInitialPortalTab,
  resolveWorkspaceCapabilities,
} from './workspaceAccess';

test('every user gets student and teacher portals', () => {
  const caps = resolveWorkspaceCapabilities({ role: 'student' });
  assert.deepEqual(accessiblePortals(caps), ['student', 'teacher']);
  assert.equal(canAccessPortal('student', caps), true);
  assert.equal(canAccessPortal('teacher', caps), true);
  assert.equal(canAccessPortal('admin', caps), false);
  assert.equal(canAccessPortal('it', caps), false);
});

test('admin capability unlocks admin and IT, IT staff unlocks only IT', () => {
  const admin = resolveWorkspaceCapabilities({ role: 'owner' });
  assert.deepEqual(admin, { isAdmin: true, isItStaff: true });
  assert.deepEqual(accessiblePortals(admin), ['student', 'teacher', 'admin', 'it']);

  const it = resolveWorkspaceCapabilities({ isItStaff: true });
  assert.deepEqual(it, { isAdmin: false, isItStaff: true });
  assert.deepEqual(accessiblePortals(it), ['student', 'teacher', 'it']);
});

test('requested portals are honoured only when accessible', () => {
  const student = resolveWorkspaceCapabilities({ role: 'student' });
  assert.equal(resolveInitialPortalTab({ capabilities: student, requested: 'teacher' }), 'teacher');
  assert.equal(resolveInitialPortalTab({ capabilities: student, requested: 'admin' }), 'student');
  assert.equal(resolveInitialPortalTab({ capabilities: student, requested: 'it' }), 'student');
  assert.equal(resolveInitialPortalTab({ capabilities: student, requested: 'nonsense' }), 'student');
});

test('sandbox overrides any portal deterministically', () => {
  const student = resolveWorkspaceCapabilities({ role: 'student' });
  assert.equal(resolveInitialPortalTab({ capabilities: student, requested: 'admin', sandbox: true }), 'admin');
  assert.equal(resolveInitialPortalTab({ capabilities: student, requested: 'it', sandbox: true }), 'it');
  assert.equal(resolveInitialPortalTab({ capabilities: student, requested: 'teacher', sandbox: true }), 'teacher');
});
