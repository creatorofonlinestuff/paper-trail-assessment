import test from 'node:test';
import assert from 'node:assert/strict';
import type { Express } from 'express';
import { registerFlightChainRoutes, type FlightChainActorProfile } from './flightChainRoutes';
import { signPapertrailToken } from '../middleware/auth';
import { appendFlightEvent, type FlightEvent } from '../lib/security/examFlightRecorder';
import type {
  FlightChainStore,
  StoredFlightVerification,
} from '../lib/flightRecorder/flightChainStore';

type Handler = (req: any, res: any, next: () => void) => unknown;

const ATTEMPT_ID = '66666666-6666-4666-8666-666666666666';
const OTHER_ATTEMPT_ID = '77777777-7777-4777-8777-777777777777';
const NOW = 1_800_000_000_000;

function harness() {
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
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(payload: any) {
      this.body = payload;
      return this;
    },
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

function chain(length = 4): FlightEvent[] {
  const events: FlightEvent[] = [];
  for (let index = 0; index < length; index += 1) {
    events.push(
      appendFlightEvent(events, {
        kind: index === 2 ? 'paste_burst' : index === 3 ? 'visibility_hidden' : 'answer_change',
        atMs: 1_000 + index,
        payload: { questionId: 'q1' },
      }),
    );
  }
  return events;
}

function memoryStore() {
  const records = new Map<string, StoredFlightVerification>();
  const scopes = new Map([
    [ATTEMPT_ID, { attemptId: ATTEMPT_ID, studentUid: 'student-1', assessmentOwnerUid: 'teacher-1' }],
    [OTHER_ATTEMPT_ID, { attemptId: OTHER_ATTEMPT_ID, studentUid: 'student-2', assessmentOwnerUid: 'teacher-1' }],
  ]);
  const store: FlightChainStore = {
    async attemptScope(attemptId) {
      return scopes.get(attemptId) ?? null;
    },
    async readVerification(attemptId) {
      return records.get(attemptId) ?? null;
    },
    async saveVerification(verification) {
      records.set(verification.attemptId, verification);
    },
  };
  return { store, records };
}

const student1 = signPapertrailToken({ uid: 'student-1', email: 's1@example.com', displayName: 'S1', kind: 'credentials' });
const student2 = signPapertrailToken({ uid: 'student-2', email: 's2@example.com', displayName: 'S2', kind: 'credentials' });
const teacher = signPapertrailToken({ uid: 'teacher-1', email: 't@example.com', displayName: 'T', kind: 'credentials' });

function authed(token: string, body: any = {}, params: any = {}) {
  return { headers: { authorization: `Bearer ${token}` }, body, params, query: {} };
}

function setup() {
  const { app, routes } = harness();
  const memory = memoryStore();
  registerFlightChainRoutes(app, {
    store: memory.store,
    now: () => NOW,
    resolveActorProfile: async (uid): Promise<FlightChainActorProfile> =>
      uid.startsWith('teacher') ? { role: 'teacher', isAdmin: false } : { role: 'student', isAdmin: false },
  });
  return { routes, ...memory };
}

test('flight-chain routes require authentication', async () => {
  const { routes } = setup();
  const res = await call(routes, 'POST /api/attempts/:attemptId/flight-chain', { headers: {}, body: {} });
  assert.equal(res.statusCode, 401);
});

test('the owning student uploads a verified chain with real counts', async () => {
  const { routes, records } = setup();
  const events = chain();
  const res = await call(
    routes,
    'POST /api/attempts/:attemptId/flight-chain',
    authed(student1, {
      events,
      headHash: events.at(-1)!.eventHash,
      eventCount: events.length,
      pasteBurstCount: 1,
      visibilityBlurCount: 1,
    }, { attemptId: ATTEMPT_ID }),
  );
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.ok, true);
  assert.equal(res.body.integrity.status, 'VERIFIED');
  assert.equal(res.body.integrity.eventCount, 4);
  assert.equal(res.body.integrity.pasteBurstCount, 1);
  assert.equal(res.body.integrity.blurCount, 1);
  assert.equal(records.get(ATTEMPT_ID)!.status, 'VERIFIED');
});

