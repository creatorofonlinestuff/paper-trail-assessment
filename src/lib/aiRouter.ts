import type express from 'express';
import { GoogleGenAI, ThinkingLevel } from '@google/genai';

export interface AiProviderStatus {
  provider: 'gemini' | 'groq' | 'openrouter' | 'openai' | 'anthropic';
  label: string;
  configured: boolean;
  keyCount: number;
  models: string[];
  activeCooldowns: number;
}

export interface RouterGenerateParams {
  contents: any;
  systemInstruction?: string;
  thinkingLevel?: ThinkingLevel;
  responseMimeType?: string;
  responseSchema?: any;
  preferredTier?: 'quality' | 'fast';
  preferredModel?: string;
  tools?: any[];
  req?: express.Request;
}

export interface RouterGenerateResult {
  text: string;
  provider: string;
  model: string;
  candidates?: any[];
  raw?: any;
  attempts: Array<{ provider: string; model: string; status: 'ok' | 'failed'; reason?: string }>;
}

const GEMINI_QUALITY_MODELS = [
  'gemini-4-hydrogen',
  'gemini-4-argon',
  'gemini-4-neon',
  'gemini-3.5-flash-lite',
  'gemini-3.1-flash-lite',
  'gemma-4-31b-it',
  'gemma-4-26b-a4b-it',
];

const GEMINI_FAST_MODELS = [
  'gemini-4-hydrogen',
  'gemini-3.5-flash-lite',
  'gemini-3.1-flash-lite',
  'gemini-4-argon',
  'gemma-4-26b-a4b-it',
  'gemma-4-31b-it',
];

const cooldownUntil = new Map<string, number>();

function isCoolingDown(bucketKey: string): boolean {
  const until = cooldownUntil.get(bucketKey);
  if (!until) return false;
  if (Date.now() >= until) {
    cooldownUntil.delete(bucketKey);
    return false;
  }
  return true;
}

function markCooldown(bucketKey: string, durationMs: number) {
  cooldownUntil.set(bucketKey, Date.now() + durationMs);
}

function parseKeyList(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(/[\n,;]+/)
    .map((k) => k.trim())
    .filter((k) => Boolean(k) && k !== 'MY_GEMINI_API_KEY' && k !== 'your-api-key');
}

export function getGeminiApiKeys(req?: express.Request): string[] {
  const keys: string[] = [];
  const headerKey = req ? String(req.header('x-ai-gemini-key') || '').trim() : '';
  if (headerKey) keys.push(...parseKeyList(headerKey));

  keys.push(
    ...parseKeyList(process.env.GEMINI_API_KEY),
    ...parseKeyList(process.env.GEMINI_API_KEYS),
    ...parseKeyList(process.env.GOOGLE_API_KEY),
    ...parseKeyList(process.env.GEMINI_API_KEY_2),
    ...parseKeyList(process.env.GEMINI_API_KEY_3),
    ...parseKeyList(process.env.GEMINI_API_KEY_4),
    ...parseKeyList(process.env.GEMINI_API_KEY_5),
  );

  return [...new Set(keys)];
}

