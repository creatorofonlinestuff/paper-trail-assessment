import test from 'node:test';
import assert from 'node:assert/strict';
import { clearWorkspaceSnapshot, readWorkspaceSnapshot, saveWorkspaceSnapshot, workspaceSnapshotKey } from './workspaceSnapshot.ts';
import type { SafeStorage } from './safeLocalStore.ts';

function memoryStorage() {
  const map = new Map<string, string>();
  const storage: SafeStorage = {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => void map.set(key, value),
    removeItem: (key) => void map.delete(key),
  };
  return { storage, map };
}

test('a workspace snapshot round-trips per session and heals from the backup slot', () => {
  const { storage, map } = memoryStorage();
  const saved = saveWorkspaceSnapshot(
    'cloud',
    'user_1',
    { profile: { id: 'user_1', display_name: 'Avery', role: 'student' }, teacherExists: true },
    storage,
    1234,
  );
  assert.equal(saved.ok, true);
  const restored = readWorkspaceSnapshot('cloud', 'user_1', storage);
  assert.equal(restored?.profile.display_name, 'Avery');
  assert.equal(restored?.savedAt, 1234);
  assert.equal(readWorkspaceSnapshot('cloud', 'other_user', storage), null);

  map.set(workspaceSnapshotKey('cloud', 'user_1'), '{broken');
  const healed = readWorkspaceSnapshot('cloud', 'user_1', storage);
  assert.equal(healed?.profile.id, 'user_1');
});

test('an empty profile is never snapshotted and clearing removes both slots', () => {
  const { storage } = memoryStorage();
  assert.equal(saveWorkspaceSnapshot('cloud', 'user_1', { profile: null, teacherExists: null }, storage).ok, false);
  saveWorkspaceSnapshot('cloud', 'user_1', { profile: { id: 'user_1' }, teacherExists: false }, storage);
  clearWorkspaceSnapshot('cloud', 'user_1', storage);
  assert.equal(readWorkspaceSnapshot('cloud', 'user_1', storage), null);
});
