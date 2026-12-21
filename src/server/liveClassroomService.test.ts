import test from 'node:test';
import assert from 'node:assert/strict';
import { LiveClassroomService, type LiveFrameStorePort } from './liveClassroomService';
import type { LiveFrameAppend, LiveSessionSummary, StoredLiveFrame } from '../lib/sync/liveClassroomStore';

class MemoryLiveStore implements LiveFrameStorePort {
  frames: StoredLiveFrame[] = [];

  async append(entry: LiveFrameAppend): Promise<{ persisted: boolean; mirrored: boolean }> {
    this.frames.push({
      assessmentId: entry.assessmentId,
      ...entry.frame,
      actorUid: entry.actorUid ?? '',
      actorRole: entry.actorRole ?? 'system',
      createdAtMs: entry.createdAtMs ?? 0,
    });
    return { persisted: true, mirrored: false };
  }

  async framesSince(assessmentId: string, lastEventId: number, limit = 500): Promise<StoredLiveFrame[]> {
    return this.frames
      .filter((frame) => frame.assessmentId === assessmentId && frame.id > lastEventId)
      .sort((left, right) => left.id - right.id)
      .slice(0, limit);
  }

  async latestEventId(assessmentId: string): Promise<number> {
    return Math.max(0, ...this.frames.filter((frame) => frame.assessmentId === assessmentId).map((frame) => frame.id));
  }

  async summary(assessmentId: string): Promise<LiveSessionSummary> {
    const list = this.frames.filter((frame) => frame.assessmentId === assessmentId);
    return {
      assessmentId,
      frames: list.length,
      lastEventId: list.length ? Math.max(...list.map((frame) => frame.id)) : 0,
      lastAtMs: list.length ? list[list.length - 1].atMs : null,
      actions: list.filter((frame) => frame.kind === 'action').length,
      focusFlags: list.filter((frame) => frame.kind === 'focus').length,
    };
  }
}

const student = { uid: 'student-1', role: 'student' as const, displayName: 'Avery' };
const teacher = { uid: 'teacher-1', role: 'teacher' as const, displayName: 'Ms. Rao' };

test('published frames are persisted and replayable', async () => {
  const store = new MemoryLiveStore();
  const service = new LiveClassroomService({ store, nowMs: () => 1000 });
  const first = await service.publishProgress('paper-1', student, { attemptId: 'att-1', answered: 1, total: 10 });
  const second = await service.publishProgress('paper-1', student, { attemptId: 'att-1', answered: 2, total: 10 });
  assert.deepEqual([first.id, second.id], [1, 2]);
  assert.ok(first.bytes <= 200 && second.bytes <= 200);
  assert.equal((await service.framesSince('paper-1', 0)).length, 2);
  assert.equal((await service.summary('paper-1')).frames, 2);
});

test('a restarted service resumes ids, keeps history and restarts attempts as keyframes', async () => {
  const store = new MemoryLiveStore();
  const warm = new LiveClassroomService({ store, nowMs: () => 1000 });
  await warm.publishProgress('paper-1', student, { attemptId: 'att-1', answered: 1, total: 10 });
  await warm.publishProgress('paper-1', student, { attemptId: 'att-1', answered: 2, total: 10 });

  const cold = new LiveClassroomService({ store, nowMs: () => 2000 });
  const third = await cold.publishProgress('paper-1', student, { attemptId: 'att-1', answered: 3, total: 10 });
  assert.equal(third.id, 3);
  assert.match(third.payload, /\|=3\|/);
  assert.deepEqual((await cold.framesSince('paper-1', 1)).map((frame) => frame.id), [2, 3]);
});

test('subscribe replays durable history after lastEventId, then delivers live', async () => {
  const store = new MemoryLiveStore();
  const service = new LiveClassroomService({ store, nowMs: () => 1000 });
  await service.publishProgress('paper-1', student, { attemptId: 'att-1', answered: 1, total: 10 });
  await service.publishProgress('paper-1', student, { attemptId: 'att-1', answered: 2, total: 10 });
  await service.publishFocus('paper-1', student, { attemptId: 'att-1', losses: 1 });

  const received: number[] = [];
  const unsubscribe = await service.subscribe('paper-1', (frame) => received.push(frame.id), 1);
  await service.publishProgress('paper-1', student, { attemptId: 'att-1', answered: 4, total: 10 });
  unsubscribe();
  await service.publishProgress('paper-1', student, { attemptId: 'att-1', answered: 5, total: 10 });
  assert.deepEqual(received, [2, 3, 4]);
});

test('teacher actions are authorized, persisted and validated', async () => {
  const store = new MemoryLiveStore();
  const service = new LiveClassroomService({ store, nowMs: () => 1000 });
  const denied = await service.teacherAction('paper-1', student, { action: 'clarify', message: 'Hello' });
  assert.equal(denied.ok, false);

  const granted = await service.teacherAction('paper-1', teacher, { action: 'grant_time', attemptId: 'att-1', minutes: 5 });
  assert.equal(granted.ok, true);
  assert.equal(granted.frame?.kind, 'action');
  assert.equal((await service.summary('paper-1')).actions, 1);

  const invalid = await service.teacherAction('paper-1', teacher, { action: 'grant_time', attemptId: 'att-1', minutes: 7 });
  assert.equal(invalid.ok, false);
  assert.equal((await service.summary('paper-1')).actions, 1);
});

test('assessments have independent hubs and counters', async () => {
  const store = new MemoryLiveStore();
  const service = new LiveClassroomService({ store, nowMs: () => 1000 });
  const left = await service.publishProgress('paper-1', student, { attemptId: 'a', answered: 1, total: 5 });
  const right = await service.publishProgress('paper-2', student, { attemptId: 'b', answered: 1, total: 5 });
  assert.equal(left.id, 1);
  assert.equal(right.id, 1);
  assert.equal((await service.framesSince('paper-1', 0)).length, 1);
  assert.equal((await service.framesSince('paper-2', 0)).length, 1);
});
