/**
 * Multi-provider exam-figure image generation.
 *
 * Priority order (configurable):
 *  1. OpenRouter image-capable chat models (OPENROUTER_API_KEY) — reuses the key
 *     the teacher already configured and auto-skips unavailable model slugs.
 *  2. Google Gemini image models (GEMINI_API_KEY).
 *  3. Deterministic local SVG diagram (always available, zero quota).
 *
 * The service never throws for a generation failure: callers always receive a
 * usable figure plus metadata describing which provider actually served it.
 */

import { GoogleGenAI, Modality } from '@google/genai';
import { generateSvgDiagramSvg } from '../lib/customExamGeneratorEngine.ts';
import { REFERENCE_FIGURE_AUTHORING_DIRECTIVE } from '../lib/promptNuance.ts';

export type ImageGenProvider = 'openrouter' | 'gemini' | 'svg';

export interface GenerateAssessmentImageInput {
  prompt: string;
  subject?: string;
  gradeLevel?: string;
  caption?: string;
  aspect?: 'landscape' | 'square' | 'portrait';
  seed?: number;
  preferredProvider?: 'auto' | 'openrouter' | 'gemini';
  timeoutMs?: number;
}

export interface GenerateAssessmentImageResult {
  imageDataUrl: string;
  provider: ImageGenProvider;
  model: string;
  fallbackUsed: boolean;
  notice?: string;
}

function isKeyConfigured(envVar: string): boolean {
  const val = String(process.env[envVar] || '').trim();
  if (!val) return false;
  if (/^MY_.*_KEY$/i.test(val) || val === 'placeholder' || val === 'changeme') return false;
  return val.length >= 8;
}

function envModelList(envKey: string, defaults: string[]): string[] {
  const raw = String(process.env[envKey] || '').trim();
  if (!raw) return defaults;
  const cleaned = raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return cleaned.length ? Array.from(new Set([...cleaned, ...defaults])) : defaults;
}

export function getImageGenerationModels(): { openrouter: string[]; gemini: string[] } {
  return {
    openrouter: envModelList('OPENROUTER_IMAGE_MODEL', [
      'google/gemini-2.5-flash-image-preview',
      'google/gemini-2.5-flash-image',
    ]),
    gemini: envModelList('GEMINI_IMAGE_MODEL', ['gemini-2.5-flash-image']),
  };
}

export function isImageGenerationConfigured(): boolean {
  return isKeyConfigured('OPENROUTER_API_KEY') || isKeyConfigured('GEMINI_API_KEY');
}

function normalizeImageDataUrl(raw: unknown, mimeHint = 'image/png'): string {
  const value = String(raw ?? '').trim();
  if (!value) return '';
  if (/^data:image\/(?:png|jpeg|jpg|webp|gif|svg\+xml);base64,/i.test(value)) {
    return value.replace(/^data:image\/jpg/i, 'data:image/jpeg');
  }
  if (/^data:image\/svg\+xml/i.test(value)) return value;
  if (/^https?:\/\//i.test(value)) return value;
  const cleaned = value.replace(/\s+/g, '');
  if (/^[A-Za-z0-9+/=]+$/.test(cleaned) && cleaned.length > 64) {
    return `data:${mimeHint};base64,${cleaned}`;
  }
  return '';
}

function buildFigurePrompt(input: GenerateAssessmentImageInput): string {
  const aspect =
    input.aspect === 'square'
      ? 'square 1:1 composition'
      : input.aspect === 'portrait'
        ? 'portrait composition'
        : 'landscape 4:3 composition';
  return [
    'Educational exam figure.',
    `Subject context: ${String(input.subject || 'General academic subject').slice(0, 120)}.`,
    input.gradeLevel ? `Target level: ${String(input.gradeLevel).slice(0, 80)}.` : '',
    `Figure to draw: ${String(input.prompt || '').slice(0, 1200)}.`,
    input.caption ? `Intended caption/alt text: ${String(input.caption).slice(0, 240)}.` : '',
    `Layout: ${aspect}.`,
    REFERENCE_FIGURE_AUTHORING_DIRECTIVE,
  ]
    .filter(Boolean)
    .join(' ');
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  return Promise.race([
    promise,
    new Promise<T>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`${label} timed out after ${timeoutMs}ms`)), timeoutMs);
    }),
  ]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

function extractOpenRouterImage(payload: any): string {
  const message = payload?.choices?.[0]?.message;
  if (!message) return '';
  const directImages = Array.isArray(message.images) ? message.images : [];
  for (const entry of directImages) {
    const candidate =
      typeof entry === 'string'
        ? entry
        : entry?.image_url?.url || entry?.url || entry?.image_url || entry?.b64_json || '';
    const normalized = normalizeImageDataUrl(candidate);
    if (normalized) return normalized;
  }
  if (Array.isArray(message.content)) {
    for (const part of message.content) {
      const candidate = part?.image_url?.url || part?.image_url || part?.url || '';
      const normalized = normalizeImageDataUrl(candidate);
      if (normalized) return normalized;
    }
  }
  return '';
}

