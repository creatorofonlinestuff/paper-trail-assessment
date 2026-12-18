import test from 'node:test';
import assert from 'node:assert/strict';
import { describeStudentTab, isStudentSurfaceActive } from './studentTabs';

test('My space owns the command center, including the enter-code flow', () => {
  for (const tab of ['home', 'enter']) {
    const descriptor = describeStudentTab(tab);
    assert.equal(descriptor.surface, 'command-center');
    assert.equal(descriptor.label, 'My space');
    assert.equal(descriptor.testId, 'student-home');
  }
});

test('My attempts is the dedicated attempt history, not the command center', () => {
  const home = describeStudentTab('home');
  const attempts = describeStudentTab('attempts');
  assert.equal(attempts.surface, 'attempt-history');
  assert.equal(attempts.testId, 'my-attempts');
  assert.notEqual(home.surface, attempts.surface);
  assert.notEqual(home.testId, attempts.testId);
});

test('every student tab maps to exactly one distinct surface owner', () => {
  const tabs = ['home', 'enter', 'attempts', 'practice', 'peer', 'resources', 'study', 'analytics', 'account'];
  const owners = new Map<string, Set<string>>();
  for (const tab of tabs) {
    const { surface } = describeStudentTab(tab);
    if (!owners.has(surface)) owners.set(surface, new Set());
    owners.get(surface)!.add(tab);
  }
  assert.deepEqual([...owners.get('command-center')!].sort(), ['enter', 'home']);
  assert.deepEqual([...owners.get('attempt-history')!], ['attempts']);
  for (const [surface, owned] of owners) {
    if (surface !== 'command-center') {
      assert.equal(owned.size, 1, `${surface} must have exactly one owner`);
    }
  }
});

test('unknown tabs fall back to My space and active-surface checks stay exclusive', () => {
  assert.equal(describeStudentTab('nonsense').surface, 'command-center');
  assert.equal(describeStudentTab(undefined).surface, 'command-center');
  assert.equal(isStudentSurfaceActive('attempts', 'attempt-history'), true);
  assert.equal(isStudentSurfaceActive('attempts', 'command-center'), false);
  assert.equal(isStudentSurfaceActive('home', 'command-center'), true);
});
