import test from 'node:test';
import assert from 'node:assert/strict';
import {
  LiveClassroomHub,
  LiveFrameLog,
  LiveStreamDecoder,
  LiveStreamEncoder,
  formatSseFrame,
  parseSseFrames,
  reconnectDelayMs,
  truncateUtf8,
  utf8Length,
  type EncodedLiveEvent,
  type LiveEvent,
} from './liveClassroomStream';
import type { SafeStorage } from '../storage/safeLocalStore';

function memoryStorage(): SafeStorage {
  const map = new Map<string, string>();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => void map.set(key, value),
    removeItem: (key) => void map.delete(key),
  };
}

test('progress encodes an absolute keyframe first, then deltas', () => {
  const encoder = new LiveStreamEncoder();
  const first = encoder.encode({ kind: 'progress', attemptId: 'att-1', answered: 3, total: 10, atMs: 1000 });
  assert.match(first.payload, /^p\|att-1\|=3\|10\|/);
  assert.equal(first.keyframe, true);
  const second = encoder.encode({ kind: 'progress', attemptId: 'att-1', answered: 5, total: 10, atMs: 2000 });
  assert.match(second.payload, /^p\|att-1\|\+2\|10\|/);
  assert.equal(second.keyframe, false);

  const decoder = new LiveStreamDecoder();
  assert.deepEqual(decoder.decode(first.payload), { kind: 'progress', attemptId: 'att-1', answered: 3, total: 10, atMs: 1000 });
  assert.deepEqual(decoder.decode(second.payload), { kind: 'progress', attemptId: 'att-1', answered: 5, total: 10, atMs: 2000 });
});

test('a periodic keyframe recovers a late subscriber', () => {
  const encoder = new LiveStreamEncoder({ keyframeEvery: 2 });
  const payloads = [1, 2, 3, 4].map((answered) => encoder.encode({ kind: 'progress', attemptId: 'a', answered, total: 9, atMs: answered }).payload);
  assert.match(payloads[0], /\|=1\|/);
  assert.match(payloads[1], /\|\+1\|/);
  assert.match(payloads[2], /\|\+1\|/);
  assert.match(payloads[3], /\|=4\|/);
});

test('a backwards count forces a keyframe instead of a negative baseline', () => {
  const encoder = new LiveStreamEncoder();
  encoder.encode({ kind: 'focus', attemptId: 'a', losses: 5, atMs: 1 });
  const reset = encoder.encode({ kind: 'focus', attemptId: 'a', losses: 1, atMs: 2 });
  assert.equal(reset.keyframe, true);
  assert.match(reset.payload, /\|=1\|/);
});

test('every event kind stays inside the 200-byte frame budget', () => {
  const encoder = new LiveStreamEncoder();
  const events: LiveEvent[] = [
    { kind: 'progress', attemptId: 'a'.repeat(120), answered: 90, total: 100, atMs: 1_700_000_000_000 },
    { kind: 'focus', attemptId: 'b'.repeat(120), losses: 12, atMs: 1_700_000_000_000 },
    { kind: 'action', action: 'clarify', message: 'x'.repeat(500), issuedBy: 't'.repeat(120), atMs: 1_700_000_000_000 },
    { kind: 'action', action: 'grant_time', attemptId: 'c'.repeat(120), minutes: 5, issuedBy: 't'.repeat(120), atMs: 1_700_000_000_000 },
    { kind: 'heartbeat', atMs: 1_700_000_000_000 },
  ];
  for (const event of events) {
    const encoded = encoder.encode(event);
    assert.ok(encoded.bytes <= 200, `${event.kind} was ${encoded.bytes} bytes`);
  }
});

test('UTF-8 truncation never splits a multi-byte glyph', () => {
  const result = truncateUtf8('😀'.repeat(30), 25);
  assert.equal(result.truncated, true);
  assert.equal(result.text, '😀'.repeat(6));
  assert.ok(utf8Length(result.text) <= 25);
  assert.doesNotMatch(result.text, /\uFFFD/);
  assert.deepEqual(truncateUtf8('short', 80), { text: 'short', truncated: false });
});

test('SSE frames format and parse across chunk boundaries', () => {
  const buffer = `id: 1\ndata: p|a|=1|2|t\n\n: keep-alive\n\nid: 2\ndata: h|t\n\nid: 3\ndata: partial`;
  const { frames, rest } = parseSseFrames(buffer);
  assert.equal(frames.length, 2);
  assert.equal(frames[0].id, '1');
  assert.equal(frames[0].data, 'p|a|=1|2|t');
  assert.equal(frames[1].id, '2');
  assert.match(rest, /id: 3/);
  assert.equal(formatSseFrame({ id: 9, data: 'x' }), 'id: 9\ndata: x\n\n');
  assert.equal(formatSseFrame({ data: 'a\nb' }), 'data: a\ndata: b\n\n');
});

