/**
 * Regenerates the encrypted, gitignored prompts.env from the server prompt
 * registry. The AES-256-GCM key is read from PT_PROMPT_KEY or .env; if absent a
 * new key is generated and appended to .env (never committed).
 *
 * Usage: npx tsx scripts/generate-prompt-vault.ts
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DEFAULT_PROMPTS } from '../src/lib/ai/promptRegistry.ts';
import { encryptPromptValue } from '../src/server/promptVault.ts';

const root = path.resolve(import.meta.dirname, '..');
const envPath = path.join(root, '.env');
const vaultPath = path.join(root, 'prompts.env');

const envText = fs.existsSync(envPath) ? fs.readFileSync(envPath, 'utf8') : '';
let key = process.env.PT_PROMPT_KEY || (envText.match(/^PT_PROMPT_KEY=(.+)$/m)?.[1] || '').trim();
if (!key) {
  key = crypto.randomBytes(32).toString('hex');
  fs.appendFileSync(envPath, `\nPT_PROMPT_KEY=${key}\n`);
  console.log('Generated PT_PROMPT_KEY and appended it to .env (gitignored).');
}

const lines = [
  '# Papertrail encrypted prompt vault. Gitignored; never shipped to the browser.',
  '# Values are AES-256-GCM enc:v1. Decrypt key: PT_PROMPT_KEY (server env only).',
  `# Generated ${new Date().toISOString()}`,
];

for (const [name, template] of Object.entries(DEFAULT_PROMPTS)) {
  const envName = `PT_PROMPT_${name.toUpperCase()}`;
  const payload = JSON.stringify({
    version: template.version,
    system: template.system,
    instructions: template.instructions,
    outputContract: template.outputContract,
    guardrails: template.guardrails,
  });
  lines.push(`${envName}=${encryptPromptValue(payload, key)}`);
}

fs.writeFileSync(vaultPath, lines.join('\n') + '\n', 'utf8');
console.log(`Wrote ${vaultPath} with ${Object.keys(DEFAULT_PROMPTS).length} encrypted prompts.`);
