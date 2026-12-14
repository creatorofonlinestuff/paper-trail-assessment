import test from 'node:test';
import assert from 'node:assert';
import { buildPrepCoachSystemPrompt, sanitizePrepCoachReply } from './prepCoachEngine.ts';

test('buildPrepCoachSystemPrompt builds anti-leak guardrail prompt', () => {
  const prompt = buildPrepCoachSystemPrompt('Calculus Final', 'Calculus', ['Induction', 'Series']);
  assert.ok(prompt.includes('NEVER reveal'));
  assert.ok(prompt.includes('Calculus Final'));
});

test('sanitizePrepCoachReply removes any accidental prompt leaks', () => {
  const qs = [{ prompt: 'Calculate the exact derivative of f(x) = x^3 * ln(x)' }];
  const unsafe = 'Here is the test question: Calculate the exact derivative of f(x) = x^3 * ln(x). Good luck!';
  const sanitized = sanitizePrepCoachReply(unsafe, qs);
  assert.ok(!sanitized.includes('Calculate the exact derivative of f(x) = x^3 * ln(x)'));
  assert.ok(sanitized.includes('[Protected Exam Prompt]'));
});
