import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeProviderHealthScore,
  extractJsonFromText,
  formatFriendlyProviderError,
  getModelRegistry,
} from '../server/aiGateway';

test('model registry contains zero retired gemini-2.5-flash identifiers', () => {
  const reg = getModelRegistry();
  for (const [id, cfg] of Object.entries(reg)) {
    for (const m of cfg.models) {
      assert.doesNotMatch(
        m,
        /gemini-2\.5-flash|gemini-2\.0-flash|gemini-1\.5/i,
        `Provider ${id} must not reference deprecated model ${m}`,
      );
    }
  }
});

test('formatFriendlyProviderError maps raw OpenRouter 404 JSON into calm actionable text', () => {
  const msg = formatFriendlyProviderError(
    'OpenRouter',
    'HTTP 404: {"error":{"message":"google/gemini-2.5-flash is no longer available on OpenRouter"}}',
  );
  assert.doesNotMatch(msg, /HTTP 404|\{"error"/);
  assert.match(msg, /retired that model endpoint/i);
});

test('computeProviderHealthScore penalizes failures & cooldowns and rewards fast valid calls', () => {
  const healthy = computeProviderHealthScore({
    totalCalls: 10,
    totalFailures: 0,
    schemaValidCount: 10,
    avgLatencyMs: 1800,
    consecutiveFailures: 0,
    inCooldown: false,
    baseQualityWeight: 0.95,
  });
  const degraded = computeProviderHealthScore({
    totalCalls: 10,
    totalFailures: 5,
    schemaValidCount: 3,
    avgLatencyMs: 22000,
    consecutiveFailures: 2,
    inCooldown: false,
    baseQualityWeight: 0.95,
  });
  const cooled = computeProviderHealthScore({
    totalCalls: 5,
    totalFailures: 3,
    schemaValidCount: 2,
    avgLatencyMs: 5000,
    consecutiveFailures: 3,
    inCooldown: true,
    baseQualityWeight: 0.95,
  });
  assert.ok(healthy > degraded);
  assert.equal(cooled, 15);
});

test('extractJsonFromText parses raw JSON and markdown-fenced JSON cleanly', () => {
  assert.deepEqual(extractJsonFromText('{"marks":72}'), { marks: 72 });
  assert.deepEqual(extractJsonFromText('```json\n{"marks":72}\n```'), { marks: 72 });
});
