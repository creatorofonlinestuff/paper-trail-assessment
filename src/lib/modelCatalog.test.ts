import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_TASK_POLICIES,
  MODEL_CATALOG,
  RETIRED_MODEL_PATTERN,
  findCatalogModel,
  healthStateFromMetrics,
  parseCustomModelId,
  resolveModelForTask,
} from './modelCatalog.ts';

test('MODEL_CATALOG exposes modern Gemini, Anthropic, OpenAI, Mistral & OpenRouter models with zero retired IDs', () => {
  const providers = new Set(MODEL_CATALOG.map((m) => m.provider));
  assert.ok(providers.has('gemini'));
  assert.ok(providers.has('anthropic'));
  assert.ok(providers.has('openai'));
  assert.ok(providers.has('mistral'));
  assert.ok(providers.has('openrouter'));

  for (const entry of MODEL_CATALOG) {
    assert.equal(
      RETIRED_MODEL_PATTERN.test(entry.id),
      false,
      `Retired model slipped into catalog: ${entry.id}`,
    );
  }
  assert.equal(findCatalogModel('google/gemini-2.5-flash'), undefined);
  assert.equal(findCatalogModel('gemini-1.5-pro'), undefined);
  assert.equal(findCatalogModel('gemini-3.5-flash-lite')?.id, 'gemini-3.5-flash-lite');
});

test('resolveModelForTask respects separate teacher policies for grading vs paper creation', () => {
  const gradingPolicy = {
    ...DEFAULT_TASK_POLICIES.grading,
    mode: 'specific' as const,
    provider: 'anthropic' as const,
    modelId: 'claude-sonnet-4-5',
  };
  const paperPolicy = {
    ...DEFAULT_TASK_POLICIES.paper_creation,
    mode: 'specific' as const,
    provider: 'openai' as const,
    modelId: 'gpt-4.1',
  };

  const g = resolveModelForTask({
    taskId: 'grading',
    policy: gradingPolicy,
    configuredProviders: ['gemini', 'anthropic', 'openai'],
    role: 'teacher',
  });
  const p = resolveModelForTask({
    taskId: 'paper_creation',
    policy: paperPolicy,
    configuredProviders: ['gemini', 'anthropic', 'openai'],
    role: 'teacher',
  });

  assert.equal(g.provider, 'anthropic');
  assert.equal(g.modelId, 'claude-sonnet-4-5');
  assert.equal(g.usedFallback, false);
  assert.equal(p.provider, 'openai');
  assert.equal(p.modelId, 'gpt-4.1');
  assert.equal(p.usedFallback, false);
});

test('resolveModelForTask falls back cleanly when preferred provider is unavailable and blocks student override on grading', () => {
  const unavailablePolicy = {
    ...DEFAULT_TASK_POLICIES.paper_creation,
    mode: 'specific' as const,
    provider: 'anthropic' as const,
    modelId: 'claude-opus-4-1',
  };
  const fallback = resolveModelForTask({
    taskId: 'paper_creation',
    policy: unavailablePolicy,
    configuredProviders: ['gemini', 'openai'],
    role: 'teacher',
  });
  assert.equal(fallback.usedFallback, true);
  assert.ok(fallback.provider === 'gemini' || fallback.provider === 'openai');

  const studentAttempt = resolveModelForTask({
    taskId: 'grading',
    policy: {
      ...DEFAULT_TASK_POLICIES.grading,
      mode: 'specific',
      provider: 'gemini',
      modelId: 'gemini-4-hydrogen',
    },
    sessionOverride: { modelId: 'gpt-4.1-mini' },
    configuredProviders: ['gemini', 'openai'],
    role: 'student',
  });
  assert.equal(studentAttempt.modelId, 'gemini-4-hydrogen');
});

test('healthStateFromMetrics maps telemetry into calm plain-language states', () => {
  assert.equal(
    healthStateFromMetrics({ configured: false, inCooldown: false, healthScore: 0, avgLatencyMs: null }).state,
    'not_connected',
  );
  assert.equal(
    healthStateFromMetrics({ configured: true, inCooldown: true, healthScore: 15, avgLatencyMs: 900 }).state,
    'unavailable',
  );
  assert.equal(
    healthStateFromMetrics({ configured: true, inCooldown: false, healthScore: 95, avgLatencyMs: 14500 }).state,
    'slower',
  );
  assert.equal(
    healthStateFromMetrics({ configured: true, inCooldown: false, healthScore: 96, avgLatencyMs: 1200 }).state,
    'working_well',
  );
});

test('parseCustomModelId accepts any provider-qualified model and rejects bad ids', () => {
  assert.deepEqual(parseCustomModelId('openai:gpt-6-mini'), { provider: 'openai', modelId: 'gpt-6-mini' });
  assert.deepEqual(parseCustomModelId('mistral/mistral-large-3'), { provider: 'mistral', modelId: 'mistral-large-3' });
  assert.deepEqual(parseCustomModelId('deepseek:deepseek-v4'), { provider: 'deepseek', modelId: 'deepseek-v4' });
  assert.equal(parseCustomModelId('unknown:model'), null);
  assert.equal(parseCustomModelId('openai'), null);
  assert.equal(parseCustomModelId('openai:'), null);
  assert.equal(parseCustomModelId('gemini:gemini-2.5-flash'), null);
  assert.equal(parseCustomModelId(''), null);
});

test('resolveModelForTask honors custom session and policy models', () => {
  const session = resolveModelForTask({
    taskId: 'paper_creation',
    policy: DEFAULT_TASK_POLICIES.paper_creation,
    sessionOverride: { modelId: 'openai:gpt-6-mini' },
    configuredProviders: ['gemini', 'openai'],
    role: 'teacher',
  });
  assert.equal(session.provider, 'openai');
  assert.equal(session.modelId, 'openai:gpt-6-mini');
  assert.equal(session.usedFallback, false);

  const policy = resolveModelForTask({
    taskId: 'paper_creation',
    policy: { ...DEFAULT_TASK_POLICIES.paper_creation, mode: 'specific', modelId: 'mistral:mistral-large-3' },
    configuredProviders: ['gemini', 'mistral'],
    role: 'teacher',
  });
  assert.equal(policy.provider, 'mistral');
  assert.equal(policy.modelId, 'mistral:mistral-large-3');

  const unconfigured = resolveModelForTask({
    taskId: 'paper_creation',
    policy: DEFAULT_TASK_POLICIES.paper_creation,
    sessionOverride: { modelId: 'groq:llama-5-70b' },
    configuredProviders: ['gemini'],
    role: 'teacher',
  });
  assert.notEqual(unconfigured.modelId, 'groq:llama-5-70b');
});
