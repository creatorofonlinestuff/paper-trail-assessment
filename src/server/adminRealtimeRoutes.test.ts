import test from 'node:test';
import assert from 'node:assert/strict';
import type { Express } from 'express';
import { registerAdminRealtimeRoutes, type AdminEventQuery } from './adminRealtimeRoutes';
import { AdminEventBus } from '../lib/sync/adminEventBus';
import { signPapertrailToken } from '../middleware/auth';

type Handler = (req: any, res: any, next: () => void) => unknown;

function harness(): { app: Express; routes: Map<string, Handler[]> } {
  const routes = new Map<string, Handler[]>();
  const app = {
    get: (path: string, ...handlers: Handler[]) => routes.set(`GET ${path}`, handlers),
    post: (path: string, ...handlers: Handler[]) => routes.set(`POST ${path}`, handlers),
  } as unknown as Express;
  return { app, routes };
}

async function call(routes: Map<string, Handler[]>, key: string, req: any) {
  const handlers = routes.get(key);
  assert.ok(handlers, `route ${key} not registered`);
  const res = {
    statusCode: 200,
    body: undefined as any,
    headersSent: false,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(payload: any) {
      this.body = payload;
      return this;
    },
    writeHead() {
      this.headersSent = true;
      return this;
    },
    flushHeaders() {},
    write() {},
    end() {},
  };
  for (const handler of handlers!) {
    let advanced = false;
    await handler(req, res, () => {
      advanced = true;
    });
    if (!advanced) break;
  }
  return res;
}

const TOKEN = signPapertrailToken({ uid: 'admin-1', email: 'admin@example.com', displayName: 'Admin', kind: 'credentials' });
const authed = (body: any = {}, params: any = {}, query: any = {}) => ({
  headers: { authorization: `Bearer ${TOKEN}` },
  body,
  params,
  query,
  on: () => {},
});

const eventRow = {
  id: 7,
  channel: 'admin',
  action: 'assessment.publish',
  payload_json: { assessmentId: 'a1' },
  actor_uid: 'admin-1',
  created_at: new Date('2026-12-21T10:00:00Z'),
};

function fakeQuery(): { query: AdminEventQuery; calls: Array<{ text: string; params?: unknown[] }> } {
  const calls: Array<{ text: string; params?: unknown[] }> = [];
  const query: AdminEventQuery = async (text, params) => {
    calls.push({ text, params });
    if (/INSERT INTO admin_events/.test(text)) return { rows: [{ ...eventRow, id: 12 }] };
    if (/SELECT 'user_palettes' AS name/.test(text)) {
      return {
        rows: [
          { name: 'user_palettes', total: 4, superseded: 0 },
          { name: 'stimulus_assets', total: 3, superseded: 1 },
          { name: 'diagram_assets', total: 5, superseded: 2 },
          { name: 'admin_events', total: 9, superseded: 0 },
        ],
      };
    }
    if (/lock_fingerprint/.test(text)) {
      return {
        rows: [
          { name: 'stimulus_assets', unlocked: 0 },
          { name: 'diagram_assets', unlocked: 2 },
        ],
      };
    }
    if (/FROM assessments a/.test(text)) {
      return {
        rows: [
          {
            id: 'paper-1',
            title: 'Blind Biology Mock',
            owner_uid: 'teacher-1',
            status: 'open',
            seal_until_start: true,
            scheduled_start_at: null,
            duration_minutes: 90,
            attempt_limit: 1,
            participants: 12,
            instructions: 'SECRET INSTRUCTIONS',
            questions: [{ prompt: 'SECRET QUESTION', answer_key: 'SECRET KEY' }],
          },
        ],
      };
    }
    if (/FROM admin_events/.test(text)) return { rows: [eventRow, { ...eventRow, id: 8, channel: 'studio' }] };
    return { rows: [] };
  };
  return { query, calls };
}

