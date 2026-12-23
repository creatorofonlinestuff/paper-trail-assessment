/**
 * Modular Multi-Provider AI Gateway (Dynamic Performance & Availability Routing)
 *
 * Unifies:
 *  - Google Gemini (GEMINI_API_KEY) — modern flagship gemini-4-hydrogen
 *  - Anthropic Claude (ANTHROPIC_API_KEY) — claude-sonnet-4-5 / claude-3-7-sonnet-latest
 *  - OpenAI (OPENAI_API_KEY) — gpt-4.1 / gpt-4o
 *  - Mistral AI (MISTRAL_API_KEY) — mistral-large-latest / mistral-small-latest
 *  - OpenRouter (OPENROUTER_API_KEY) — openrouter/auto with modern multi-model fallback
 *  - Deterministic Local Engine — always online, zero quota
 *
 * Features:
 *  - Central configurable Model Registry (zero deprecated 2.5-flash identifiers!)
 *  - Per-provider rolling health & quality score (success rate, latency, schema validity)
 *  - Automatic circuit-breaker cooldown (60s) on repeated 404/429/5xx failures
 *  - Automatic per-provider secondary model retry if a model slug returns 404/deprecated
 *  - Human-readable error mapping (never leaks raw JSON HTTP dumps to users)
 *  - Privacy-safe observability (SHA-256 input hashes only; zero secrets or PII logged)
 */

import crypto from 'node:crypto';
import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import {
  DEFAULT_TASK_POLICIES,
  MODEL_CATALOG,
  RETIRED_MODEL_PATTERN,
  findCatalogModel,
  healthStateFromMetrics,
  resolveModelForTask,
  type LiveCatalogModel,
  type ManagedTaskId,
  type TaskRoutingPolicy,
} from '../lib/modelCatalog.ts';
import {
  extractHttpStatusCode,
  isModelDeprecatedOrMissing,
  isTransientRetryableError,
  runModelRetryLoop,
} from '../lib/aiRetryPolicy.ts';

export type AiProviderId =
  | 'gemini'
  | 'openai'
  | 'anthropic'
  | 'mistral'
  | 'openrouter'
  | 'groq'
  | 'deepseek'
  | 'local';

export type AiTaskKind =
  | 'exam_generation'
  | 'autonomous_blueprint'
  | 'diagram_analysis'
  | 'palette_refinement'
  | 'document_classification'
  | 'grading_evaluation'
  | 'general_reasoning';

export type GatewayRoutingStrategy = 'auto_performance' | 'availability_first' | 'pinned';

export interface ProviderModelConfig {
  label: string;
  envVar: string;
  models: string[];
  vision: boolean;
  role: string;
  baseQualityWeight: number; // 0..1 prior when cold
}

export interface ProviderDescriptor {
  id: AiProviderId;
  label: string;
  envVar: string;
  model: string;
  fallbackModels: string[];
  supportsVision: boolean;
  supportsJson: boolean;
  configured: boolean;
  available: boolean;
  cooldownRemainingSec: number;
  healthScore: number; // 0..100 composite score
  role: string;
  avgLatencyMs: number | null;
  lastLatencyMs: number | null;
  lastError: string | null;
  totalCalls: number;
  totalFailures: number;
  schemaValidRate: number; // 0..1
}

export interface GatewayTelemetryEntry {
  id: string;
  correlationId: string;
  timestampIso: string;
  task: AiTaskKind;
  inputHash: string;
  providerUsed: AiProviderId;
  model: string;
  attemptedProviders: AiProviderId[];
  fallbackTriggered: boolean;
  latencyMs: number;
  ok: boolean;
  errorCategory?: string;
}

export interface GatewayMediaPart {
  mimeType: string;
  base64: string;
}

export interface GatewayJsonRequest {
  task: AiTaskKind;
  systemPrompt?: string;
  prompt: string;
  preferredProvider?: AiProviderId | 'auto';
  preferredModel?: string;
  routingStrategy?: GatewayRoutingStrategy;
  imageDataUrl?: string;
  /** Additional multimodal parts (images or PDFs) validated and capped by the gateway. */
  mediaParts?: GatewayMediaPart[];
  temperature?: number;
  maxTokens?: number;
  /** Optional deterministic Gemini responseSchema */
  geminiSchema?: Record<string, any>;
}

export interface GatewayJsonResponse<T = any> {
  data: T;
  provider: AiProviderId;
  model: string;
  attemptedProviders: AiProviderId[];
  fallbackTriggered: boolean;
  latencyMs: number;
  inputHash: string;
  correlationId: string;
  fallbackNotice?: string;
}

const DEFAULT_TASK_CHAINS: Record<AiTaskKind, AiProviderId[]> = {
  autonomous_blueprint: ['gemini', 'anthropic', 'openai', 'openrouter', 'mistral', 'deepseek', 'groq'],
  exam_generation: ['gemini', 'anthropic', 'openai', 'openrouter', 'mistral', 'deepseek', 'groq'],
  grading_evaluation: ['gemini', 'anthropic', 'openai', 'openrouter', 'mistral', 'deepseek', 'groq'],
  diagram_analysis: ['gemini', 'openai', 'anthropic', 'openrouter'],
  palette_refinement: ['gemini', 'openai', 'mistral', 'openrouter', 'anthropic', 'deepseek', 'groq'],
  document_classification: ['gemini', 'mistral', 'openai', 'openrouter', 'groq', 'deepseek'],
  general_reasoning: ['gemini', 'openai', 'anthropic', 'mistral', 'openrouter', 'groq', 'deepseek'],
};

function envModelList(envKey: string, defaults: string[]): string[] {
  const raw = String(process.env[envKey] || '').trim();
  if (!raw) return defaults;
  // Never allow retired gemini-2.5-flash even if a stale env var is present
  const cleaned = raw
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s && !/gemini-2\.5-flash|gemini-2\.0-flash|gemini-1\.5/i.test(s));
  return cleaned.length > 0 ? Array.from(new Set([...cleaned, ...defaults])) : defaults;
}

