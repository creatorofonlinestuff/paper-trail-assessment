import test from 'node:test';
import assert from 'node:assert/strict';
import type { Express } from 'express';
import { registerLiveClassroomRoutes } from './liveClassroomRoutes';
import { LiveClassroomService, type LiveFrameStorePort } from './liveClassroomService';
import type { LiveFrameAppend, LiveSessionSummary, StoredLiveFrame } from '../lib/sync/liveClassroomStore';

class MemoryLiveStore implements LiveFrameStorePort {
  frames: StoredLiveFrame[] = [];
  async append(entry: LiveFrameAppend) {
    this.frames.push({
      assessmentId: entry.assessmentId,
      ...entry.frame,
      actorUid: entry.actorUid ?? '',
      actorRole: entry.actorRole ?? 'system',
      createdAtMs: entry.createdAtMs ?? 0,
    });
    return { persisted: true, mirrored: false };
  }
  async framesSince(assessmentId: string, lastEventId: number, limit = 500) {
    return this.frames.filter((frame) => frame.assessmentId === assessmentId && frame.id > lastEventId).slice(0, limit);
  }
  async latestEventId(assessmentId: string) {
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

interface CapturedRoute {
  method: 'get' | 'post';
  path: string;
  handlers: Array<(...args: any[]) => any>;
}

function captureApp(): { app: Express; routes: CapturedRoute[] } {
  const routes: CapturedRoute[] = [];
  const app = {
    get: (path: string, ...handlers: any[]) => routes.push({ method: 'get', path, handlers }),
    post: (path: string, ...handlers: any[]) => routes.push({ method: 'post', path, handlers }),
  } as unknown as Express;
  return { app, routes };
}

function fakeResponse() {
  const state: { status: number; body: any; writes: string[]; head: any } = { status: 0, body: null, writes: [], head: null };
  const res: any = {
    status: (code: number) => {
      state.status = code;
      return res;
    },
    json: (payload: any) => {
      state.body = payload;
      return res;
    },
    writeHead: (code: number, headers: any) => {
      state.head = { code, headers };
      return res;
    },
    write: (chunk: any) => {
      state.writes.push(String(chunk));
      return true;
    },
    end: () => undefined,
    on: () => undefined,
  };
  return { res, state };
}

const teacher = async () => ({ uid: 'teacher-1', role: 'teacher' as const, displayName: 'Ms. Rao' });
const student = async () => ({ uid: 'student-1', role: 'student' as const, displayName: 'Avery' });

test('every live-classroom route is registered behind auth middleware', () => {
  const { app, routes } = captureApp();
  const service = new LiveClassroomService({ store: new MemoryLiveStore(), nowMs: () => 1000 });
  registerLiveClassroomRoutes(app, { service, resolveActor: teacher });
  assert.deepEqual(
    routes.map((route) => `${route.method} ${route.path}`).sort(),
    [
      'get /api/live-classroom/frames',
      'get /api/live-classroom/stream',
      'get /api/live-classroom/summary',
      'post /api/live-classroom/action',
      'post /api/live-classroom/focus',
      'post /api/live-classroom/progress',
    ],
  );
  for (const route of routes) {
    assert.ok(route.handlers.length >= 2, `${route.path} must keep auth middleware`);
    assert.equal(typeof route.handlers[route.handlers.length - 1], 'function');
  }
  const stream = routes.find((route) => route.path === '/api/live-classroom/stream')!;
  assert.equal(stream.handlers.length, 3); // token bridge + requireAuth + handler
});

test('the progress handler publishes a frame and answers 202', async () => {
  const { app, routes } = captureApp();
  const service = new LiveClassroomService({ store: new MemoryLiveStore(), nowMs: () => 1000 });
  registerLiveClassroomRoutes(app, { service, resolveActor: student });
  const handler = routes.find((route) => route.path === '/api/live-classroom/progress')!.handlers.at(-1)!;
  const { res, state } = fakeResponse();
  await handler(
    { uid: 'student-1', body: { assessmentId: 'paper-1', attemptId: 'att-1', answered: 2, total: 10 }, query: {}, headers: {} },
    res,
  );
  assert.equal(state.status, 202);
  assert.equal(state.body.ok, true);
  assert.equal(state.body.frameId, 1);
  assert.ok(state.body.bytes <= 200);
});

test('the action handler rejects students and accepts a teacher action', async () => {
  const denied = captureApp();
  const deniedService = new LiveClassroomService({ store: new MemoryLiveStore(), nowMs: () => 1000 });
  registerLiveClassroomRoutes(denied.app, { service: deniedService, resolveActor: student });
  const deniedHandler = denied.routes.find((route) => route.path === '/api/live-classroom/action')!.handlers.at(-1)!;
  const deniedResponse = fakeResponse();
  await deniedHandler({ uid: 'student-1', body: { assessmentId: 'paper-1', action: 'clarify', message: 'Hello' }, query: {}, headers: {} }, deniedResponse.res);
  assert.equal(deniedResponse.state.status, 403);
  assert.match(deniedResponse.state.body.error, /Teacher access/);

  const allowed = captureApp();
  const allowedService = new LiveClassroomService({ store: new MemoryLiveStore(), nowMs: () => 1000 });
  registerLiveClassroomRoutes(allowed.app, { service: allowedService, resolveActor: teacher });
  const allowedHandler = allowed.routes.find((route) => route.path === '/api/live-classroom/action')!.handlers.at(-1)!;
  const allowedResponse = fakeResponse();
  await allowedHandler({ uid: 'teacher-1', body: { assessmentId: 'paper-1', action: 'clarify', message: 'Check Q4' }, query: {}, headers: {} }, allowedResponse.res);
  assert.equal(allowedResponse.state.status, 202);
  assert.equal(allowedResponse.state.body.ok, true);
});

test('the SSE handler writes event-stream headers, replays frames and cleans up on close', async () => {
  const { app, routes } = captureApp();
  const store = new MemoryLiveStore();
  const service = new LiveClassroomService({ store, nowMs: () => 1000 });
  await service.publishProgress('paper-1', { uid: 's', role: 'student' }, { attemptId: 'att-1', answered: 1, total: 10 });
  registerLiveClassroomRoutes(app, { service, resolveActor: student });

  const handler = routes.find((route) => route.path === '/api/live-classroom/stream')!.handlers.at(-1)!;
  const listeners: Record<string, Array<() => void>> = {};
  const req: any = {
    uid: 'student-1',
    query: { assessmentId: 'paper-1', lastEventId: '0' },
    headers: {},
    on: (event: string, callback: () => void) => {
      (listeners[event] ||= []).push(callback);
    },
  };
  const { res, state } = fakeResponse();
  const responseListeners: Record<string, Array<() => void>> = {};
  res.on = (event: string, callback: () => void) => {
    (responseListeners[event] ||= []).push(callback);
  };

  await handler(req, res);
  for (const callback of [...(listeners.close ?? []), ...(responseListeners.close ?? [])]) callback();
  assert.equal(state.head.code, 200);
  assert.match(state.head.headers['Content-Type'], /text\/event-stream/);
  assert.ok(state.writes.some((chunk) => chunk.startsWith(': papertrail live classroom')));
  assert.ok(state.writes.some((chunk) => chunk.includes('id: 1')));
});
