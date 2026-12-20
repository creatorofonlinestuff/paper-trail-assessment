/**
 * Server-only encrypted prompt vault.
 *
 * `prompts.env` is gitignored. Values use `enc:v1:<iv>:<tag>:<cipher>` with
 * AES-256-GCM. The key comes from PT_PROMPT_KEY and never reaches the client.
 * Any missing file, bad key or malformed value degrades to the built-in
 * registry defaults instead of failing a request.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import {
  DEFAULT_PROMPTS,
  isPromptKey,
  parsePromptEnv,
  type PromptKey,
  type PromptTemplate,
} from '../lib/ai/promptRegistry.ts';

const ENC_PREFIX = 'enc:v1:';
const KEY_SALT = 'papertrail-prompt-vault';

function deriveKey(secret: string): Buffer {
  return crypto.scryptSync(secret, KEY_SALT, 32);
}

export function encryptPromptValue(plaintext: string, secret: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', deriveKey(secret), iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${ENC_PREFIX}${iv.toString('base64')}:${tag.toString('base64')}:${encrypted.toString('base64')}`;
}

export function decryptPromptValue(value: string, secret: string): string | null {
  if (!value.startsWith(ENC_PREFIX) || !secret) return null;
  const [ivPart, tagPart, cipherPart] = value.slice(ENC_PREFIX.length).split(':');
  if (!ivPart || !tagPart || !cipherPart) return null;
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', deriveKey(secret), Buffer.from(ivPart, 'base64'));
    decipher.setAuthTag(Buffer.from(tagPart, 'base64'));
    return Buffer.concat([decipher.update(Buffer.from(cipherPart, 'base64')), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}

export interface PromptVaultLoadResult {
  overrides: Partial<Record<PromptKey, PromptTemplate>>;
  loadedKeys: PromptKey[];
  skippedKeys: string[];
  source: 'file' | 'missing' | 'unreadable';
}

export interface PromptVaultOptions {
  filePath?: string;
  secret?: string;
  readFile?: (path: string) => string;
  exists?: (path: string) => boolean;
  allowPlaintext?: boolean;
}

function mergeOverride(base: PromptTemplate, raw: unknown): PromptTemplate | null {
  if (!raw || typeof raw !== 'object') return null;
  const value = raw as Record<string, unknown>;
  const asString = (input: unknown) => (typeof input === 'string' && input.trim() ? input.trim() : undefined);
  const guardrails = Array.isArray(value.guardrails)
    ? value.guardrails.map((item) => String(item)).filter(Boolean)
    : base.guardrails;
  const version = Number(value.version);
  return {
    ...base,
    version: Number.isFinite(version) && version > 0 ? Math.round(version) : base.version,
    system: asString(value.system) || base.system,
    instructions: asString(value.instructions) || base.instructions,
    outputContract: asString(value.outputContract) || base.outputContract,
    guardrails,
  };
}

export function loadPromptVault(options: PromptVaultOptions = {}): PromptVaultLoadResult {
  const filePath = options.filePath ?? 'prompts.env';
  const secret = options.secret ?? process.env.PT_PROMPT_KEY ?? '';
  const exists = options.exists ?? ((path: string) => fs.existsSync(path));
  const readFile = options.readFile ?? ((path: string) => fs.readFileSync(path, 'utf8'));

  if (!exists(filePath)) return { overrides: {}, loadedKeys: [], skippedKeys: [], source: 'missing' };

  let text: string;
  try {
    text = readFile(filePath);
  } catch {
    return { overrides: {}, loadedKeys: [], skippedKeys: [], source: 'unreadable' };
  }

  const entries = parsePromptEnv(text);
  const overrides: Partial<Record<PromptKey, PromptTemplate>> = {};
  const loadedKeys: PromptKey[] = [];
  const skippedKeys: string[] = [];

  for (const [envKey, rawValue] of Object.entries(entries)) {
    if (!envKey.startsWith('PT_PROMPT_')) continue;
    const promptKey = envKey.slice('PT_PROMPT_'.length).toLowerCase();
    if (!isPromptKey(promptKey)) {
      skippedKeys.push(envKey);
      continue;
    }
    let plaintext: string | null;
    if (rawValue.startsWith(ENC_PREFIX)) {
      plaintext = decryptPromptValue(rawValue, secret);
    } else {
      plaintext = options.allowPlaintext ? rawValue : null;
    }
    if (!plaintext) {
      skippedKeys.push(envKey);
      continue;
    }
    try {
      const merged = mergeOverride(DEFAULT_PROMPTS[promptKey], JSON.parse(plaintext));
      if (merged) {
        overrides[promptKey] = merged;
        loadedKeys.push(promptKey);
      } else {
        skippedKeys.push(envKey);
      }
    } catch {
      skippedKeys.push(envKey);
    }
  }

  return { overrides, loadedKeys, skippedKeys, source: 'file' };
}

let cachedVault: PromptVaultLoadResult | null = null;

export function getServerPromptOverrides(): Partial<Record<PromptKey, PromptTemplate>> {
  if (!cachedVault) cachedVault = loadPromptVault();
  return cachedVault.overrides;
}