export function getModelRegistry(): Record<Exclude<AiProviderId, 'local'>, ProviderModelConfig> {
  return {
    gemini: {
      label: 'Google Gemini',
      envVar: 'GEMINI_API_KEY',
      models: envModelList('GEMINI_MODEL', ['gemini-3.5-flash-lite', 'gemini-4-hydrogen']),
      vision: true,
      role: 'Fast multimodal, diagram & structured synthesis',
      baseQualityWeight: 0.96,
    },
    anthropic: {
      label: 'Anthropic Claude',
      envVar: 'ANTHROPIC_API_KEY',
      models: envModelList('ANTHROPIC_MODEL', ['claude-sonnet-4-5', 'claude-3-7-sonnet-latest']),
      vision: true,
      role: 'Long-context rubric, syllabus & extended-response authoring',
      baseQualityWeight: 0.95,
    },
    openai: {
      label: 'OpenAI',
      envVar: 'OPENAI_API_KEY',
      models: envModelList('OPENAI_MODEL', ['gpt-4.1', 'gpt-4o', 'gpt-4o-mini']),
      vision: true,
      role: 'Strict structured JSON reasoning & vision',
      baseQualityWeight: 0.94,
    },
    mistral: {
      label: 'Mistral AI',
      envVar: 'MISTRAL_API_KEY',
      models: envModelList('MISTRAL_MODEL', ['mistral-large-latest', 'mistral-small-latest']),
      vision: false,
      role: 'Fast regional European routing option',
      baseQualityWeight: 0.86,
    },
    openrouter: {
      label: 'OpenRouter',
      envVar: 'OPENROUTER_API_KEY',
      models: envModelList('OPENROUTER_MODEL', [
        'openrouter/auto',
        'anthropic/claude-sonnet-4.5',
        'openai/gpt-4.1-mini',
      ]),
      vision: true,
      role: 'Dynamic multi-model router (auto-skips retired slugs)',
      baseQualityWeight: 0.88,
    },
    groq: {
      label: 'Groq',
      envVar: 'GROQ_API_KEY',
      models: envModelList('GROQ_MODEL', ['llama-3.3-70b-versatile']),
      vision: false,
      role: 'Ultra-low-latency text fallback',
      baseQualityWeight: 0.82,
    },
    deepseek: {
      label: 'DeepSeek',
      envVar: 'DEEPSEEK_API_KEY',
      models: envModelList('DEEPSEEK_MODEL', ['deepseek-chat']),
      vision: false,
      role: 'Cost-efficient reasoning fallback',
      baseQualityWeight: 0.84,
    },
  };
}

export function hostedProviderIds(): Array<Exclude<AiProviderId, 'local'>> {
  return Object.keys(getModelRegistry()) as Array<Exclude<AiProviderId, 'local'>>;
}

interface InternalMetric {
  lastLatencyMs: number | null;
  totalLatencyMs: number;
  lastError: string | null;
  totalCalls: number;
  totalFailures: number;
  schemaValidCount: number;
  consecutiveFailures: number;
  cooldownUntilMs: number;
}

const providerMetrics = new Map<AiProviderId, InternalMetric>();
const modelCooldowns = new Map<string, number>();
const telemetryLog: GatewayTelemetryEntry[] = [];

function modelCooldownKey(provider: string, model: string): string {
  return `${provider}:${model}`;
}

function isModelCooling(provider: string, model: string): boolean {
  const until = modelCooldowns.get(modelCooldownKey(provider, model)) ?? 0;
  return until > Date.now();
}

function markModelCooldown(provider: string, model: string, durationMs = 45_000) {
  modelCooldowns.set(modelCooldownKey(provider, model), Date.now() + durationMs);
}

function clearModelCooldown(provider: string, model: string) {
  modelCooldowns.delete(modelCooldownKey(provider, model));
}

function orderModelsWithCooldowns(provider: string, models: string[]): string[] {
  const deduped = Array.from(new Set(models.filter(Boolean)));
  const active = deduped.filter((m) => !isModelCooling(provider, m));
  const cooling = deduped.filter((m) => isModelCooling(provider, m));
  return [...active, ...cooling];
}

let activeRoutingPolicy: {
  strategy: GatewayRoutingStrategy;
  pinnedProvider: AiProviderId | 'auto';
} = {
  strategy: 'auto_performance',
  pinnedProvider: 'auto',
};

export function updateGatewayRoutingPolicy(patch: {
  strategy?: GatewayRoutingStrategy;
  pinnedProvider?: AiProviderId | 'auto';
}) {
  if (patch.strategy && ['auto_performance', 'availability_first', 'pinned'].includes(patch.strategy)) {
    activeRoutingPolicy.strategy = patch.strategy;
  }
  if (patch.pinnedProvider) {
    activeRoutingPolicy.pinnedProvider = patch.pinnedProvider;
  }
  return { ...activeRoutingPolicy };
}

const taskPoliciesStore: Record<ManagedTaskId, TaskRoutingPolicy> = {
  paper_creation: { ...DEFAULT_TASK_POLICIES.paper_creation },
  grading: { ...DEFAULT_TASK_POLICIES.grading },
  feedback: { ...DEFAULT_TASK_POLICIES.feedback },
  chat: { ...DEFAULT_TASK_POLICIES.chat },
  diagram_analysis: { ...DEFAULT_TASK_POLICIES.diagram_analysis },
};

export function getTaskPolicies(): Record<ManagedTaskId, TaskRoutingPolicy> {
  return {
    paper_creation: { ...taskPoliciesStore.paper_creation },
    grading: { ...taskPoliciesStore.grading },
    feedback: { ...taskPoliciesStore.feedback },
    chat: { ...taskPoliciesStore.chat },
    diagram_analysis: { ...taskPoliciesStore.diagram_analysis },
  };
}

export function updateTaskPolicy(
  taskId: ManagedTaskId,
  patch: Partial<TaskRoutingPolicy>,
): TaskRoutingPolicy {
  const current = taskPoliciesStore[taskId];
  if (!current) {
    throw new Error(`Unknown task policy: ${taskId}`);
  }
  const next: TaskRoutingPolicy = { ...current };
  if (patch.mode && ['automatic', 'approach', 'specific'].includes(patch.mode)) {
    next.mode = patch.mode;
  }
  if (
    patch.approach &&
    ['fastest', 'balanced', 'highest_quality', 'deep_reasoning'].includes(patch.approach)
  ) {
    next.approach = patch.approach;
  }
  if (typeof patch.provider === 'string') {
    const allowed = new Set<string>(['auto', 'local', ...hostedProviderIds()]);
    if (allowed.has(patch.provider)) {
      next.provider = patch.provider as AiProviderId | 'auto';
    }
  }
  if (typeof patch.modelId === 'string') {
    const clean = patch.modelId.trim();
    if (clean === 'auto') {
      next.modelId = 'auto';
    } else if (!RETIRED_MODEL_PATTERN.test(clean)) {
      const entry = findCatalogModel(clean);
      if (entry) {
        next.modelId = entry.id;
        next.provider = entry.provider;
      }
    }
  }
  if (
    patch.fallbackRule &&
    ['auto_fallback', 'ask_before_fallback', 'wait_preferred'].includes(patch.fallbackRule)
  ) {
    next.fallbackRule = patch.fallbackRule;
  }
  if (typeof patch.requireHumanReview === 'boolean') {
    next.requireHumanReview = patch.requireHumanReview;
  }
  if (typeof patch.enabled === 'boolean') {
    next.enabled = patch.enabled;
  }
  taskPoliciesStore[taskId] = next;
  return { ...next };
}

