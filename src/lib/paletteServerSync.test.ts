import test from 'node:test';
import assert from 'node:assert/strict';
import { createHttpPaletteServerPort } from './paletteServerSync.ts';
import type { PaletteServerRecord } from './paletteCatalog.ts';

const record: PaletteServerRecord = {
  id: 'perceptual-triadic-2d6a4f-light',
  name: 'Biology Triadic',
  subtitle: 'OKLCH harmony',
  mode: 'light',
  hexes: ['#F7FAF8', '#1F6F4F'],
  cssVars: { '--paper': '#F7FAF8' },
  updatedAt: 1,
};

test('an unauthenticated read skips the network instead of provoking a 401', async () => {
  const calls: string[] = [];
  const port = createHttpPaletteServerPort(
    (async (input: RequestInfo | URL) => {
      calls.push(String(input));
      return new Response('{}', { status: 200 });
    }) as typeof fetch,
    async () => ({}),
  );
  assert.deepEqual(await port.list(), []);
  assert.deepEqual(calls, []);
});

test('an unauthenticated write fails loudly without touching the network', async () => {
  const calls: string[] = [];
  const port = createHttpPaletteServerPort(
    (async (input: RequestInfo | URL) => {
      calls.push(String(input));
      return new Response('{}', { status: 200 });
    }) as typeof fetch,
    async () => ({}),
  );
  await assert.rejects(port.save(record), /signed-in session/);
  await assert.rejects(port.remove(record.id), /signed-in session/);
  assert.deepEqual(calls, []);
});

test('an authenticated read sends the bearer token and maps the payload', async () => {
  const seen: Array<{ url: string; auth: string }> = [];
  const port = createHttpPaletteServerPort(
    (async (input: RequestInfo | URL, init?: RequestInit) => {
      seen.push({
        url: String(input),
        auth: String((init?.headers as Record<string, string>)?.Authorization || ''),
      });
      return new Response(JSON.stringify({ palettes: [record] }), { status: 200 });
    }) as typeof fetch,
    async () => ({ Authorization: 'Bearer token-1' }),
  );
  const palettes = await port.list();
  assert.deepEqual(palettes, [record]);
  assert.deepEqual(seen, [{ url: '/api/palettes', auth: 'Bearer token-1' }]);
});
