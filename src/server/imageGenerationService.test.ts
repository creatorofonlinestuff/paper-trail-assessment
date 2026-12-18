import test from 'node:test';
import assert from 'node:assert/strict';
import { extractOpenAIImage, resolveImageProviderOrder } from './imageGenerationService.ts';

test('resolveImageProviderOrder prefers the requested provider and skips unconfigured ones', () => {
  assert.deepEqual(
    resolveImageProviderOrder('auto', { openrouter: false, gemini: true, openai: true }),
    ['gemini', 'openai'],
  );
  assert.deepEqual(
    resolveImageProviderOrder('openai', { openrouter: true, gemini: true, openai: true }),
    ['openai', 'openrouter', 'gemini'],
  );
  assert.deepEqual(
    resolveImageProviderOrder('openrouter', { openrouter: false, gemini: true, openai: false }),
    ['gemini'],
  );
  assert.deepEqual(
    resolveImageProviderOrder('auto', { openrouter: false, gemini: false, openai: false }),
    [],
  );
});

test('extractOpenAIImage reads base64 and URL image payloads', () => {
  const b64 = 'A'.repeat(80);
  const fromBase64 = extractOpenAIImage({ data: [{ b64_json: b64 }] });
  assert.equal(fromBase64.startsWith('data:image/png;base64,'), true);
  assert.equal(
    extractOpenAIImage({ data: [{ url: 'https://example.com/figure.png' }] }),
    'https://example.com/figure.png',
  );
  assert.equal(extractOpenAIImage({ data: [] }), '');
  assert.equal(extractOpenAIImage(null), '');
});