function mapAiTaskToManagedTask(task: AiTaskKind): ManagedTaskId {
  switch (task) {
    case 'autonomous_blueprint':
    case 'exam_generation':
      return 'paper_creation';
    case 'grading_evaluation':
      return 'grading';
    case 'diagram_analysis':
      return 'diagram_analysis';
    default:
      return 'chat';
  }
}

export function getLiveModelCatalog(): {
  models: LiveCatalogModel[];
  providers: Array<{
    id: AiProviderId;
    label: string;
    configured: boolean;
    available: boolean;
    healthState: string;
    healthLabel: string;
    defaultModel: string;
  }>;
  routingPolicy: { strategy: GatewayRoutingStrategy; pinnedProvider: AiProviderId | 'auto' };
  taskPolicies: Record<ManagedTaskId, TaskRoutingPolicy>;
} {
  const status = getGatewayStatus();
  const providerMap = new Map(status.providers.map((p) => [p.id, p]));
  const models: LiveCatalogModel[] = MODEL_CATALOG.map((entry) => {
    const p = providerMap.get(entry.provider);
    const configured = Boolean(p?.configured);
    const inCooldown = Boolean(p && p.cooldownRemainingSec > 0);
    const health = healthStateFromMetrics({
      configured,
      inCooldown,
      healthScore: p?.healthScore ?? 90,
      avgLatencyMs: p?.avgLatencyMs ?? null,
    });
    return {
      ...entry,
      configured,
      available: Boolean(p?.available),
      healthState: health.state,
      healthLabel: health.label,
    };
  });

  const providers = status.providers
    .filter((p) => p.id !== 'local')
    .map((p) => {
      const health = healthStateFromMetrics({
        configured: p.configured,
        inCooldown: p.cooldownRemainingSec > 0,
        healthScore: p.healthScore,
        avgLatencyMs: p.avgLatencyMs,
      });
      return {
        id: p.id,
        label: p.label,
        configured: p.configured,
        available: p.available,
        healthState: health.state,
        healthLabel: health.label,
        defaultModel: p.model,
      };
    });

  return {
    models,
    providers,
    routingPolicy: status.routingPolicy,
    taskPolicies: getTaskPolicies(),
  };
}

export function computeProviderHealthScore(input: {
  totalCalls: number;
  totalFailures: number;
  schemaValidCount: number;
  avgLatencyMs: number | null;
  consecutiveFailures: number;
  inCooldown: boolean;
  baseQualityWeight: number;
}): number {
  if (input.inCooldown) return 15;
  if (input.totalCalls === 0) {
    return Math.round(input.baseQualityWeight * 100);
  }
  const successRate = (input.totalCalls - input.totalFailures) / input.totalCalls;
  const schemaRate = input.schemaValidCount / Math.max(1, input.totalCalls - input.totalFailures);
  const latencyScore =
    input.avgLatencyMs == null
      ? 0.85
      : Math.max(0.2, Math.min(1, 1 - (input.avgLatencyMs - 1500) / 35000));
  const penalty = Math.min(0.45, input.consecutiveFailures * 0.15);
  const composite =
    0.45 * successRate +
    0.25 * schemaRate +
    0.15 * input.baseQualityWeight +
    0.15 * latencyScore -
    penalty;
  return Math.max(5, Math.min(100, Math.round(composite * 100)));
}

/**
 * Translates noisy upstream provider HTTP / JSON dumps into calm, actionable messages.
 */
export function formatFriendlyProviderError(providerLabel: string, rawErr: string): string {
  const s = String(rawErr || '').trim();
  if (/404|no longer available|not found|deprecated|no provider serves/i.test(s)) {
    return `${providerLabel} retired that model endpoint; Papertrail automatically advances to the next modern model or fallback provider.`;
  }
  if (/429|rate[_ -]?limit|resource_exhausted|quota/i.test(s)) {
    return `${providerLabel} is temporarily rate-limited. Retrying or routing through the next available provider.`;
  }
  if (/401|403|invalid[_ -]?api[_ -]?key|permission_denied|unauthorized/i.test(s)) {
    return `${providerLabel} key needs verification in server secrets.`;
  }
  if (/timeout|aborted|504|502|503|500|overloaded/i.test(s)) {
    return `${providerLabel} experienced a temporary slowdown or outage.`;
  }
  if (/non-json|unexpected token|json/i.test(s)) {
    return `${providerLabel} returned an unstructured draft that failed schema validation.`;
  }
  return `${providerLabel} could not complete this request right now.`;
}

function recordMetric(
  id: AiProviderId,
  ok: boolean,
  latencyMs: number,
  schemaValid: boolean,
  errMsg?: string,
) {
  const cur: InternalMetric = providerMetrics.get(id) || {
    lastLatencyMs: null,
    totalLatencyMs: 0,
    lastError: null,
    totalCalls: 0,
    totalFailures: 0,
    schemaValidCount: 0,
    consecutiveFailures: 0,
    cooldownUntilMs: 0,
  };
  cur.totalCalls += 1;
  cur.lastLatencyMs = latencyMs;
  if (ok) {
    cur.totalLatencyMs += latencyMs;
    cur.lastError = null;
    cur.consecutiveFailures = 0;
    cur.cooldownUntilMs = 0;
    if (schemaValid) cur.schemaValidCount += 1;
  } else {
    cur.totalFailures += 1;
    cur.consecutiveFailures += 1;
    cur.lastError = (errMsg || 'Provider request failed').slice(0, 160);
    // Enter 60s circuit-breaker cooldown after 2 consecutive failures
    if (cur.consecutiveFailures >= 2) {
      cur.cooldownUntilMs = Date.now() + 60_000;
    }
  }
  providerMetrics.set(id, cur);
}

function pushTelemetry(entry: GatewayTelemetryEntry) {
  telemetryLog.unshift(entry);
  if (telemetryLog.length > 60) telemetryLog.length = 60;
}

/**
 * Read a provider key, tolerating the common aliases people create in dashboards
 * (OPENAI_API_KEY, OPENAI, OpenAI). Placeholder values are skipped.
 */