export function getExternalProviderKeys(req?: express.Request) {
  const groqKeys = [
    ...parseKeyList(req ? String(req.header('x-ai-groq-key') || '') : ''),
    ...parseKeyList(process.env.GROQ_API_KEY),
    ...parseKeyList(process.env.GROQ_API_KEYS),
  ];
  const openrouterKeys = [
    ...parseKeyList(req ? String(req.header('x-ai-openrouter-key') || '') : ''),
    ...parseKeyList(process.env.OPENROUTER_API_KEY),
    ...parseKeyList(process.env.OPENROUTER_API_KEYS),
  ];
  const openaiKeys = [
    ...parseKeyList(req ? String(req.header('x-ai-openai-key') || '') : ''),
    ...parseKeyList(process.env.OPENAI_API_KEY),
    ...parseKeyList(process.env.OPENAI_API_KEYS),
  ];
  const openaiBaseUrl =
    (req ? String(req.header('x-ai-openai-base-url') || '').trim() : '') ||
    String(process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1').trim().replace(/\/+$/, '');
  const anthropicKeys = [
    ...parseKeyList(req ? String(req.header('x-ai-anthropic-key') || '') : ''),
    ...parseKeyList(process.env.ANTHROPIC_API_KEY),
  ];
  return {
    groqKeys: [...new Set(groqKeys)],
    openrouterKeys: [...new Set(openrouterKeys)],
    openaiKeys: [...new Set(openaiKeys)],
    openaiBaseUrl,
    anthropicKeys: [...new Set(anthropicKeys)],
  };
}

export function getAiProvidersStatus(req?: express.Request): AiProviderStatus[] {
  const geminiKeys = getGeminiApiKeys(req);
  const ext = getExternalProviderKeys(req);
  const countCooldowns = (prefix: string) => {
    let n = 0;
    for (const [k, until] of cooldownUntil.entries()) {
      if (k.startsWith(prefix) && until > Date.now()) n += 1;
    }
    return n;
  };
  return [
    {
      provider: 'gemini',
      label: 'Google Gemini & Gemma 4 Cascade',
      configured: geminiKeys.length > 0,
      keyCount: geminiKeys.length,
      models: GEMINI_QUALITY_MODELS,
      activeCooldowns: countCooldowns('gemini:'),
    },
    {
      provider: 'groq',
      label: 'Groq (Llama 3.3 / High-Speed Fallback)',
      configured: ext.groqKeys.length > 0,
      keyCount: ext.groqKeys.length,
      models: ['llama-3.3-70b-versatile', 'llama-3.1-8b-instant'],
      activeCooldowns: countCooldowns('groq:'),
    },
    {
      provider: 'openrouter',
      label: 'OpenRouter Multi-Model Pool',
      configured: ext.openrouterKeys.length > 0,
      keyCount: ext.openrouterKeys.length,
      models: ['google/gemma-3-27b-it:free', 'meta-llama/llama-3.3-70b-instruct:free', 'openai/gpt-4o-mini'],
      activeCooldowns: countCooldowns('openrouter:'),
    },
    {
      provider: 'openai',
      label: 'OpenAI / Compatible Endpoint',
      configured: ext.openaiKeys.length > 0,
      keyCount: ext.openaiKeys.length,
      models: [process.env.OPENAI_MODEL || 'gpt-4o-mini'],
      activeCooldowns: countCooldowns('openai:'),
    },
    {
      provider: 'anthropic',
      label: 'Anthropic Claude Fallback',
      configured: ext.anthropicKeys.length > 0,
      keyCount: ext.anthropicKeys.length,
      models: ['claude-3-5-haiku-latest'],
      activeCooldowns: countCooldowns('anthropic:'),
    },
  ];
}

export function createGeminiClientForRequest(req?: express.Request, apiVersion?: 'v1' | 'v1beta'): GoogleGenAI {
  const keys = getGeminiApiKeys(req);
  if (!keys.length) {
    throw new Error('Server GEMINI_API_KEY is not configured. Add a Gemini API key in .env or in AI Provider Settings.');
  }
  return new GoogleGenAI({
    apiKey: keys[0],
    ...(apiVersion ? { apiVersion } : {}),
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

function classifyHttpOrSdkError(err: unknown): { retryable: boolean; cooldownMs: number; reason: string; status: number } {
  const raw = err instanceof Error ? err.message : String(err || 'AI error');
  const lower = raw.toLowerCase();
  let code = Number((err as any)?.status || 0);
  try {
    const parsed = JSON.parse(raw);
    if (parsed?.error?.code) code = Number(parsed.error.code);
  } catch {}
  if (code === 429 || lower.includes('429') || lower.includes('resource_exhausted') || lower.includes('quota') || lower.includes('rate limit')) {
    return { retryable: true, cooldownMs: 45_000, reason: 'quota/rate-limited (429)', status: 429 };
  }
  if (code === 503 || code === 502 || lower.includes('503') || lower.includes('unavailable') || lower.includes('high demand') || lower.includes('overloaded')) {
    return { retryable: true, cooldownMs: 15_000, reason: 'service overloaded (503)', status: 503 };
  }
  if (code === 404 || lower.includes('not found') || lower.includes('not supported') || lower.includes('does not exist')) {
    return { retryable: true, cooldownMs: 120_000, reason: 'model unsupported/not found', status: 404 };
  }
  if (code === 401 || code === 403 || lower.includes('api key not valid') || lower.includes('unauthorized') || lower.includes('invalid api key')) {
    return { retryable: true, cooldownMs: 120_000, reason: 'auth/key rejected', status: 401 };
  }
  return { retryable: false, cooldownMs: 0, reason: raw.slice(0, 180), status: code || 500 };
}

function extractTextPromptFromContents(contents: any): string {
  if (typeof contents === 'string') return contents;
  if (Array.isArray(contents)) {
    return contents
      .map((part) => {
        if (typeof part === 'string') return part;
        if (part?.text) return String(part.text);
        if (part?.inlineData) return `[Attached binary: ${part.inlineData.mimeType || 'file'}]`;
        return '';
      })
      .filter(Boolean)
      .join('\n\n');
  }
  if (contents && typeof contents === 'object' && contents.text) return String(contents.text);
  return String(contents || '');
}

function cleanJsonText(rawText: string): string {
  const trimmed = rawText.trim();
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  if (fenced) return fenced[1].trim();
  const firstBrace = trimmed.indexOf('{');
  const lastBrace = trimmed.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    return trimmed.slice(firstBrace, lastBrace + 1);
  }
  return trimmed;
}

async function callOpenAiCompatibleProvider(params: {
  provider: 'groq' | 'openrouter' | 'openai';
  endpoint: string;
  apiKey: string;
  model: string;
  systemInstruction?: string;
  userText: string;
  wantJson: boolean;
  schemaHint?: any;
}): Promise<string> {
  const sysParts = [params.systemInstruction || 'You are a helpful academic AI assistant.'];
  if (params.wantJson) {
    sysParts.push(
      'CRITICAL OUTPUT FORMAT: Respond with ONLY valid raw JSON (no markdown fences, no commentary outside JSON)' +
        (params.schemaHint ? ` matching this JSON schema:\n${JSON.stringify(params.schemaHint).slice(0, 3500)}` : '.'),
    );
  }

  const res = await fetch(params.endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${params.apiKey}`,
      ...(params.provider === 'openrouter' ? { 'HTTP-Referer': process.env.APP_URL || 'http://localhost:3000', 'X-Title': 'Papertrail Assessment' } : {}),
    },
    body: JSON.stringify({
      model: params.model,
      messages: [
        { role: 'system', content: sysParts.join('\n\n') },
        { role: 'user', content: params.userText.slice(0, 32000) },
      ],
      temperature: 0.35,
      ...(params.wantJson && params.provider !== 'openrouter' ? { response_format: { type: 'json_object' } } : {}),
    }),
  });

  if (!res.ok) {
    const bodyText = await res.text().catch(() => '');
    const err: any = new Error(`${params.provider} HTTP ${res.status}: ${bodyText.slice(0, 300)}`);
    err.status = res.status;
    throw err;
  }

  const payload: any = await res.json();
  const text = String(payload?.choices?.[0]?.message?.content || '').trim();
  if (!text) throw new Error(`${params.provider} returned empty content.`);
  return params.wantJson ? cleanJsonText(text) : text;
}

async function callAnthropicProvider(params: {
  apiKey: string;
  model: string;
  systemInstruction?: string;
  userText: string;
  wantJson: boolean;
  schemaHint?: any;
}): Promise<string> {
  const sysParts = [params.systemInstruction || 'You are a helpful academic AI assistant.'];
  if (params.wantJson) {
    sysParts.push(
      'CRITICAL OUTPUT FORMAT: Output ONLY valid raw JSON' +
        (params.schemaHint ? ` matching this schema:\n${JSON.stringify(params.schemaHint).slice(0, 3500)}` : '.'),
    );
  }

  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': params.apiKey,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model: params.model,
      max_tokens: 4096,
      system: sysParts.join('\n\n'),
      messages: [{ role: 'user', content: params.userText.slice(0, 32000) }],
    }),
  });
  if (!res.ok) {
    const bodyText = await res.text().catch(() => '');
    const err: any = new Error(`Anthropic HTTP ${res.status}: ${bodyText.slice(0, 300)}`);
    err.status = res.status;
    throw err;
  }
  const payload: any = await res.json();
  const text = Array.isArray(payload?.content)
    ? payload.content
        .filter((c: any) => c?.type === 'text')
        .map((c: any) => c.text)
        .join('')
        .trim()
    : '';
  if (!text) throw new Error('Anthropic returned empty content.');
  return params.wantJson ? cleanJsonText(text) : text;
}

export async function generateWithResilience(params: RouterGenerateParams): Promise<RouterGenerateResult> {
  const geminiKeys = getGeminiApiKeys(params.req);
  const ext = getExternalProviderKeys(params.req);
  const wantJson = params.responseMimeType === 'application/json';
  const attempts: RouterGenerateResult['attempts'] = [];

  if (
    !geminiKeys.length &&
    !ext.groqKeys.length &&
    !ext.openrouterKeys.length &&
    !ext.openaiKeys.length &&
    !ext.anthropicKeys.length
  ) {
    throw new Error(
      'No AI provider keys configured. Add GEMINI_API_KEY (or backup Groq/OpenRouter/OpenAI/Anthropic keys) in .env or Account AI Settings.',
    );
  }

  const baseModelOrder = params.preferredTier === 'fast' ? GEMINI_FAST_MODELS : GEMINI_QUALITY_MODELS;
  const headerPreferred = params.req ? String(params.req.header('x-ai-preferred-model') || '').trim() : '';
  const requested = params.preferredModel || headerPreferred;
  const geminiModels = requested && !requested.startsWith('gemini-2.') && !requested.startsWith('gemini-1.')
    ? [requested, ...baseModelOrder.filter((m) => m !== requested)]
    : baseModelOrder;

  let lastError: any = null;

  // 1. Cascade across all Gemini API keys and Gemini 4 / 3.5 / Gemma 4 models
  for (const key of geminiKeys) {
    const keyTag = key.slice(-6);
    const ai = new GoogleGenAI({
      apiKey: key,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });

    for (const model of geminiModels) {
      const bucket = `gemini:${keyTag}:${model}`;
      if (isCoolingDown(bucket)) continue;

      const isGemma = model.startsWith('gemma-');
      const supportsThinking = model.startsWith('gemini-4') || model.startsWith('gemini-3.');

      try {
        const config: Record<string, any> = {};
        if (params.systemInstruction) {
          config.systemInstruction =
            isGemma && wantJson
              ? `${params.systemInstruction}\n\nCRITICAL: Return ONLY valid JSON matching schema: ${JSON.stringify(params.responseSchema || {}).slice(0, 3000)}`
              : params.systemInstruction;
        }
        if (supportsThinking && params.thinkingLevel && !isGemma) {
          config.thinkingConfig = { thinkingLevel: params.thinkingLevel };
        }
        if (params.tools?.length && !isGemma) {
          config.tools = params.tools;
        }
        if (!isGemma && params.responseMimeType) {
          config.responseMimeType = params.responseMimeType;
        }
        if (!isGemma && params.responseSchema) {
          config.responseSchema = params.responseSchema;
        }

        const response = await ai.models.generateContent({
          model,
          contents: params.contents,
          config,
        });

        const rawText = String(response.text || '').trim();
        if (!rawText) throw new Error(`${model} returned empty text.`);
        const finalText = wantJson ? cleanJsonText(rawText) : rawText;
        attempts.push({ provider: 'gemini', model, status: 'ok' });
        return {
          text: finalText,
          provider: 'gemini',
          model,
          candidates: response.candidates,
          raw: response,
          attempts,
        };
      } catch (err) {
        lastError = err;
        const info = classifyHttpOrSdkError(err);
        attempts.push({ provider: 'gemini', model, status: 'failed', reason: info.reason });
        if (info.cooldownMs > 0) {
          markCooldown(bucket, info.cooldownMs);
        }
        if (!info.retryable) {
          throw err;
        }
      }
    }
  }

  // 2. Fallback across external providers (Groq -> OpenRouter -> OpenAI -> Anthropic)
  const userText = extractTextPromptFromContents(params.contents);

  for (const key of ext.groqKeys) {
    for (const model of ['llama-3.3-70b-versatile', 'llama-3.1-8b-instant']) {
      const bucket = `groq:${key.slice(-6)}:${model}`;
      if (isCoolingDown(bucket)) continue;
      try {
        const text = await callOpenAiCompatibleProvider({
          provider: 'groq',
          endpoint: 'https://api.groq.com/openai/v1/chat/completions',
          apiKey: key,
          model,
          systemInstruction: params.systemInstruction,
          userText,
          wantJson,
          schemaHint: params.responseSchema,
        });
        attempts.push({ provider: 'groq', model, status: 'ok' });
        return { text, provider: 'groq', model, attempts };
      } catch (err) {
        lastError = err;
        const info = classifyHttpOrSdkError(err);
        attempts.push({ provider: 'groq', model, status: 'failed', reason: info.reason });
        if (info.cooldownMs > 0) markCooldown(bucket, info.cooldownMs);
      }
    }
  }

  for (const key of ext.openrouterKeys) {
    for (const model of ['google/gemma-3-27b-it:free', 'meta-llama/llama-3.3-70b-instruct:free', 'openai/gpt-4o-mini']) {
      const bucket = `openrouter:${key.slice(-6)}:${model}`;
      if (isCoolingDown(bucket)) continue;
      try {
        const text = await callOpenAiCompatibleProvider({
          provider: 'openrouter',
          endpoint: 'https://openrouter.ai/api/v1/chat/completions',
          apiKey: key,
          model,
          systemInstruction: params.systemInstruction,
          userText,
          wantJson,
          schemaHint: params.responseSchema,
        });
        attempts.push({ provider: 'openrouter', model, status: 'ok' });
        return { text, provider: 'openrouter', model, attempts };
      } catch (err) {
        lastError = err;
        const info = classifyHttpOrSdkError(err);
        attempts.push({ provider: 'openrouter', model, status: 'failed', reason: info.reason });
        if (info.cooldownMs > 0) markCooldown(bucket, info.cooldownMs);
      }
    }
  }

  for (const key of ext.openaiKeys) {
    const model = process.env.OPENAI_MODEL || 'gpt-4o-mini';
    const bucket = `openai:${key.slice(-6)}:${model}`;
    if (isCoolingDown(bucket)) continue;
    try {
      const text = await callOpenAiCompatibleProvider({
        provider: 'openai',
        endpoint: `${ext.openaiBaseUrl}/chat/completions`,
        apiKey: key,
        model,
        systemInstruction: params.systemInstruction,
        userText,
        wantJson,
        schemaHint: params.responseSchema,
      });
      attempts.push({ provider: 'openai', model, status: 'ok' });
      return { text, provider: 'openai', model, attempts };
    } catch (err) {
      lastError = err;
      const info = classifyHttpOrSdkError(err);
      attempts.push({ provider: 'openai', model, status: 'failed', reason: info.reason });
      if (info.cooldownMs > 0) markCooldown(bucket, info.cooldownMs);
    }
  }

  for (const key of ext.anthropicKeys) {
    const model = 'claude-3-5-haiku-latest';
    const bucket = `anthropic:${key.slice(-6)}:${model}`;
    if (isCoolingDown(bucket)) continue;
    try {
      const text = await callAnthropicProvider({
        apiKey: key,
        model,
        systemInstruction: params.systemInstruction,
        userText,
        wantJson,
        schemaHint: params.responseSchema,
      });
      attempts.push({ provider: 'anthropic', model, status: 'ok' });
      return { text, provider: 'anthropic', model, attempts };
    } catch (err) {
      lastError = err;
      const info = classifyHttpOrSdkError(err);
      attempts.push({ provider: 'anthropic', model, status: 'failed', reason: info.reason });
      if (info.cooldownMs > 0) markCooldown(bucket, info.cooldownMs);
    }
  }

  throw lastError || new Error('All configured AI providers are temporarily rate-limited or unavailable.');
}

/**
 * Online Syllabus & Board Exam Research with Google Search grounding + Wikipedia/OpenAlex fallback
 * so online board exam generation works even if search grounding hits temporary quota limits.
 */
export async function gatherOnlineBoardResearch(params: {
  board: string;
  programme: string;
  subject: string;
  topic: string;
  difficulty: string;
  req?: express.Request;
}): Promise<{ context: string; sources: Array<{ title: string; uri: string }> }> {
  const { board, programme, subject, topic, difficulty, req } = params;
  const topicQuery = `${board} ${programme} ${subject} ${topic}`.trim();

  // Attempt 1: Gemini Google Search Grounding across available Gemini keys/models
  const geminiKeys = getGeminiApiKeys(req);
  for (const key of geminiKeys) {
    const ai = new GoogleGenAI({
      apiKey: key,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
    for (const model of ['gemini-4-hydrogen', 'gemini-4-argon', 'gemini-3.5-flash-lite']) {
      const bucket = `gemini-search:${key.slice(-6)}:${model}`;
      if (isCoolingDown(bucket)) continue;
      try {
        const searchPrompt =
          `Research authentic official syllabus objectives, recent past-paper question structures, examiner report traps, ` +
          `and real empirical quantitative data/facts for:\n` +
          `Board: ${board} | Level: ${programme} | Subject: ${subject} | Topic: ${topic || subject}\n` +
          `Difficulty: ${difficulty}\n` +
          `Provide concrete syllabus command terms, verified real-world statistics/constants, tricky edge cases, and official markscheme conventions (e.g. M1/A1/B1, NCERT value points, or IB rubric descriptors).`;
        const res = await ai.models.generateContent({
          model,
          contents: searchPrompt,
          config: {
            tools: [{ googleSearch: {} }],
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          },
        });
        const text = String(res.text || '').trim();
        const chunks: any[] = Array.isArray(res?.candidates?.[0]?.groundingMetadata?.groundingChunks)
          ? res.candidates![0].groundingMetadata!.groundingChunks
          : [];
        const seen = new Set<string>();
        const sources: Array<{ title: string; uri: string }> = [];
        for (const c of chunks) {
          const uri = c?.web?.uri;
          if (uri && !seen.has(uri)) {
            seen.add(uri);
            sources.push({ title: String(c.web.title || uri), uri: String(uri) });
          }
        }
        if (text) {
          return { context: text, sources };
        }
      } catch (err) {
        const info = classifyHttpOrSdkError(err);
        if (info.cooldownMs > 0) markCooldown(bucket, info.cooldownMs);
      }
    }
  }

  // Attempt 2: Public academic fallback (Wikipedia REST + OpenAlex) so online grounding still enriches board papers
  const sources: Array<{ title: string; uri: string }> = [];
  const snippets: string[] = [];
  try {
    const q = encodeURIComponent((topic || subject || 'assessment').slice(0, 100));
    const wikiRes = await fetch(`https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${q}&srlimit=3&format=json&origin=*`);
    if (wikiRes.ok) {
      const wikiJson: any = await wikiRes.json();
      const results = Array.isArray(wikiJson?.query?.search) ? wikiJson.query.search : [];
      for (const r of results) {
        const cleanSnippet = String(r.snippet || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
        const url = `https://en.wikipedia.org/wiki/${encodeURIComponent(String(r.title || '').replace(/\s+/g, '_'))}`;
        snippets.push(`[Wikipedia: ${r.title}] ${cleanSnippet}`);
        sources.push({ title: `Wikipedia · ${r.title}`, uri: url });
      }
    }
  } catch {}

  try {
    const q = encodeURIComponent(topicQuery.slice(0, 100));
    const oaRes = await fetch(`https://api.openalex.org/works?search=${q}&per-page=3`);
    if (oaRes.ok) {
      const oaJson: any = await oaRes.json();
      const works = Array.isArray(oaJson?.results) ? oaJson.results : [];
      for (const w of works) {
        const title = String(w.title || '').trim();
        const url = String(w.doi || w.id || '');
        if (title) {
          snippets.push(`[OpenAlex (${w.publication_year || ''}): ${title}] Cited by ${w.cited_by_count ?? 0}`);
          if (url) sources.push({ title: `OpenAlex · ${title.slice(0, 60)}`, uri: url });
        }
      }
    }
  } catch {}

  return {
    context: snippets.join('\n'),
    sources,
  };
}
