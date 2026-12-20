import test from 'node:test';
import assert from 'node:assert/strict';
import { decryptPromptValue, encryptPromptValue, loadPromptVault } from './promptVault.ts';
import { DEFAULT_PROMPTS, parsePromptEnv, renderPrompt } from '../lib/ai/promptRegistry.ts';

const SECRET = 'test-only-prompt-secret';

test('prompt values round-trip through AES-256-GCM and reject a wrong key', () => {
  const encrypted = encryptPromptValue('nuanced rubric instructions', SECRET);
  assert.match(encrypted, /^enc:v1:/);
  assert.equal(decryptPromptValue(encrypted, SECRET), 'nuanced rubric instructions');
  assert.equal(decryptPromptValue(encrypted, 'wrong-secret'), null);
  assert.equal(decryptPromptValue('plain text', SECRET), null);
});

test('the vault loads encrypted overrides, skips unknown keys, and never needs plaintext', () => {
  const rubricOverride = JSON.stringify({
    version: 9,
    instructions: 'Custom nuanced rubric instructions for {{subject}}.',
  });
  const file = [
    '# prompt vault',
    `PT_PROMPT_RUBRIC_NUANCE=${encryptPromptValue(rubricOverride, SECRET)}`,
    `PT_PROMPT_NOT_A_REAL_PROMPT=${encryptPromptValue('{"x":1}', SECRET)}`,
    `PT_PROMPT_QUESTION_NUANCE=${encryptPromptValue('{"version":2}', 'wrong-key')}`,
  ].join('\n');

  const result = loadPromptVault({
    filePath: 'virtual-prompts.env',
    secret: SECRET,
    exists: () => true,
    readFile: () => file,
  });

  assert.equal(result.source, 'file');
  assert.deepEqual(result.loadedKeys, ['rubric_nuance']);
  assert.equal(result.overrides.rubric_nuance?.version, 9);
  assert.match(String(result.overrides.rubric_nuance?.instructions), /Custom nuanced rubric/);
  assert.equal(result.overrides.rubric_nuance?.system, DEFAULT_PROMPTS.rubric_nuance.system);
  assert.deepEqual(result.skippedKeys.sort(), ['PT_PROMPT_NOT_A_REAL_PROMPT', 'PT_PROMPT_QUESTION_NUANCE']);
});

test('a missing vault file degrades to registry defaults', () => {
  const result = loadPromptVault({ filePath: 'nope.env', exists: () => false, secret: SECRET });
  assert.equal(result.source, 'missing');
  assert.deepEqual(result.overrides, {});
  const rendered = renderPrompt('study_plan_coach', { strand: 'Algebra' });
  assert.equal(rendered.key, 'study_plan_coach');
  assert.match(rendered.user, /Output contract:/);
});

test('parsePromptEnv ignores comments, blank lines and malformed names', () => {
  const parsed = parsePromptEnv(['# note', '', 'GOOD_KEY=value', 'BAD KEY=value', 'QUOTED="hello"'].join('\n'));
  assert.deepEqual(parsed, { GOOD_KEY: 'value', QUOTED: 'hello' });
});

test('every default prompt carries guardrails and an output contract', () => {
  for (const key of Object.keys(DEFAULT_PROMPTS) as Array<keyof typeof DEFAULT_PROMPTS>) {
    const template = DEFAULT_PROMPTS[key];
    assert.ok(template.guardrails.length >= 2, `${key} needs guardrails`);
    assert.match(template.outputContract, /JSON|json/, `${key} needs a structured contract`);
    assert.ok(!/sk-[a-zA-Z0-9]/.test(template.instructions), `${key} must not embed secrets`);
  }
});