export function readProviderKey(envVar: string): string {
  const base = String(envVar || '').replace(/_API_KEY$/i, '');
  const names = Array.from(
    new Set([envVar, base, base ? base.charAt(0) + base.slice(1).toLowerCase() : ''].filter(Boolean)),
  );
  for (const name of names) {
    const value = String(process.env[name] || '').trim();
    if (!value) continue;
    if (/^MY_.*_KEY$/i.test(value) || value === 'placeholder' || value === 'changeme' || value === '[SENSITIVE]') {
      continue;
    }
    if (value.length >= 8) return value;
  }
  return '';
}

function isKeyConfigured(envVar: string): boolean {
  return Boolean(readProviderKey(envVar));
}

export interface AiProviderReadiness {
  gemini: boolean;
  openai: boolean;
  anthropic: boolean;
  mistral: boolean;
  openrouter: boolean;
  groq: boolean;
  deepseek: boolean;
  anyTextProvider: boolean;
}

/**
 * Booleans only: which providers have a usable key on this instance. Never
 * returns a key, a prefix or a length, so it is safe for /api/health.
 */
export function aiProviderReadiness(): AiProviderReadiness {
  const readiness = {
    gemini: isKeyConfigured('GEMINI_API_KEY'),
    openai: isKeyConfigured('OPENAI_API_KEY'),
    anthropic: isKeyConfigured('ANTHROPIC_API_KEY'),
    mistral: isKeyConfigured('MISTRAL_API_KEY'),
    openrouter: isKeyConfigured('OPENROUTER_API_KEY'),
    groq: isKeyConfigured('GROQ_API_KEY'),
    deepseek: isKeyConfigured('DEEPSEEK_API_KEY'),
  };
  return {
    ...readiness,
    anyTextProvider:
      readiness.gemini ||
      readiness.openai ||
      readiness.anthropic ||
      readiness.mistral ||
      readiness.openrouter ||
      readiness.groq ||
      readiness.deepseek,
  };
}

function hashInput(text: string): string {
  return crypto.createHash('sha256').update(text).digest('hex').slice(0, 16);
}

export function extractJsonFromText(raw: string): any {
  const trimmed = String(raw || '').trim();
  if (!trimmed) throw new Error('Empty model response');
  try {
    return JSON.parse(trimmed);
  } catch {
    const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fenced?.[1]) {
      return JSON.parse(fenced[1].trim());
    }
    const firstBrace = trimmed.indexOf('{');
    const lastBrace = trimmed.lastIndexOf('}');
    if (firstBrace >= 0 && lastBrace > firstBrace) {
      return JSON.parse(trimmed.slice(firstBrace, lastBrace + 1));
    }
    throw new Error('Provider returned non-JSON output');
  }
}