test('admin event routes are gated by default', async () => {
  const { app, routes } = harness();
  registerAdminRealtimeRoutes(app, { query: fakeQuery().query });
  const denied = await call(routes, 'GET /api/admin/events', authed());
  assert.equal(denied.statusCode, 403);
  assert.match(denied.body.error, /Admin access/);
  const deniedBlind = await call(routes, 'GET /api/admin/blind-tests', authed());
  assert.equal(deniedBlind.statusCode, 403);

  const unauthenticated = await call(routes, 'GET /api/admin/events', { headers: {}, body: {}, params: {}, query: {} });
  assert.equal(unauthenticated.statusCode, 401);
});

test('events replay from a cursor with a version vector', async () => {
  const { app, routes } = harness();
  const { query, calls } = fakeQuery();
  registerAdminRealtimeRoutes(app, { query, authorize: () => true });
  const res = await call(routes, 'GET /api/admin/events', authed({}, {}, { since: '5', limit: '10' }));
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.events.length, 2);
  assert.equal(res.body.cursor, 8);
  assert.deepEqual(res.body.versionVector, { admin: 7, studio: 8 });
  assert.deepEqual(calls[0].params, [5, '', 10]);
  assert.equal(res.body.events[0].atMs, new Date(eventRow.created_at).getTime());
});

test('publishing validates the slug and payload size, then ingests the row', async () => {
  const { app, routes } = harness();
  const bus = new AdminEventBus();
  const { query } = fakeQuery();
  registerAdminRealtimeRoutes(app, { query, bus, authorize: () => true });

  const badAction = await call(routes, 'POST /api/admin/events', authed({ action: 'has spaces!' }));
  assert.equal(badAction.statusCode, 400);
  const huge = await call(routes, 'POST /api/admin/events', authed({ action: 'ok', payload: { blob: 'x'.repeat(25_000) } }));
  assert.equal(huge.statusCode, 413);

  const created = await call(routes, 'POST /api/admin/events', authed({ channel: 'studio', action: 'studio.lock', payload: { studioId: 's1' } }));
  assert.equal(created.statusCode, 201);
  assert.equal(created.body.event.id, 12);
  assert.equal(created.body.cursor, 12);
  assert.deepEqual(bus.since(0).map((event) => event.id), [12]);
});

test('diagnostics reports table counts and lock integrity', async () => {
  const { app, routes } = harness();
  registerAdminRealtimeRoutes(app, { query: fakeQuery().query, authorize: () => true });
  const res = await call(routes, 'GET /api/admin/diagnostics', authed());
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.ok, true);
  assert.equal(res.body.counts.length, 4);
  assert.deepEqual(res.body.lockIntegrity[1], { name: 'diagram_assets', unlocked: 2 });
  assert.ok(Number(res.body.generatedAtMs) > 0);
});

test('diagnostics degrade cleanly when the database is unavailable', async () => {
  const { app, routes } = harness();
  registerAdminRealtimeRoutes(app, {
    query: async () => {
      throw Object.assign(new Error('connection refused'), { code: 'ECONNREFUSED' });
    },
    authorize: () => true,
  });
  const res = await call(routes, 'GET /api/admin/diagnostics', authed());
  assert.equal(res.statusCode, 503);
  assert.equal(res.body.ok, false);
  assert.match(res.body.error, /unavailable/);
});

test('the SSE stream sits behind auth and admin middleware', () => {
  const { app, routes } = harness();
  registerAdminRealtimeRoutes(app, { query: fakeQuery().query, authorize: () => true });
  const handlers = routes.get('GET /api/admin/events/stream');
  assert.equal(handlers?.length, 3);
});

test('admin blind-test metadata is sanitized and never selects question payloads', async () => {
  const { app, routes } = harness();
  const { query, calls } = fakeQuery();
  registerAdminRealtimeRoutes(app, { query, authorize: () => true });
  const res = await call(routes, 'GET /api/admin/blind-tests', authed());
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.blindTests.length, 1);
  assert.equal(res.body.blindTests[0].questionsRedacted, true);
  assert.equal(res.body.blindTests[0].participants, 12);
  assert.ok(!JSON.stringify(res.body).includes('SECRET'));
  assert.ok(!/FROM questions|answer_key|instructions/i.test(calls[0].text));
});