test('another student cannot upload to or read the attempt', async () => {
  const { routes } = setup();
  const upload = await call(
    routes,
    'POST /api/attempts/:attemptId/flight-chain',
    authed(student2, { events: chain() }, { attemptId: ATTEMPT_ID }),
  );
  assert.equal(upload.statusCode, 403);
  const read = await call(
    routes,
    'GET /api/attempts/:attemptId/flight-chain',
    authed(student2, {}, { attemptId: ATTEMPT_ID }),
  );
  assert.equal(read.statusCode, 403);
});

test('the assessment owner reads the verified summary', async () => {
  const { routes } = setup();
  const events = chain();
  await call(
    routes,
    'POST /api/attempts/:attemptId/flight-chain',
    authed(student1, { events, headHash: events.at(-1)!.eventHash }, { attemptId: ATTEMPT_ID }),
  );
  const read = await call(
    routes,
    'GET /api/attempts/:attemptId/flight-chain',
    authed(teacher, {}, { attemptId: ATTEMPT_ID }),
  );
  assert.equal(read.statusCode, 200);
  assert.equal(read.body.integrity.status, 'VERIFIED');
  assert.equal(read.body.integrity.eventCount, 4);
});

test('a tampered chain is rejected but its summary is stored for review', async () => {
  const { routes, records } = setup();
  const events = chain().map((event, index) =>
    index === 1 ? { ...event, payload: { questionId: 'tampered' } } : event,
  );
  const res = await call(
    routes,
    'POST /api/attempts/:attemptId/flight-chain',
    authed(student1, { events }, { attemptId: ATTEMPT_ID }),
  );
  assert.equal(res.statusCode, 422);
  assert.equal(res.body.integrity.status, 'TAMPERED');
  assert.equal(records.get(ATTEMPT_ID)!.status, 'TAMPERED');
});

test('a duplicate head is idempotent and a different branch cannot replace a verified chain', async () => {
  const { routes, records } = setup();
  const events = chain();
  const first = await call(
    routes,
    'POST /api/attempts/:attemptId/flight-chain',
    authed(student1, { events }, { attemptId: ATTEMPT_ID }),
  );
  assert.equal(first.body.integrity.status, 'VERIFIED');
  const headBefore = records.get(ATTEMPT_ID)!.headHash;

  const duplicate = await call(
    routes,
    'POST /api/attempts/:attemptId/flight-chain',
    authed(student1, { events }, { attemptId: ATTEMPT_ID }),
  );
  assert.equal(duplicate.statusCode, 200);
  assert.equal(duplicate.body.duplicate, true);

  const branch = [...events.slice(0, 3), appendFlightEvent(events.slice(0, 3), { kind: 'reconnect', atMs: 9_999 })];
  const conflict = await call(
    routes,
    'POST /api/attempts/:attemptId/flight-chain',
    authed(student1, { events: branch }, { attemptId: ATTEMPT_ID }),
  );
  assert.equal(conflict.statusCode, 409);
  assert.equal(records.get(ATTEMPT_ID)!.headHash, headBefore);
});

test('empty chains and unknown attempts are rejected', async () => {
  const { routes } = setup();
  const empty = await call(
    routes,
    'POST /api/attempts/:attemptId/flight-chain',
    authed(student1, { events: [] }, { attemptId: ATTEMPT_ID }),
  );
  assert.equal(empty.statusCode, 400);

  const unknown = await call(
    routes,
    'POST /api/attempts/:attemptId/flight-chain',
    authed(student1, { events: chain() }, { attemptId: '88888888-8888-4888-8888-888888888888' }),
  );
  assert.equal(unknown.statusCode, 404);
});