test('reconnect delays are deterministic, exponential and capped', () => {
  assert.equal(reconnectDelayMs(0, { jitterRatio: 0 }), 1000);
  assert.equal(reconnectDelayMs(1, { jitterRatio: 0 }), 2000);
  assert.equal(reconnectDelayMs(3, { jitterRatio: 0 }), 8000);
  assert.equal(reconnectDelayMs(12, { jitterRatio: 0, maxDelayMs: 30000 }), 30000);
  const jittered = reconnectDelayMs(2, { seed: 'class-a', jitterRatio: 0.3 });
  assert.equal(jittered, reconnectDelayMs(2, { seed: 'class-a', jitterRatio: 0.3 }));
  assert.ok(jittered >= 4000 && jittered <= 5200);
});

test('the frame log is capped, persisted and drains by cursor', () => {
  const storage = memoryStorage();
  const log = new LiveFrameLog({ storage, key: 'test-log', maxFrames: 3 });
  for (let id = 1; id <= 5; id += 1) log.append({ id, kind: 'progress', payload: `p|a|=${id}|10|x`, atMs: id });
  assert.deepEqual(log.all().map((frame) => frame.id), [3, 4, 5]);
  assert.deepEqual(log.since(4).map((frame) => frame.id), [5]);
  const restored = new LiveFrameLog({ storage, key: 'test-log', maxFrames: 3 });
  assert.equal(restored.size, 3);
  restored.clear();
  assert.equal(restored.size, 0);
});

test('a hub broadcasts live frames and replays after a disconnect', () => {
  const hub = new LiveClassroomHub({ assessmentId: 'paper-1', nowMs: () => 1000 });
  const received: EncodedLiveEvent[] = [];
  const unsubscribe = hub.subscribe((frame) => received.push(frame));
  hub.publishProgress('att-1', 1, 10);
  hub.publishFocus('att-1', 2);
  unsubscribe();
  hub.heartbeat();
  assert.equal(received.length, 2);

  const replay: number[] = [];
  hub.subscribe((frame) => replay.push(frame.id), { lastEventId: 1 });
  assert.deepEqual(replay, [2, 3]);
});

test('teacher actions are validated and only teachers can send them', () => {
  const hub = new LiveClassroomHub({ assessmentId: 'paper-1', nowMs: () => 1000 });
  assert.equal(hub.teacherAction({ action: 'grant_time', actorRole: 'student', issuedBy: 'Sam', attemptId: 'att-1', minutes: 5 }).ok, false);
  assert.equal(hub.teacherAction({ action: 'grant_time', actorRole: 'teacher', issuedBy: 'Ms. Rao', attemptId: 'att-1', minutes: 7 }).ok, false);
  assert.equal(hub.teacherAction({ action: 'grant_time', actorRole: 'teacher', issuedBy: '', attemptId: 'att-1', minutes: 5 }).ok, false);
  assert.equal(hub.teacherAction({ action: 'pause', actorRole: 'teacher', issuedBy: 'Ms. Rao' }).ok, false);
  assert.equal(hub.teacherAction({ action: 'clarify', actorRole: 'teacher', issuedBy: 'Ms. Rao', message: 'x' }).ok, false);

  const granted = hub.teacherAction({ action: 'grant_time', actorRole: 'teacher', issuedBy: 'Ms. Rao', attemptId: 'att-1', minutes: 5 });
  assert.equal(granted.ok, true);
  assert.equal(granted.frame?.kind, 'action');
  assert.equal(hub.teacherAction({ action: 'clarify', actorRole: 'teacher', issuedBy: 'Ms. Rao', message: 'Check Q4 wording' }).ok, true);
});

test('hub stats prove the per-event budget and subscriber count', () => {
  const hub = new LiveClassroomHub({ assessmentId: 'paper-1', nowMs: () => 500 });
  for (let answered = 1; answered <= 15; answered += 1) hub.publishProgress('att-1', answered, 20);
  const stats = hub.stats();
  assert.equal(stats.assessmentId, 'paper-1');
  assert.equal(stats.frames, 15);
  assert.ok(stats.bytes.max <= 200);
  assert.ok(stats.bytes.average < 120);
  assert.equal(stats.subscribers, 0);
});

test('offline frames survive a hub restart and reconnect deterministically', () => {
  const storage = memoryStorage();
  const first = new LiveClassroomHub({
    assessmentId: 'paper-1',
    log: new LiveFrameLog({ storage, key: 'offline-log' }),
    nowMs: () => 1000,
  });
  first.publishProgress('att-1', 3, 10);
  first.publishFocus('att-1', 1);

  const restarted = new LiveClassroomHub({
    assessmentId: 'paper-1',
    log: new LiveFrameLog({ storage, key: 'offline-log' }),
    nowMs: () => 2000,
  });
  const plan = restarted.reconnect(0, 1, { jitterRatio: 0 });
  assert.equal(plan.delayMs, 2000);
  assert.deepEqual(plan.frames.map((frame) => frame.id), [1, 2]);
  assert.deepEqual(restarted.missed(1).map((frame) => frame.id), [2]);
});

test('the decoder rejects unknown payloads and decodes heartbeats', () => {
  const decoder = new LiveStreamDecoder();
  assert.equal(decoder.decode('zzz'), null);
  assert.deepEqual(decoder.decode('h|rs'), { kind: 'heartbeat', atMs: 1000 });
  decoder.decode('p|a|=4|9|rs');
  assert.deepEqual(decoder.decode('p|a|+2|9|rs'), { kind: 'progress', attemptId: 'a', answered: 6, total: 9, atMs: 1000 });
});
