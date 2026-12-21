import test from 'node:test';
import assert from 'node:assert/strict';
import type { Express } from 'express';
import { registerStudioAssetRoutes, type StudioAssetQuery } from './studioAssetRoutes';
import { signPapertrailToken } from '../middleware/auth';

type Handler = (req: any, res: any, next: () => void) => unknown;

interface Harness {
  app: Express;
  routes: Map<string, Handler[]>;
}

function harness(): Harness {
  const routes = new Map<string, Handler[]>();
  const app = {
    post: (path: string, ...handlers: Handler[]) => routes.set(`POST ${path}`, handlers),
    get: (path: string, ...handlers: Handler[]) => routes.set(`GET ${path}`, handlers),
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

const TOKEN = signPapertrailToken({ uid: 'teacher-1', email: 'teacher@example.com', displayName: 'Teacher', kind: 'credentials' });
const QUESTION_ID = '11111111-1111-4111-8111-111111111111';
const ASSESSMENT_ID = '22222222-2222-4222-8222-222222222222';

function authed(body: any = {}, params: any = {}, query: any = {}) {
  return { headers: { authorization: `Bearer ${TOKEN}` }, body, params, query };
}

function row(overrides: Record<string, any> = {}) {
  return {
    id: 'asset-1',
    assessment_id: ASSESSMENT_ID,
    question_id: QUESTION_ID,
    version: 1,
    kind: 'incline',
    spec_json: { kind: 'incline', angleDeg: 30 },
    rendered_svg: '<svg></svg>',
    content_hash: 'abc123',
    lock_fingerprint: '0123456789abcdef',
    validation_json: { ok: true, issues: [] },
    superseded: false,
    created_by: 'teacher-1',
    created_at: new Date('2026-12-21T09:00:00Z'),
    ...overrides,
  };
}

function fakeQuery(rowsForSelect: any[] = [row()]): { query: StudioAssetQuery; calls: Array<{ text: string; params?: unknown[] }> } {
  const calls: Array<{ text: string; params?: unknown[] }> = [];
  const query: StudioAssetQuery = async (text, params) => {
    calls.push({ text, params });
    if (/^\s*SELECT \*/.test(text)) return { rows: rowsForSelect };
    return { rows: [row()] };
  };
  return { query, calls };
}

test('asset routes require authentication', async () => {
  const { app, routes } = harness();
  const { query } = fakeQuery();
  registerStudioAssetRoutes(app, { query });
  const res = await call(routes, 'POST /api/studio/assets', { headers: {}, body: {} });
  assert.equal(res.statusCode, 401);
});

test('a context-locked diagram is persisted as an immutable version', async () => {
  const { app, routes } = harness();
  const { query, calls } = fakeQuery();
  registerStudioAssetRoutes(app, { query });
  const res = await call(
    routes,
    'POST /api/studio/assets',
    authed({
      assessment_id: ASSESSMENT_ID,
      question_id: QUESTION_ID,
      kind: 'diagram',
      question_text: 'A 2 kg block slides down a 30° incline.',
      spec: { kind: 'incline', angleDeg: 30, bodyLabel: 'm = 2 kg' },
      rendered_svg: '<svg></svg>',
    }),
  );
  assert.equal(res.statusCode, 201, JSON.stringify(res.body));
  assert.equal(res.body.ok, true);
  assert.equal(res.body.asset.version, 1);
  assert.match(res.body.asset.lockFingerprint, /^[0-9a-f]{16}$/);
  assert.equal(calls.length, 1);
  assert.match(calls[0].text, /WITH next_version/);
  assert.match(calls[0].text, /UPDATE diagram_assets SET superseded = TRUE/);
  assert.match(calls[0].text, /RETURNING \*/);
  assert.equal(calls[0].params?.[0], QUESTION_ID);
  assert.equal(calls[0].params?.[1], ASSESSMENT_ID);
  assert.match(String(calls[0].params?.[5]), /^[0-9a-f]{16}$/);
});

test('mismatched context, non-UUID ids and oversized specs are rejected before any write', async () => {
  const { app, routes } = harness();
  const { query, calls } = fakeQuery();
  registerStudioAssetRoutes(app, { query });

  const mismatch = await call(
    routes,
    'POST /api/studio/assets',
    authed({
      assessment_id: ASSESSMENT_ID,
      question_id: QUESTION_ID,
      kind: 'diagram',
      question_text: 'A block slides down a 45° incline.',
      spec: { kind: 'incline', angleDeg: 30 },
    }),
  );
  assert.equal(mismatch.statusCode, 422);
  assert.ok(mismatch.body.issues.some((entry: any) => entry.code === 'diagram.angle_mismatch'));

  const badIds = await call(routes, 'POST /api/studio/assets', authed({ assessment_id: 'nope', question_id: QUESTION_ID, spec: {} }));
  assert.equal(badIds.statusCode, 400);

  const noSpec = await call(routes, 'POST /api/studio/assets', authed({ assessment_id: ASSESSMENT_ID, question_id: QUESTION_ID }));
  assert.equal(noSpec.statusCode, 400);

  const huge = await call(
    routes,
    'POST /api/studio/assets',
    authed({
      assessment_id: ASSESSMENT_ID,
      question_id: QUESTION_ID,
      kind: 'diagram',
      question_text: '30° incline',
      spec: { kind: 'incline', angleDeg: 30, padding: 'x'.repeat(600_000) },
    }),
  );
  assert.equal(huge.statusCode, 413);
  assert.equal(calls.length, 0);
});

test('asset history is returned newest-first with mapped fields', async () => {
  const { app, routes } = harness();
  const older = row({ id: 'asset-0', version: 0, superseded: true });
  const { query, calls } = fakeQuery([row(), older]);
  registerStudioAssetRoutes(app, { query });
  const res = await call(routes, 'GET /api/studio/assets/:questionId', authed({}, { questionId: QUESTION_ID }, { kind: 'diagram' }));
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.kind, 'diagram');
  assert.equal(res.body.assets.length, 2);
  assert.equal(res.body.assets[0].questionId, QUESTION_ID);
  assert.equal(res.body.assets[1].superseded, true);
  assert.match(calls[0].text, /FROM diagram_assets WHERE question_id = \$1 ORDER BY version DESC/);

  const invalid = await call(routes, 'GET /api/studio/assets/:questionId', authed({}, { questionId: 'not-a-uuid' }));
  assert.equal(invalid.statusCode, 400);
});
