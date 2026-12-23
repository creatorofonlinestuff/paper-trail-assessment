import test from 'node:test';
import assert from 'node:assert/strict';
import { aiProviderReadiness, readProviderKey } from './aiGateway.ts';

const PROVIDER_ENVS = [
  'GEMINI_API_KEY',
  'OPENAI_API_KEY',
  'ANTHROPIC_API_KEY',
  'MISTRAL_API_KEY',
  'OPENROUTER_API_KEY',
  'GROQ_API_KEY',
  'DEEPSEEK_API_KEY',
];

function withEnv(values: Record<string, string | undefined>, run: () => void): void {
  const saved = Object.fromEntries(PROVIDER_ENVS.map((key) => [key, process.env[key]]));
  for (const key of PROVIDER_ENVS) delete process.env[key];
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  try {
    run();
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

test('readiness is booleans only and never leaks key material', () => {
  withEnv(
    {
      GEMINI_API_KEY: 'AIzaSyREAL-LOOKING-KEY-123456',
      OPENAI_API_KEY: 'MY_OPENAI_API_KEY',
      OPENROUTER_API_KEY: 'sk-or-v1-abcdefgh',
    },
    () => {
      const readiness = aiProviderReadiness();
      assert.equal(readiness.gemini, true);
      assert.equal(readiness.openai, false, 'placeholder keys are ignored');
      assert.equal(readiness.openrouter, true);
      assert.equal(readiness.anthropic, false);
      assert.equal(readiness.anyTextProvider, true);
      const serialized = JSON.stringify(readiness);
      for (const forbidden of ['AIza', 'sk-or', 'OPENAI_API_KEY', 'abcdefgh']) {
        assert.equal(serialized.includes(forbidden), false, `leaked ${forbidden}`);
      }
      assert.ok(Object.values(readiness).every((value) => typeof value === 'boolean'));
    },
  );
});

test('no configured keys means no text provider', () => {
  withEnv({}, () => {
    const readiness = aiProviderReadiness();
    assert.equal(readiness.anyTextProvider, false);
    assert.equal(Object.values(readiness).every((value) => value === false), true);
  });
});

test('readProviderKey accepts provider aliases and rejects placeholders', () => {
  withEnv({ OPENAI: 'sk-live-12345678' }, () => {
    assert.equal(readProviderKey('OPENAI_API_KEY'), 'sk-live-12345678');
  });
  withEnv({ GEMINI_API_KEY: 'changeme' }, () => {
    assert.equal(readProviderKey('GEMINI_API_KEY'), '');
  });
  withEnv({ GEMINI_API_KEY: 'short' }, () => {
    assert.equal(readProviderKey('GEMINI_API_KEY'), '', 'keys shorter than 8 chars are not usable');
  });
});