async function generateWithOpenRouter(
  prompt: string,
  timeoutMs: number,
): Promise<{ imageDataUrl: string; model: string }> {
  const apiKey = String(process.env.OPENROUTER_API_KEY || '').trim();
  if (!apiKey) throw new Error('OPENROUTER_API_KEY not configured');
  const models = getImageGenerationModels().openrouter;
  let lastError = 'OpenRouter image generation unavailable';
  for (const model of models) {
    try {
      const resp = await withTimeout(
        fetch('https://openrouter.ai/api/v1/chat/completions', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${apiKey}`,
            'X-Title': 'Papertrail Assessment Studio',
          },
          body: JSON.stringify({
            model,
            messages: [{ role: 'user', content: prompt }],
            modalities: ['image', 'text'],
          }),
          signal: AbortSignal.timeout(timeoutMs),
        }),
        timeoutMs + 500,
        `OpenRouter image (${model})`,
      );
      if (!resp.ok) {
        const body = await resp.text().catch(() => '');
        lastError = `HTTP ${resp.status}: ${body.slice(0, 160)}`;
        continue;
      }
      const payload = await resp.json();
      const imageDataUrl = extractOpenRouterImage(payload);
      if (imageDataUrl) return { imageDataUrl, model };
      lastError = 'OpenRouter returned no image';
    } catch (err: any) {
      lastError = String(err?.message || 'OpenRouter image request failed');
    }
  }
  throw new Error(lastError);
}

async function generateWithGemini(
  prompt: string,
  timeoutMs: number,
): Promise<{ imageDataUrl: string; model: string }> {
  const apiKey = String(process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) throw new Error('GEMINI_API_KEY not configured');
  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
  const models = getImageGenerationModels().gemini;
  let lastError = 'Gemini image generation unavailable';
  for (const model of models) {
    try {
      const resp: any = await withTimeout(
        ai.models.generateContent({
          model,
          contents: prompt,
          config: {
            responseModalities: [Modality.IMAGE, Modality.TEXT],
          },
        } as any),
        timeoutMs,
        `Gemini image (${model})`,
      );
      const parts = resp?.candidates?.[0]?.content?.parts || [];
      for (const part of parts) {
        const inline = part?.inlineData;
        if (inline?.data) {
          const mime = String(inline.mimeType || 'image/png');
          return { imageDataUrl: `data:${mime};base64,${inline.data}`, model };
        }
      }
      lastError = 'Gemini returned no image';
    } catch (err: any) {
      lastError = String(err?.message || 'Gemini image request failed');
    }
  }
  throw new Error(lastError);
}

/**
 * Generates one exam-appropriate figure. Always resolves with an image; when
 * every hosted provider fails it returns a deterministic SVG diagram instead.
 */
export async function generateAssessmentImage(
  input: GenerateAssessmentImageInput,
): Promise<GenerateAssessmentImageResult> {
  const seed = Math.max(0, Math.round(Number(input.seed) || 0));
  const topic = String(input.prompt || input.subject || 'Concept').trim();
  const svgFallback = (): GenerateAssessmentImageResult => ({
    imageDataUrl: generateSvgDiagramSvg(topic || 'Concept', seed),
    provider: 'svg',
    model: 'papertrail-svg-diagram',
    fallbackUsed: true,
    notice: 'Used the built-in deterministic diagram renderer.',
  });

  if (!topic) return svgFallback();

  const prompt = buildFigurePrompt(input);
  const timeoutMs = Math.max(6_000, Math.min(45_000, Number(input.timeoutMs) || 20_000));
  const preference = input.preferredProvider || 'auto';
  const hasOpenRouter = isKeyConfigured('OPENROUTER_API_KEY');
  const hasGemini = isKeyConfigured('GEMINI_API_KEY');

  const order: Array<'openrouter' | 'gemini'> = [];
  if (preference === 'openrouter' && hasOpenRouter) order.push('openrouter');
  if (preference === 'gemini' && hasGemini) order.push('gemini');
  if (preference === 'auto') {
    if (hasOpenRouter) order.push('openrouter');
    if (hasGemini) order.push('gemini');
  }
  if (!order.length) {
    if (hasOpenRouter) order.push('openrouter');
    if (hasGemini) order.push('gemini');
  }

  const failures: string[] = [];
  for (const provider of order) {
    try {
      if (provider === 'openrouter') {
        const out = await generateWithOpenRouter(prompt, timeoutMs);
        return { imageDataUrl: out.imageDataUrl, provider, model: out.model, fallbackUsed: false };
      }
      const out = await generateWithGemini(prompt, timeoutMs);
      return { imageDataUrl: out.imageDataUrl, provider, model: out.model, fallbackUsed: false };
    } catch (err: any) {
      failures.push(String(err?.message || `${provider} image generation failed`).slice(0, 160));
    }
  }

  const fallback = svgFallback();
  return {
    ...fallback,
    notice: failures.length
      ? `Hosted image generation unavailable (${failures[0]}); used the built-in diagram renderer.`
      : fallback.notice,
  };
}