function parseSafeDataUrl(dataUrl?: string): { mimeType: string; base64: string } | null {
  if (!dataUrl) return null;
  const trimmed = String(dataUrl).trim();
  const match = trimmed.match(/^data:(image\/(?:png|jpeg|jpg|webp|gif));base64,([A-Za-z0-9+/=\s]+)$/i);
  if (!match) {
    throw new Error('Only base64 PNG, JPEG, WEBP, or GIF image data URLs are accepted.');
  }
  const mimeType = match[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : match[1].toLowerCase();
  const base64 = match[2].replace(/\s+/g, '');
  if (base64.length > 11_000_000) {
    throw new Error('Image exceeds the 8 MB analysis limit.');
  }
  return { mimeType, base64 };
}

function parseMediaParts(req: GatewayJsonRequest): GatewayMediaPart[] {
  const out: GatewayMediaPart[] = [];
  const legacy = parseSafeDataUrl(req.imageDataUrl);
  if (legacy) out.push(legacy);
  for (const part of Array.isArray(req.mediaParts) ? req.mediaParts : []) {
    const mimeType = String(part?.mimeType || '').toLowerCase();
    const base64 = String(part?.base64 || '').replace(/\s+/g, '');
    if (!base64) continue;
    if (!/^(image\/(png|jpeg|jpg|webp|gif)|application\/pdf)$/.test(mimeType)) continue;
    if (base64.length > 11_000_000) continue;
    out.push({ mimeType: mimeType === 'image/jpg' ? 'image/jpeg' : mimeType, base64 });
  }
  const seen = new Set<string>();
  return out
    .filter((part) => {
      const key = `${part.mimeType}:${part.base64.length}:${part.base64.slice(0, 64)}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, 6);
}

export function getGatewayStatus(): {
  providers: ProviderDescriptor[];
  configuredCount: number;
  activePrimary: AiProviderId;
  routingPolicy: { strategy: GatewayRoutingStrategy; pinnedProvider: AiProviderId | 'auto' };
  taskChains: Record<AiTaskKind, AiProviderId[]>;
  recentTelemetry: GatewayTelemetryEntry[];
} {
  const registry = getModelRegistry();
  const now = Date.now();
  const hostedIds = hostedProviderIds();

  const providers: ProviderDescriptor[] = hostedIds.map((id) => {
    const meta = registry[id];
    const m = providerMetrics.get(id);
    const okCount = m ? Math.max(0, m.totalCalls - m.totalFailures) : 0;
    const avgLatencyMs = okCount > 0 && m ? Math.round(m.totalLatencyMs / okCount) : null;
    const inCooldown = Boolean(m && m.cooldownUntilMs > now);
    const cooldownRemainingSec = inCooldown && m ? Math.ceil((m.cooldownUntilMs - now) / 1000) : 0;
    const configured = isKeyConfigured(meta.envVar);
    const healthScore = computeProviderHealthScore({
      totalCalls: m?.totalCalls ?? 0,
      totalFailures: m?.totalFailures ?? 0,
      schemaValidCount: m?.schemaValidCount ?? 0,
      avgLatencyMs,
      consecutiveFailures: m?.consecutiveFailures ?? 0,
      inCooldown,
      baseQualityWeight: meta.baseQualityWeight,
    });
    return {
      id,
      label: meta.label,
      envVar: meta.envVar,
      model: meta.models[0],
      fallbackModels: meta.models.slice(1),
      supportsVision: meta.vision,
      supportsJson: true,
      configured,
      available: configured && !inCooldown,
      cooldownRemainingSec,
      healthScore,
      role: meta.role,
      avgLatencyMs,
      lastLatencyMs: m?.lastLatencyMs ?? null,
      lastError: m?.lastError ?? null,
      totalCalls: m?.totalCalls ?? 0,
      totalFailures: m?.totalFailures ?? 0,
      schemaValidRate: okCount > 0 && m ? Number((m.schemaValidCount / okCount).toFixed(2)) : 1,
    };
  });

  const localM = providerMetrics.get('local');
  providers.push({
    id: 'local',
    label: 'Local Deterministic Engine',
    envVar: 'BUILT_IN',
    model: 'papertrail-constraints-v3',
    fallbackModels: [],
    supportsVision: false,
    supportsJson: true,
    configured: true,
    available: true,
    cooldownRemainingSec: 0,
    healthScore: 100,
    role: 'Zero-quota offline blueprint, grading validator & palette engine',
    avgLatencyMs: 1,
    lastLatencyMs: localM?.lastLatencyMs ?? 1,
    lastError: null,
    totalCalls: localM?.totalCalls ?? 0,
    totalFailures: 0,
    schemaValidRate: 1,
  });

  const rankedHosted = providers
    .filter((p) => p.id !== 'local' && p.configured)
    .sort((a, b) => b.healthScore - a.healthScore);

  return {
    providers,
    configuredCount: rankedHosted.length,
    activePrimary: rankedHosted[0]?.id || 'local',
    routingPolicy: { ...activeRoutingPolicy },
    taskChains: DEFAULT_TASK_CHAINS,
    recentTelemetry: telemetryLog.slice(0, 15),
  };
}

export function isGemini4Model(model: string): boolean {
  return /^gemini-4-/i.test(String(model || '').trim());
}

export function buildGeminiCallConfig(model: string, req: Pick<GatewayJsonRequest, 'task' | 'temperature' | 'geminiSchema'>): Record<string, any> {
  const config: Record<string, any> = {
    responseMimeType: 'application/json',
  };
  if (isGemini4Model(model)) {
    // Gemini 4 defaults to HIGH thinking if omitted (causing 40-70s latency on tiny JSON calls)
    // and forbids passing temperature / topP / topK.
    const needsMediumThinking =
      req.task === 'autonomous_blueprint' ||
      req.task === 'exam_generation' ||
      req.task === 'grading_evaluation';
    config.thinkingConfig = {
      thinkingLevel: needsMediumThinking ? ThinkingLevel.MEDIUM : ThinkingLevel.LOW,
    };
  } else if (typeof req.temperature === 'number') {
    config.temperature = req.temperature;
  }
  if (req.geminiSchema) config.responseSchema = req.geminiSchema;
  return config;
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  return Promise.race([
    promise,
    new Promise<T>((_, reject) => {
      timer = setTimeout(() => {
        reject(new Error(`TimeoutError: ${label} timed out after ${timeoutMs}ms`));
      }, timeoutMs);
    }),
  ]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

async function callGemini(
  model: string,
  req: GatewayJsonRequest,
  media: GatewayMediaPart[],
): Promise<string> {
  const apiKey = readProviderKey('GEMINI_API_KEY');
  if (!apiKey) throw new Error('GEMINI_API_KEY not configured');
  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
  const parts: any[] = [];
  for (const part of media) {
    parts.push({ inlineData: { mimeType: part.mimeType, data: part.base64 } });
  }
  parts.push({ text: req.systemPrompt ? `${req.systemPrompt}\n\n${req.prompt}` : req.prompt });

  const config = buildGeminiCallConfig(model, req);
  const timeoutMs =
    req.task === 'autonomous_blueprint' ||
    req.task === 'exam_generation' ||
    req.task === 'grading_evaluation'
      ? isGemini4Model(model)
        ? 42_000
        : 55_000
      : isGemini4Model(model)
        ? 28_000
        : 35_000;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error(`TimeoutError: Gemini (${model}) timed out after ${timeoutMs}ms`)), timeoutMs);
  try {
    const resp = await withTimeout(
      ai.models.generateContent({
        model,
        contents: [{ role: 'user', parts }],
        config: {
          ...config,
          abortSignal: controller.signal,
        },
      }),
      timeoutMs + 500,
      `Gemini (${model})`,
    );
    return String(resp.text || '');
  } finally {
    clearTimeout(timer);
  }
}

async function callOpenAiCompatible(
  url: string,
  apiKey: string,
  model: string,
  req: GatewayJsonRequest,
  media: GatewayMediaPart[],
  extraHeaders?: Record<string, string>,
): Promise<string> {
  const imageParts = media.filter((part) => part.mimeType.startsWith('image/'));
  const userContent: any = imageParts.length
    ? [
        { type: 'text', text: req.prompt },
        ...imageParts.map((part) => ({
          type: 'image_url',
          image_url: { url: `data:${part.mimeType};base64,${part.base64}` },
        })),
      ]
    : req.prompt;

  const messages: any[] = [
    {
      role: 'system',
      content: req.systemPrompt
        ? `${req.systemPrompt}\nRespond with a single valid JSON object only.`
        : 'Respond with a single valid JSON object only.',
    },
    { role: 'user', content: userContent },
  ];

  const payload: Record<string, any> = {
    model,
    messages,
    temperature: req.temperature ?? 0.3,
    max_tokens: req.maxTokens ?? 4096,
  };
  // openrouter/auto can route to models that disallow strict response_format, so only attach for explicit models
  if (model !== 'openrouter/auto') {
    payload.response_format = { type: 'json_object' };
  }

  const resp = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
      ...(extraHeaders || {}),
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(55_000),
  });

  if (!resp.ok) {
    const body = await resp.text().catch(() => '');
    throw new Error(`HTTP ${resp.status}: ${body.slice(0, 180)}`);
  }
  const json: any = await resp.json();
  return String(json?.choices?.[0]?.message?.content || '');
}

async function callAnthropic(
  model: string,
  req: GatewayJsonRequest,
  media: GatewayMediaPart[],
): Promise<string> {
  const apiKey = readProviderKey('ANTHROPIC_API_KEY');
  if (!apiKey) throw new Error('ANTHROPIC_API_KEY not configured');
  const content: any[] = [];
  for (const part of media) {
    if (part.mimeType === 'application/pdf') {
      content.push({
        type: 'document',
        source: { type: 'base64', media_type: 'application/pdf', data: part.base64 },
      });
    } else {
      content.push({
        type: 'image',
        source: { type: 'base64', media_type: part.mimeType, data: part.base64 },
      });
    }
  }
  content.push({ type: 'text', text: `${req.prompt}\n\nReturn ONLY a single valid JSON object.` });

  const resp = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model,
      max_tokens: req.maxTokens ?? 4096,
      system:
        req.systemPrompt ||
        'You are a rigorous academic assessment assistant. Respond with strict JSON only.',
      messages: [{ role: 'user', content }],
    }),
    signal: AbortSignal.timeout(55_000),
  });
  if (!resp.ok) {
    const body = await resp.text().catch(() => '');
    throw new Error(`HTTP ${resp.status}: ${body.slice(0, 180)}`);
  }
  const json: any = await resp.json();
  const block = Array.isArray(json?.content)
    ? json.content.find((b: any) => b?.type === 'text')
    : null;
  return String(block?.text || '');
}

export function resolveProviderChain(
  task: AiTaskKind,
  preferred: AiProviderId | 'auto' | undefined,
  requiresVision: boolean,
  strategy: GatewayRoutingStrategy = activeRoutingPolicy.strategy,
): Array<Exclude<AiProviderId, 'local'>> {
  const registry = getModelRegistry();
  const now = Date.now();
  const base = [...(DEFAULT_TASK_CHAINS[task] || DEFAULT_TASK_CHAINS.general_reasoning)].filter(
    (id): id is Exclude<AiProviderId, 'local'> => id !== 'local',
  );

  const eligible = base.filter((id) => {
    const meta = registry[id];
    if (!isKeyConfigured(meta.envVar)) return false;
    if (requiresVision && !meta.vision) return false;
    return true;
  });

  // Sort dynamically by healthScore & availability (unless explicitly pinned)
  const scoreOf = (id: Exclude<AiProviderId, 'local'>) => {
    const m = providerMetrics.get(id);
    const okCount = m ? Math.max(0, m.totalCalls - m.totalFailures) : 0;
    const avgLatencyMs = okCount > 0 && m ? m.totalLatencyMs / okCount : null;
    const inCooldown = Boolean(m && m.cooldownUntilMs > now);
    return computeProviderHealthScore({
      totalCalls: m?.totalCalls ?? 0,
      totalFailures: m?.totalFailures ?? 0,
      schemaValidCount: m?.schemaValidCount ?? 0,
      avgLatencyMs,
      consecutiveFailures: m?.consecutiveFailures ?? 0,
      inCooldown,
      baseQualityWeight: registry[id].baseQualityWeight,
    });
  };

  let ordered = [...eligible];
  if (strategy === 'auto_performance') {
    ordered.sort((a, b) => scoreOf(b) - scoreOf(a));
  } else if (strategy === 'availability_first') {
    ordered.sort((a, b) => {
      const aCool = (providerMetrics.get(a)?.cooldownUntilMs ?? 0) > now ? 1 : 0;
      const bCool = (providerMetrics.get(b)?.cooldownUntilMs ?? 0) > now ? 1 : 0;
      return aCool - bCool;
    });
  }

  const pin =
    preferred && preferred !== 'auto' && preferred !== 'local'
      ? preferred
      : activeRoutingPolicy.pinnedProvider !== 'auto' && activeRoutingPolicy.pinnedProvider !== 'local'
        ? activeRoutingPolicy.pinnedProvider
        : null;

  if (pin && ordered.includes(pin)) {
    ordered = [pin, ...ordered.filter((id) => id !== pin)];
  }

  // Multi-AI coexistence: every configured provider is a last-resort candidate,
  // even when the task's curated chain does not mention it. Ordering of the
  // curated providers is preserved; leftovers simply extend the fallback tail.
  const leftovers = hostedProviderIds().filter(
    (id) =>
      !ordered.includes(id) &&
      isKeyConfigured(registry[id].envVar) &&
      (!requiresVision || registry[id].vision),
  );
  return [...ordered, ...leftovers];
}

/**
 * Executes a structured JSON request with dynamic provider switching,
 * per-provider secondary model fallback (auto-skipping retired 404 slugs),
 * and friendly user-facing error messages.
 */
export async function completeJsonWithFallback<T = any>(
  req: GatewayJsonRequest,
): Promise<GatewayJsonResponse<T>> {
  const registry = getModelRegistry();
  const media = parseMediaParts(req);
  const correlationId = `pt-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`;
  const inputHash = hashInput(
    `${req.task}|${req.prompt.slice(0, 500)}|${media.map((part) => part.base64.slice(0, 32)).join('|')}`,
  );
  const managedTask = mapAiTaskToManagedTask(req.task);
  const taskPolicy = taskPoliciesStore[managedTask];
  const explicitCatalog = findCatalogModel(req.preferredModel);
  const effectivePreferredProvider: AiProviderId | 'auto' | undefined =
    explicitCatalog?.provider ||
    (req.preferredProvider && req.preferredProvider !== 'auto'
      ? req.preferredProvider
      : taskPolicy?.mode === 'specific' && taskPolicy.provider !== 'auto'
        ? taskPolicy.provider
        : undefined);
  const effectivePreferredModel =
    explicitCatalog?.id ||
    (taskPolicy?.mode === 'specific' && taskPolicy.modelId !== 'auto'
      ? findCatalogModel(taskPolicy.modelId)?.id
      : undefined);

  const chain = resolveProviderChain(
    req.task,
    effectivePreferredProvider,
    media.length > 0,
    req.routingStrategy,
  );

  if (chain.length === 0) {
    throw new Error(
      'No compatible AI provider key is configured on the server. Add GEMINI_API_KEY, ANTHROPIC_API_KEY, OPENAI_API_KEY, MISTRAL_API_KEY, OPENROUTER_API_KEY, GROQ_API_KEY, or DEEPSEEK_API_KEY in server secrets, or use the zero-quota local engine.',
    );
  }

  const attempted: AiProviderId[] = [];
  const friendlyErrors: string[] = [];

  for (let i = 0; i < chain.length; i++) {
    const provider = chain[i];
    const meta = registry[provider];
    attempted.push(provider);

    const pinnedMatchesProvider =
      effectivePreferredModel &&
      findCatalogModel(effectivePreferredModel)?.provider === provider;
    const rawModels = pinnedMatchesProvider
      ? [effectivePreferredModel!, ...meta.models]
      : meta.models;
    const modelsToTry = orderModelsWithCooldowns(provider, rawModels);

    for (let mIdx = 0; mIdx < modelsToTry.length; mIdx++) {
      const model = modelsToTry[mIdx];
      const hasNextCandidate = mIdx < modelsToTry.length - 1 || i < chain.length - 1;
      const start = Date.now();
      try {
        const rawText = await runModelRetryLoop({
          provider,
          model,
          maxAttempts: hasNextCandidate ? 1 : 3,
          invoke: async () => {
            if (provider === 'gemini') {
              return await callGemini(model, req, media);
            }
            if (provider === 'openai') {
              return await callOpenAiCompatible(
                'https://api.openai.com/v1/chat/completions',
                readProviderKey('OPENAI_API_KEY'),
                model,
                req,
                media,
              );
            }
            if (provider === 'mistral') {
              return await callOpenAiCompatible(
                'https://api.mistral.ai/v1/chat/completions',
                readProviderKey('MISTRAL_API_KEY'),
                model,
                req,
                [],
              );
            }
            if (provider === 'openrouter') {
              return await callOpenAiCompatible(
                'https://openrouter.ai/api/v1/chat/completions',
                readProviderKey('OPENROUTER_API_KEY'),
                model,
                req,
                media,
                { 'X-Title': 'Papertrail Assessment Studio' },
              );
            }
            if (provider === 'groq') {
              return await callOpenAiCompatible(
                'https://api.groq.com/openai/v1/chat/completions',
                readProviderKey('GROQ_API_KEY'),
                model,
                req,
                [],
              );
            }
            if (provider === 'deepseek') {
              return await callOpenAiCompatible(
                'https://api.deepseek.com/v1/chat/completions',
                readProviderKey('DEEPSEEK_API_KEY'),
                model,
                req,
                [],
              );
            }
            return await callAnthropic(model, req, media);
          },
          onAttemptFailed: (log) => {
            if (log.transient && log.delayMs > 0) {
              pushTelemetry({
                id: `gw-retry-${Date.now()}-${i}-${mIdx}-${log.attempt}`,
                correlationId,
                timestampIso: new Date().toISOString(),
                task: req.task,
                inputHash,
                providerUsed: provider,
                model,
                attemptedProviders: [...attempted],
                fallbackTriggered: false,
                latencyMs: Date.now() - start,
                ok: false,
                errorCategory: `HTTP ${log.statusCode ?? 503} retry ${log.attempt}/3 (${log.delayMs}ms)`,
              });
            }
          },
        });

        const data = extractJsonFromText(rawText) as T;
        const latencyMs = Date.now() - start;
        clearModelCooldown(provider, model);
        recordMetric(provider, true, latencyMs, true);
        const fallbackTriggered = i > 0 || (Boolean(pinnedMatchesProvider) && mIdx > 0);
        pushTelemetry({
          id: `gw-${Date.now()}-${i}-${mIdx}`,
          correlationId,
          timestampIso: new Date().toISOString(),
          task: req.task,
          inputHash,
          providerUsed: provider,
          model,
          attemptedProviders: [...attempted],
          fallbackTriggered,
          latencyMs,
          ok: true,
        });

        return {
          data,
          provider,
          model,
          attemptedProviders: attempted,
          fallbackTriggered,
          latencyMs,
          inputHash,
          correlationId,
          fallbackNotice: fallbackTriggered
            ? `Switched automatically to ${meta.label} (${model}) for reliable completion.`
            : undefined,
        };
      } catch (err: any) {
        const latencyMs = Date.now() - start;
        const rawMsg = String(err?.message || 'Provider error');
        const statusCode = extractHttpStatusCode(err);
        const friendly = formatFriendlyProviderError(meta.label, rawMsg);

        // Auth / billing failure applies to the whole provider — skip remaining models on this provider
        if (statusCode === 401 || statusCode === 402 || statusCode === 403) {
          recordMetric(provider, false, latencyMs, false, `[HTTP ${statusCode}] ${friendly}`);
          friendlyErrors.push(friendly);
          break;
        }
        // Cool down only the failing model so sibling models (e.g. gemini-3.5-flash-lite) stay immediately usable
        markModelCooldown(provider, model);
        if (mIdx < modelsToTry.length - 1) {
          continue;
        }
        recordMetric(provider, false, latencyMs, false, statusCode ? `[HTTP ${statusCode}] ${friendly}` : friendly);
        friendlyErrors.push(friendly);
        break;
      }
    }
  }

  pushTelemetry({
    id: `gw-${Date.now()}-fail`,
    correlationId,
    timestampIso: new Date().toISOString(),
    task: req.task,
    inputHash,
    providerUsed: attempted[attempted.length - 1] || 'local',
    model: 'none',
    attemptedProviders: [...attempted],
    fallbackTriggered: attempted.length > 1,
    latencyMs: 0,
    ok: false,
    errorCategory: (Array.from(new Set(friendlyErrors)).join(' | ') || 'all_providers_failed').slice(0, 160),
  });

  const uniqueErrors = Array.from(new Set(friendlyErrors.filter(Boolean)));
  const combined =
    uniqueErrors.length <= 1
      ? uniqueErrors[0] || 'All configured AI providers failed.'
      : `Tried ${attempted.length} provider(s): ${uniqueErrors.slice(0, 4).join(' | ')}`;
  throw new Error(combined);
}

/**
 * Multi-provider conversational text completion for /api/ai/chat.
 * Honors explicit session-level model overrides (Gemini, Anthropic, OpenAI,
 * Mistral, OpenRouter) and falls back calmly if the requested model is unavailable.
 */
export async function completeChatTextWithFallback(params: {
  message: string;
  systemInstruction: string;
  history: Array<{ role: 'user' | 'assistant'; content: string }>;
  role?: 'teacher' | 'student';
  preferredProvider?: AiProviderId | 'auto';
  preferredModel?: string;
  preset?: string;
  useSearch?: boolean;
}): Promise<{
  reply: string;
  provider: AiProviderId;
  model: string;
  displayName: string;
  fallbackTriggered: boolean;
  fallbackNotice?: string;
  sources: Array<{ title: string; uri: string }>;
}> {
  const registry = getModelRegistry();
  const configuredProviders = hostedProviderIds().filter((id) => isKeyConfigured(registry[id].envVar));

  if (configuredProviders.length === 0) {
    throw new Error('No AI provider key is configured on the server right now.');
  }

  const resolved = resolveModelForTask({
    taskId: 'chat',
    policy: taskPoliciesStore.chat,
    sessionOverride: {
      provider: params.preferredProvider,
      modelId: params.preferredModel,
      preset: params.preset,
    },
    configuredProviders,
    role: params.role || 'teacher',
  });

  const baseChain = resolveProviderChain(
    'general_reasoning',
    resolved.provider === 'local' ? undefined : resolved.provider,
    false,
  );
  const chain = baseChain.length > 0 ? baseChain : configuredProviders;
  const friendlyErrors: string[] = [];

  for (let i = 0; i < chain.length; i++) {
    const provider = chain[i];
    const meta = registry[provider];
    const primaryModel =
      provider === resolved.provider && resolved.modelId !== 'papertrail-constraints-v3'
        ? resolved.modelId
        : meta.models[0];
    const rawModels = [primaryModel, ...meta.models];
    const modelsToTry = orderModelsWithCooldowns(provider, rawModels);

    for (let mIdx = 0; mIdx < modelsToTry.length; mIdx++) {
      const model = modelsToTry[mIdx];
      const hasNextCandidate = mIdx < modelsToTry.length - 1 || i < chain.length - 1;
      const start = Date.now();
      try {
        const { reply, sources } = await runModelRetryLoop({
          provider,
          model,
          maxAttempts: hasNextCandidate ? 1 : 3,
          invoke: async () => {
            let outReply = '';
            let outSources: Array<{ title: string; uri: string }> = [];

            if (provider === 'gemini') {
              const apiKey = readProviderKey('GEMINI_API_KEY');
              const ai = new GoogleGenAI({
                apiKey,
                httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
              });
              const geminiHistory = params.history.slice(-24).map((item) => ({
                role: item.role === 'assistant' ? 'model' : 'user',
                parts: [{ text: item.content.slice(0, 6000) }],
              }));
              const canSearch = Boolean(params.useSearch) && model !== 'gemini-3.5-flash-lite';
              const chatTimeoutMs = isGemini4Model(model) ? 26_000 : 32_000;
              const controller = new AbortController();
              const timer = setTimeout(
                () => controller.abort(new Error(`TimeoutError: Gemini chat (${model}) timed out`)),
                chatTimeoutMs,
              );
              try {
                const chat = ai.chats.create({
                  model,
                  history: geminiHistory,
                  config: {
                    systemInstruction: params.systemInstruction,
                    abortSignal: controller.signal,
                    ...(canSearch ? { tools: [{ googleSearch: {} }] } : {}),
                    ...(isGemini4Model(model)
                      ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
                      : {}),
                  },
                });
                const resp: any = await withTimeout(
                  chat.sendMessage({ message: params.message.slice(0, 8000) }),
                  chatTimeoutMs + 500,
                  `Gemini chat (${model})`,
                );
                outReply = String(resp?.text || '').trim();
                const chunks = resp?.candidates?.[0]?.groundingMetadata?.groundingChunks;
                if (Array.isArray(chunks)) {
                  const seen = new Set<string>();
                  for (const c of chunks) {
                    const uri = String(c?.web?.uri || '').trim();
                    if (!uri || seen.has(uri)) continue;
                    seen.add(uri);
                    outSources.push({ title: String(c?.web?.title || uri), uri });
                  }
                }
              } finally {
                clearTimeout(timer);
              }
            } else if (provider === 'anthropic') {
              const apiKey = readProviderKey('ANTHROPIC_API_KEY');
              const msgs = [
                ...params.history.slice(-16).map((h) => ({
                  role: h.role === 'assistant' ? 'assistant' : 'user',
                  content: h.content.slice(0, 6000),
                })),
                { role: 'user', content: params.message.slice(0, 8000) },
              ];
              const resp = await fetch('https://api.anthropic.com/v1/messages', {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  'x-api-key': apiKey,
                  'anthropic-version': '2023-06-01',
                },
                body: JSON.stringify({
                  model,
                  max_tokens: 2048,
                  system: params.systemInstruction,
                  messages: msgs,
                }),
                signal: AbortSignal.timeout(45_000),
              });
              if (!resp.ok) {
                const body = await resp.text().catch(() => '');
                throw new Error(`HTTP ${resp.status}: ${body.slice(0, 180)}`);
              }
              const json: any = await resp.json();
              outReply = String(json?.content?.find((b: any) => b?.type === 'text')?.text || '').trim();
            } else {
              const url =
                provider === 'openai'
                  ? 'https://api.openai.com/v1/chat/completions'
                  : provider === 'mistral'
                    ? 'https://api.mistral.ai/v1/chat/completions'
                    : 'https://openrouter.ai/api/v1/chat/completions';
              const apiKey = String(process.env[meta.envVar] || '').trim();
              const msgs = [
                { role: 'system', content: params.systemInstruction },
                ...params.history.slice(-16).map((h) => ({
                  role: h.role === 'assistant' ? 'assistant' : 'user',
                  content: h.content.slice(0, 6000),
                })),
                { role: 'user', content: params.message.slice(0, 8000) },
              ];
              const resp = await fetch(url, {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  Authorization: `Bearer ${apiKey}`,
                  ...(provider === 'openrouter' ? { 'X-Title': 'Papertrail Assessment Studio' } : {}),
                },
                body: JSON.stringify({
                  model,
                  messages: msgs,
                  max_tokens: 2048,
                }),
                signal: AbortSignal.timeout(45_000),
              });
              if (!resp.ok) {
                const body = await resp.text().catch(() => '');
                throw new Error(`HTTP ${resp.status}: ${body.slice(0, 180)}`);
              }
              const json: any = await resp.json();
              outReply = String(json?.choices?.[0]?.message?.content || '').trim();
            }

            if (!outReply) throw new Error('Empty model response');
            return { reply: outReply, sources: outSources };
          },
        });

        clearModelCooldown(provider, model);
        recordMetric(provider, true, Date.now() - start, true);
        const catalogMeta = findCatalogModel(model);
        const switchedProvider = i > 0 || (resolved.provider !== 'local' && resolved.provider !== provider);
        const switchedExplicitModel = Boolean(params.preferredModel && params.preferredModel !== 'auto' && params.preferredModel !== model);
        const fallbackTriggered = switchedProvider || switchedExplicitModel || resolved.usedFallback;
        return {
          reply,
          provider,
          model,
          displayName: catalogMeta?.displayName || `${meta.label} (${model})`,
          fallbackTriggered,
          fallbackNotice: fallbackTriggered
            ? `Answered via ${catalogMeta?.displayName || model}.`
            : undefined,
          sources,
        };
      } catch (err: any) {
        const rawMsg = String(err?.message || 'Chat request failed');
        const statusCode = extractHttpStatusCode(err);
        const friendly = formatFriendlyProviderError(meta.label, rawMsg);
        if (statusCode === 401 || statusCode === 402 || statusCode === 403) {
          recordMetric(provider, false, Date.now() - start, false, `[HTTP ${statusCode}] ${friendly}`);
          friendlyErrors.push(friendly);
          break;
        }
        markModelCooldown(provider, model);
        if (mIdx < modelsToTry.length - 1) continue;
        recordMetric(provider, false, Date.now() - start, false, statusCode ? `[HTTP ${statusCode}] ${friendly}` : friendly);
        friendlyErrors.push(friendly);
        break;
      }
    }
  }

  throw new Error(friendlyErrors[0] || 'Could not reach an AI model right now.');
}
