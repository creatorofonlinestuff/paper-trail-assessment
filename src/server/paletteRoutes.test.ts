import test from 'node:test';
import assert from 'node:assert/strict';
import type { Express } from 'express';
import { registerPaletteRoutes, type PaletteQuery } from './paletteRoutes';
import { signPapertrailToken } from '../middleware/auth';

type Handler = (req: any, res: any, next: () => void) => unknown;

function harness(): { app: Express; routes: Map<string, Handler[]> } {
  const routes = new Map<string, Handler[]>();
  const app = {
    get: (path: string, ...handlers: Handler[]) => routes.set(`GET ${path}`, handlers),
    post: (path: string, ...handlers: Handler[]) => routes.set(`POST ${path}`, handlers),
    delete: (path: string, ...handlers: Handler[]) => routes.set(`DELETE ${path}`, handlers),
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

const TOKEN = signPapertrailToken({ uid: 'teacher-7', email: 'teacher@example.com', displayName: 'Teacher', kind: 'credentials' });
const authed = (body: any = {}, params: any = {}) => ({ headers: { authorization: `Bearer ${TOKEN}` }, body, params });

const storedRow = {
  palette_key: 'perceptual-triadic-2d6a4f-light',
  name: 'Biology Triadic',
  subtitle: 'OKLCH harmony',
  mode: 'light',
  hexes: ['#F7FAF8', '#FFFFFF', '#1F6F4F', '#16221A'],
  css_vars: { '--paper': '#F7FAF8' },
  updated_at: new Date('2026-12-21T10:00:00Z'),
};

function fakeQuery(rows: any[] = [storedRow]): { query: PaletteQuery; calls: Array<{ text: string; params?: unknown[] }> } {
  const calls: Array<{ text: string; params?: unknown[] }> = [];
  const query: PaletteQuery = async (text, params) => {
    calls.push({ text, params });
    return { rows };
  };
  return { query, calls };
}

test('palette routes require a verified session', async () => {
  const { app, routes } = harness();
  registerPaletteRoutes(app, { query: fakeQuery().query });
  const res = await call(routes, 'GET /api/palettes', { headers: {}, body: {}, params: {} });
  assert.equal(res.statusCode, 401);
});

test('palettes load owner-scoped and map to the client record shape', async () => {
  const { app, routes } = harness();
  const { query, calls } = fakeQuery();
  registerPaletteRoutes(app, { query });
  const res = await call(routes, 'GET /api/palettes', authed());
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.palettes.length, 1);
  assert.equal(res.body.palettes[0].id, storedRow.palette_key);
  assert.equal(res.body.palettes[0].mode, 'light');
  assert.equal(res.body.palettes[0].updatedAt, new Date(storedRow.updated_at).getTime());
  assert.equal(calls[0].params?.[0], 'teacher-7');
  assert.match(calls[0].text, /WHERE owner_uid = \$1/);
});

test('saving upserts by palette key with sanitized values', async () => {
  const { app, routes } = harness();
  const { query, calls } = fakeQuery();
  registerPaletteRoutes(app, { query });
  const res = await call(
    routes,
    'POST /api/palettes',
    authed({
      id: 'perceptual-triadic-2d6a4f-light',
      name: 'Biology Triadic',
      subtitle: 'OKLCH harmony',
      mode: 'light',
      hexes: ['#f7faf8', 'not-a-hex', '#1F6F4F'],
      cssVars: { '--paper': '#F7FAF8', evil: 'drop-me', '--ink': 'x'.repeat(400) },
    }),
  );
  assert.equal(res.statusCode, 201, JSON.stringify(res.body));
  assert.match(calls[0].text, /ON CONFLICT \(owner_uid, palette_key\)/);
  assert.equal(calls[0].params?.[0], 'teacher-7');
  assert.equal(calls[0].params?.[5], JSON.stringify(['#F7FAF8', '#1F6F4F']));
  const vars = JSON.parse(String(calls[0].params?.[6]));
  assert.deepEqual(Object.keys(vars), ['--paper', '--ink']);
  assert.equal(vars['--ink'].length, 200);
});

test('saving rejects an invalid key, an empty name and a palette without colors', async () => {
  const { app, routes } = harness();
  const { query, calls } = fakeQuery();
  registerPaletteRoutes(app, { query });
  for (const body of [
    { id: 'has spaces!', name: 'x', hexes: ['#FFFFFF'] },
    { id: 'valid-key', name: '', hexes: ['#FFFFFF'] },
    { id: 'valid-key', name: 'No colors', hexes: [] },
  ]) {
    const res = await call(routes, 'POST /api/palettes', authed(body));
    assert.equal(res.statusCode, 400, JSON.stringify(body));
  }
  assert.equal(calls.length, 0);
});

test('deleting is owner-scoped and idempotent', async () => {
  const { app, routes } = harness();
  const { query, calls } = fakeQuery([]);
  registerPaletteRoutes(app, { query });
  const res = await call(routes, 'DELETE /api/palettes/:key', authed({}, { key: 'saved-palette-1' }));
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.deleted, 'saved-palette-1');
  assert.deepEqual(calls[0].params, ['teacher-7', 'saved-palette-1']);
  assert.match(calls[0].text, /DELETE FROM user_palettes WHERE owner_uid = \$1 AND palette_key = \$2/);

  const invalid = await call(routes, 'DELETE /api/palettes/:key', authed({}, { key: 'bad key!' }));
  assert.equal(invalid.statusCode, 400);
});
