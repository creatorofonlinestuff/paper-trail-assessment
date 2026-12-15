import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ACTIVE_THEME_V1_KEY,
  persistActiveThemeLocally,
  readPersistedActiveTheme,
} from './themePersistenceEngine.ts';
import { buildPrepCoachSystemPrompt, sanitizePrepCoachReply } from './prepCoachEngine.ts';
import { computeResponseDiffs } from './diffAuditEngine.ts';
import { activeAttemptKey } from './storageUtils.ts';

function setupMockLocalStorage() {
  const store = new Map<string, string>();
  (globalThis as any).window = {
    localStorage: {
      getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
      setItem: (k: string, v: string) => {
        store.set(k, String(v));
      },
      removeItem: (k: string) => {
        store.delete(k);
      },
      clear: () => {
        store.clear();
      },
    },
  };
  return store;
}

test('themePersistenceEngine serializes custom AI palette tokens into papertrail_active_theme_v1 and rehydrates', () => {
  const store = setupMockLocalStorage();
  const saved = persistActiveThemeLocally(
    {
      id: 'ai_cobalt_study',
      name: 'AI Cobalt Midnight',
      subtitle: 'Generated Studio Theme',
      mode: 'dark',
      canvas: '#0E1420',
      surface: '#161F30',
      accent: '#3B82F6',
      ink: '#F1F5F9',
      primary: '#2563EB',
      source: 'ai',
      createdAt: Date.now(),
    },
    'teacher_demo',
  );

  assert.ok(saved, 'Saved palette object should be returned');
  const rawStored = store.get(ACTIVE_THEME_V1_KEY);
  assert.ok(rawStored, 'papertrail_active_theme_v1 key should be populated');

  const parsed = JSON.parse(rawStored!);
  assert.ok(parsed.cssVars['--color-bg'], '--color-bg should exist');
  assert.ok(parsed.cssVars['--color-surface'], '--color-surface should exist');
  assert.ok(parsed.cssVars['--color-text'], '--color-text should exist');
  assert.ok(parsed.cssVars['--color-muted'], '--color-muted should exist');
  assert.ok(parsed.cssVars['--color-accent'], '--color-accent should exist');
  assert.equal(parsed.cssVars['--color-primary'], '#2563EB');

  const hydrated = readPersistedActiveTheme('teacher_demo');
  assert.ok(hydrated);
  assert.equal(hydrated.id, 'ai_cobalt_study');
  assert.equal(hydrated.cssVars['--color-primary'], '#2563EB');
});

test('prepCoachEngine includes strict guardrails and redacts leaked exact exam stems', () => {
  const prompt = buildPrepCoachSystemPrompt('AP Calculus AB Unit 4', 'Mathematics', [
    'Related Rates',
    'Linear Approximation',
  ]);
  assert.match(prompt, /NEVER reveal/i);
  assert.match(prompt, /AP Calculus AB Unit 4/);

  const leakedReply =
    'Here is a tip: A spherical balloon inflates at 12 cm^3/s at radius 3 cm. Focus on chain rule.';
  const sanitized = sanitizePrepCoachReply(leakedReply, [
    { prompt: 'A spherical balloon inflates at 12 cm^3/s at radius 3 cm; find dr/dt.' },
  ]);
  assert.equal(sanitized.includes('A spherical balloon inflates'), false);
  assert.ok(sanitized.includes('[Protected Exam Prompt]'));
});

test('diffAuditEngine computes word deltas only on modified answers', () => {
  const diffs = computeResponseDiffs(
    { q1: 'Force equals mass times acceleration.', q2: 'Mitochondria produces ATP.' },
    { q1: 'Net force equals mass multiplied by acceleration in an inertial frame.', q2: 'Mitochondria produces ATP.' },
    { q1: 'Q1', q2: 'Q2' },
  );

  const d1 = diffs.find((d) => d.questionId === 'q1');
  const d2 = diffs.find((d) => d.questionId === 'q2');
  assert.ok(d1 && d1.changed);
  assert.ok(d1.addedCount > 0);
  assert.ok(d2 && !d2.changed);
  assert.equal(d2.addedCount, 0);
  assert.equal(d2.removedCount, 0);
});

test('storageUtils activeAttemptKey isolates sessions by (userId, assessmentId)', () => {
  const keyA = activeAttemptKey('student_1', 'assess_math_101');
  const keyB = activeAttemptKey('student_1', 'assess_seb_202');
  const keyOtherUser = activeAttemptKey('student_2', 'assess_math_101');

  assert.notEqual(keyA, keyB);
  assert.notEqual(keyA, keyOtherUser);
  assert.ok(keyA.includes('student_1'));
  assert.ok(keyA.includes('assess_math_101'));
});
