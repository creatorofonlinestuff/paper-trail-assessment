/**
 * Normalized Provider-Agnostic AI Model Catalog & Task Routing Policies
 *
 * Separates user intent ("Fast draft", "High quality", "Explain simply") from
 * underlying provider model identifiers so models can be added, aliased, or
 * retired without breaking the Chatbot, Builder, or Teacher Portal UI.
 */

export type CatalogProviderId =
  | 'gemini'
  | 'anthropic'
  | 'openai'
  | 'mistral'
  | 'openrouter'
  | 'groq'
  | 'deepseek'
  | 'local';

export type ModelTier = 'fast' | 'balanced' | 'advanced' | 'deep';
export type SpeedClass = 'instant' | 'fast' | 'standard' | 'deep';
export type HealthState = 'working_well' | 'slower' | 'limited' | 'unavailable' | 'not_connected';

export type ManagedTaskId =
  | 'paper_creation'
  | 'grading'
  | 'feedback'
  | 'chat'
  | 'diagram_analysis';

export type ModelSelectionMode = 'automatic' | 'approach' | 'specific';
export type TaskApproach = 'fastest' | 'balanced' | 'highest_quality' | 'deep_reasoning';
export type FallbackRule = 'auto_fallback' | 'ask_before_fallback' | 'wait_preferred';

export type StudentHelpStyle =
  | 'balanced'
  | 'quick_answer'
  | 'explain_simply'
  | 'step_by_step'
  | 'practice'
  | 'deep_explanation';

export interface CatalogModelEntry {
  id: string;
  provider: Exclude<CatalogProviderId, 'local'>;
  providerLabel: string;
  displayName: string;
  tier: ModelTier;
  summary: string;
  bestFor: string;
  speed: SpeedClass;
  supportsVision: boolean;
  supportsSearch: boolean;
  supportsStructured: boolean;
  requiresPaidKey?: boolean;
  isDefaultForProvider?: boolean;
  allowedForStudentChat: boolean;
  allowedForGrading: boolean;
  supportedTasks: ManagedTaskId[];
}

export interface LiveCatalogModel extends CatalogModelEntry {
  configured: boolean;
  available: boolean;
  healthState: HealthState;
  healthLabel: string;
}

export interface TaskRoutingPolicy {
  taskId: ManagedTaskId;
  label: string;
  description: string;
  highStakes: boolean;
  mode: ModelSelectionMode;
  approach: TaskApproach;
  provider: CatalogProviderId | 'auto';
  modelId: string | 'auto';
  fallbackRule: FallbackRule;
  requireHumanReview: boolean;
  enabled: boolean;
}

export interface SessionModelChoice {
  kind: 'preset' | 'specific';
  preset: 'recommended' | 'fast' | 'balanced' | 'high_quality' | 'deep';
  provider?: Exclude<CatalogProviderId, 'local'>;
  modelId?: string;
}

export const PROVIDER_GROUP_LABELS: Record<Exclude<CatalogProviderId, 'local'>, string> = {
  gemini: 'Google Gemini',
  anthropic: 'Anthropic Claude',
  openai: 'OpenAI',
  mistral: 'Mistral AI',
  openrouter: 'OpenRouter',
  groq: 'Groq',
  deepseek: 'DeepSeek',
};

export const RETIRED_MODEL_PATTERN =
  /gemini-2\.5-flash|gemini-2\.0-flash|gemini-2\.0-pro|gemini-1\.5|gemini-pro$/i;

export const MODEL_CATALOG: CatalogModelEntry[] = [
  // Google Gemini
  {
    id: 'gemini-3.5-flash-lite',
    provider: 'gemini',
    providerLabel: 'Google Gemini',
    displayName: 'Gemini 3.5 Flash Lite',
    tier: 'fast',
    summary: 'Quickest, reliable responses for papers, grading, diagrams, and concise explanations.',
    bestFor: 'Fast & reliable everyday use',
    speed: 'instant',
    supportsVision: true,
    supportsSearch: false,
    supportsStructured: true,
    isDefaultForProvider: true,
    allowedForStudentChat: true,
    allowedForGrading: true,
    supportedTasks: ['paper_creation', 'grading', 'feedback', 'chat', 'diagram_analysis'],
  },
  {
    id: 'gemini-4-hydrogen',
    provider: 'gemini',
    providerLabel: 'Google Gemini',
    displayName: 'Gemini 4 Flash',
    tier: 'balanced',
    summary: 'Flagship multimodal model for structured papers, diagrams, and live Search.',
    bestFor: 'Balanced synthesis & web search',
    speed: 'fast',
    supportsVision: true,
    supportsSearch: true,
    supportsStructured: true,
    allowedForStudentChat: true,
    allowedForGrading: true,
    supportedTasks: ['paper_creation', 'grading', 'feedback', 'chat', 'diagram_analysis'],
  },
  {
    id: 'gemini-4-neon',
    provider: 'gemini',
    providerLabel: 'Google Gemini',
    displayName: 'Gemini 4 Pro (Neon)',
    tier: 'advanced',
    summary: 'Strong complex reasoning for STEM papers, rubrics, and long texts.',
    bestFor: 'High-rigor authoring',
    speed: 'standard',
    supportsVision: true,
    supportsSearch: true,
    supportsStructured: true,
    requiresPaidKey: true,
    allowedForStudentChat: false,
    allowedForGrading: true,
    supportedTasks: ['paper_creation', 'grading', 'feedback', 'chat', 'diagram_analysis'],
  },
  {
    id: 'gemini-4-carbon',
    provider: 'gemini',
    providerLabel: 'Google Gemini',
    displayName: 'Gemini 4 Carbon',
    tier: 'deep',
    summary: 'Deepest multi-step reasoning for rubric auditing and complex proofs.',
    bestFor: 'Deep reasoning & audits',
    speed: 'deep',
    supportsVision: true,
    supportsSearch: true,
    supportsStructured: true,
    requiresPaidKey: true,
    allowedForStudentChat: false,
    allowedForGrading: true,
    supportedTasks: ['paper_creation', 'grading', 'chat'],
  },

  // Anthropic Claude
  {
    id: 'claude-sonnet-4-5',
    provider: 'anthropic',
    providerLabel: 'Anthropic Claude',
    displayName: 'Claude Sonnet 4.5',
    tier: 'advanced',
    summary: 'Nuanced writing, long-context reading passages, and thoughtful feedback.',
    bestFor: 'Strong writing & rubrics',
    speed: 'standard',
    supportsVision: true,
    supportsSearch: false,
    supportsStructured: true,
    isDefaultForProvider: true,
    allowedForStudentChat: true,
    allowedForGrading: true,
    supportedTasks: ['paper_creation', 'grading', 'feedback', 'chat', 'diagram_analysis'],
  },
  {
    id: 'claude-opus-4-1',
    provider: 'anthropic',
    providerLabel: 'Anthropic Claude',
    displayName: 'Claude Opus 4.1',
    tier: 'deep',
    summary: 'Highest-depth synthesis for literature analysis and careful moderation.',
    bestFor: 'Careful moderation',
    speed: 'deep',
    supportsVision: true,
    supportsSearch: false,
    supportsStructured: true,
    allowedForStudentChat: false,
    allowedForGrading: true,
    supportedTasks: ['paper_creation', 'grading', 'feedback', 'chat'],
  },
  {
    id: 'claude-3-7-sonnet-latest',
    provider: 'anthropic',
    providerLabel: 'Anthropic Claude',
    displayName: 'Claude 3.7 Sonnet',
    tier: 'balanced',
    summary: 'Steady fallback for syllabus alignment and extended-response guidance.',
    bestFor: 'Reliable fallback',
    speed: 'standard',
    supportsVision: true,
    supportsSearch: false,
    supportsStructured: true,
    allowedForStudentChat: true,
    allowedForGrading: true,
    supportedTasks: ['paper_creation', 'grading', 'feedback', 'chat', 'diagram_analysis'],
  },
  {
    id: 'claude-3-5-haiku-latest',
    provider: 'anthropic',
    providerLabel: 'Anthropic Claude',
    displayName: 'Claude 3.5 Haiku',
    tier: 'fast',
    summary: 'Light, brisk helper for quick phrasing tweaks and short Q&A.',
    bestFor: 'Fast responses',
    speed: 'instant',
    supportsVision: false,
    supportsSearch: false,
    supportsStructured: true,
    allowedForStudentChat: true,
    allowedForGrading: false,
    supportedTasks: ['chat', 'feedback'],
  },

  // OpenAI
  {
    id: 'gpt-4.1',
    provider: 'openai',
    providerLabel: 'OpenAI',
    displayName: 'GPT-4.1',
    tier: 'advanced',
    summary: 'Precise instruction following, structured quizzes, and clear diagrams.',
    bestFor: 'Structured outputs',
    speed: 'standard',
    supportsVision: true,
    supportsSearch: false,
    supportsStructured: true,
    isDefaultForProvider: true,
    allowedForStudentChat: true,
    allowedForGrading: true,
    supportedTasks: ['paper_creation', 'grading', 'feedback', 'chat', 'diagram_analysis'],
  },
  {
    id: 'o3',
    provider: 'openai',
    providerLabel: 'OpenAI',
    displayName: 'OpenAI o3',
    tier: 'deep',
    summary: 'Multi-step reasoning for mathematics, physics, and strict mark schemes.',
    bestFor: 'STEM & strict logic',
    speed: 'deep',
    supportsVision: true,
    supportsSearch: false,
    supportsStructured: true,
    allowedForStudentChat: false,
    allowedForGrading: true,
    supportedTasks: ['paper_creation', 'grading', 'chat'],
  },
  {
    id: 'gpt-4.1-mini',
    provider: 'openai',
    providerLabel: 'OpenAI',
    displayName: 'GPT-4.1 Mini',
    tier: 'fast',
    summary: 'Responsive everyday drafting and clear student explanations.',
    bestFor: 'Fast drafting',
    speed: 'fast',
    supportsVision: true,
    supportsSearch: false,
    supportsStructured: true,
    allowedForStudentChat: true,
    allowedForGrading: false,
    supportedTasks: ['chat', 'feedback', 'paper_creation', 'diagram_analysis'],
  },
  {
    id: 'gpt-4o',
    provider: 'openai',
    providerLabel: 'OpenAI',
    displayName: 'GPT-4o',
    tier: 'balanced',
    summary: 'Dependable multimodal model for images, tables, and mixed tasks.',
    bestFor: 'Multimodal balance',
    speed: 'fast',
    supportsVision: true,
    supportsSearch: false,
    supportsStructured: true,
    allowedForStudentChat: true,
    allowedForGrading: true,
    supportedTasks: ['paper_creation', 'grading', 'feedback', 'chat', 'diagram_analysis'],
  },

  // Mistral AI
  {
    id: 'mistral-large-latest',
    provider: 'mistral',
    providerLabel: 'Mistral AI',
    displayName: 'Mistral Large',
    tier: 'balanced',
    summary: 'Strong European language fluency for French, Spanish, and multilingual papers.',
    bestFor: 'Multilingual papers',
    speed: 'fast',
    supportsVision: false,
    supportsSearch: false,
    supportsStructured: true,
    isDefaultForProvider: true,
    allowedForStudentChat: true,
    allowedForGrading: true,
    supportedTasks: ['paper_creation', 'feedback', 'chat'],
  },
  {
    id: 'mistral-small-latest',
    provider: 'mistral',
    providerLabel: 'Mistral AI',
    displayName: 'Mistral Small',
    tier: 'fast',
    summary: 'Lightweight drafting and language practice prompts.',
    bestFor: 'Fast language help',
    speed: 'instant',
    supportsVision: false,
    supportsSearch: false,
    supportsStructured: true,
    allowedForStudentChat: true,
    allowedForGrading: false,
    supportedTasks: ['chat', 'feedback'],
  },

  // OpenRouter
  {
    id: 'openrouter/auto',
    provider: 'openrouter',
    providerLabel: 'OpenRouter',
    displayName: 'OpenRouter Auto',
    tier: 'balanced',
    summary: 'Automatically picks an active, healthy model across upstream routes.',
    bestFor: 'Automatic resilience',
    speed: 'fast',
    supportsVision: true,
    supportsSearch: false,
    supportsStructured: true,
    isDefaultForProvider: true,
    allowedForStudentChat: true,
    allowedForGrading: false,
    supportedTasks: ['paper_creation', 'feedback', 'chat', 'diagram_analysis'],
  },
  {
    id: 'anthropic/claude-sonnet-4.5',
    provider: 'openrouter',
    providerLabel: 'OpenRouter',
    displayName: 'Claude Sonnet 4.5 (OpenRouter)',
    tier: 'advanced',
    summary: 'Anthropic Sonnet 4.5 routed through OpenRouter.',
    bestFor: 'Writing & passages',
    speed: 'standard',
    supportsVision: true,
    supportsSearch: false,
    supportsStructured: true,
    allowedForStudentChat: true,
    allowedForGrading: true,
    supportedTasks: ['paper_creation', 'grading', 'feedback', 'chat'],
  },
  {
    id: 'openai/gpt-4.1',
    provider: 'openrouter',
    providerLabel: 'OpenRouter',
    displayName: 'GPT-4.1 (OpenRouter)',
    tier: 'advanced',
    summary: 'OpenAI GPT-4.1 routed through OpenRouter.',
    bestFor: 'Structured outputs',
    speed: 'standard',
    supportsVision: true,
    supportsSearch: false,
    supportsStructured: true,
    allowedForStudentChat: true,
    allowedForGrading: true,
    supportedTasks: ['paper_creation', 'grading', 'feedback', 'chat'],
  },

  // Groq
  {
    id: 'llama-3.3-70b-versatile',
    provider: 'groq',
    providerLabel: 'Groq',
    displayName: 'Llama 3.3 70B (Groq)',
    tier: 'fast',
    summary: 'Open-weight Llama model served on Groq LPUs for very low latency.',
    bestFor: 'Fast drafts & chat',
    speed: 'instant',
    supportsVision: false,
    supportsSearch: false,
    supportsStructured: true,
    isDefaultForProvider: true,
    allowedForStudentChat: true,
    allowedForGrading: false,
    supportedTasks: ['paper_creation', 'feedback', 'chat'],
  },

  // DeepSeek
  {
    id: 'deepseek-chat',
    provider: 'deepseek',
    providerLabel: 'DeepSeek',
    displayName: 'DeepSeek Chat',
    tier: 'balanced',
    summary: 'Cost-efficient reasoning model for structured text generation.',
    bestFor: 'Reasoning on a budget',
    speed: 'fast',
    supportsVision: false,
    supportsSearch: false,
    supportsStructured: true,
    isDefaultForProvider: true,
    allowedForStudentChat: true,
    allowedForGrading: true,
    supportedTasks: ['paper_creation', 'grading', 'feedback', 'chat'],
  },
];

export const STUDENT_HELP_STYLES: Array<{
  id: StudentHelpStyle;
  label: string;
  hint: string;
  directive: string;
  preferredTier: ModelTier;
}> = [
  {
    id: 'balanced',
    label: 'Balanced',
    hint: 'Clear explanation with helpful pacing',
    directive: '',
    preferredTier: 'balanced',
  },
  {
    id: 'quick_answer',
    label: 'Quick answer',
    hint: 'Short, direct response first',
    directive: 'Keep the reply concise and direct first, using brief bullet points where helpful.',
    preferredTier: 'fast',
  },
  {
    id: 'explain_simply',
    label: 'Explain simply',
    hint: 'Plain language with everyday examples',
    directive:
      'Use calm, plain everyday language with zero unnecessary jargon and include one concrete, relatable example.',
    preferredTier: 'balanced',
  },
  {
    id: 'step_by_step',
    label: 'Step by step',
    hint: 'Break the problem into small steps',
    directive:
      'Break this into 3–5 small, numbered steps. Keep each step short and easy to follow before concluding.',
    preferredTier: 'balanced',
  },
  {
    id: 'practice',
    label: 'Practice check',
    hint: 'Try one question with a gentle hint',
    directive:
      'Give one focused practice question at the right level, offer a subtle hint first, and wait before revealing the full answer.',
    preferredTier: 'balanced',
  },
  {
    id: 'deep_explanation',
    label: 'Deep explanation',
    hint: 'Thorough reasoning and nuance',
    directive:
      'Provide a thorough, rigorous explanation covering underlying causes, nuances, and common examiner pitfalls.',
    preferredTier: 'advanced',
  },
];

export const DEFAULT_TASK_POLICIES: Record<ManagedTaskId, TaskRoutingPolicy> = {
  paper_creation: {
    taskId: 'paper_creation',
    label: 'Create papers & questions',
    description: 'Full mock exams, quizzes, mark schemes, and stimulus passages.',
    highStakes: false,
    mode: 'automatic',
    approach: 'highest_quality',
    provider: 'auto',
    modelId: 'auto',
    fallbackRule: 'auto_fallback',
    requireHumanReview: true,
    enabled: true,
  },
  grading: {
    taskId: 'grading',
    label: 'Suggest grades & rubric checks',
    description: 'AI prepares a draft score and rationale; the teacher makes the final decision.',
    highStakes: true,
    mode: 'automatic',
    approach: 'highest_quality',
    provider: 'auto',
    modelId: 'auto',
    fallbackRule: 'ask_before_fallback',
    requireHumanReview: true,
    enabled: true,
  },
  feedback: {
    taskId: 'feedback',
    label: 'Draft student feedback',
    description: 'Clear, specific comments aligned to rubric strands and next steps.',
    highStakes: false,
    mode: 'automatic',
    approach: 'balanced',
    provider: 'auto',
    modelId: 'auto',
    fallbackRule: 'auto_fallback',
    requireHumanReview: true,
    enabled: true,
  },
  chat: {
    taskId: 'chat',
    label: 'Chat & study help',
    description: 'Conversational support in the Teaching Desk and student assistant.',
    highStakes: false,
    mode: 'automatic',
    approach: 'balanced',
    provider: 'auto',
    modelId: 'auto',
    fallbackRule: 'auto_fallback',
    requireHumanReview: false,
    enabled: true,
  },
  diagram_analysis: {
    taskId: 'diagram_analysis',
    label: 'Analyze diagrams & images',
    description: 'Captions, labels, OCR text extraction, and accessibility descriptions.',
    highStakes: false,
    mode: 'automatic',
    approach: 'balanced',
    provider: 'auto',
    modelId: 'auto',
    fallbackRule: 'auto_fallback',
    requireHumanReview: true,
    enabled: true,
  },
};

export function healthStateFromMetrics(input: {
  configured: boolean;
  inCooldown: boolean;
  healthScore: number;
  avgLatencyMs: number | null;
}): { state: HealthState; label: string } {
  if (!input.configured) {
    return { state: 'not_connected', label: 'Not connected' };
  }
  if (input.inCooldown) {
    return { state: 'unavailable', label: 'Temporarily paused' };
  }
  if (input.healthScore < 60) {
    return { state: 'limited', label: 'Limited availability' };
  }
  if (input.avgLatencyMs != null && input.avgLatencyMs > 12_000) {
    return { state: 'slower', label: 'Slower than usual' };
  }
  return { state: 'working_well', label: 'Working well' };
}

export function findCatalogModel(modelId?: string | null): CatalogModelEntry | undefined {
  if (!modelId) return undefined;
  const clean = String(modelId).trim();
  if (!clean || clean === 'auto' || RETIRED_MODEL_PATTERN.test(clean)) return undefined;
  return MODEL_CATALOG.find((m) => m.id === clean);
}

const CUSTOM_MODEL_PROVIDERS = new Set<Exclude<CatalogProviderId, 'local'>>([
  'gemini',
  'anthropic',
  'openai',
  'mistral',
  'openrouter',
  'groq',
  'deepseek',
]);

/**
 * Allows any provider-qualified model id ("openai:gpt-6-mini") without editing
 * the catalog, so newly released models can be used immediately.
 */
export function parseCustomModelId(
  modelId?: string | null,
): { provider: Exclude<CatalogProviderId, 'local'>; modelId: string } | null {
  const clean = String(modelId || '').trim();
  const match = /^(gemini|anthropic|openai|mistral|openrouter|groq|deepseek)[:/]([A-Za-z0-9][A-Za-z0-9._:-]{1,100})$/.exec(
    clean,
  );
  if (!match || RETIRED_MODEL_PATTERN.test(clean)) return null;
  const provider = match[1] as Exclude<CatalogProviderId, 'local'>;
  if (!CUSTOM_MODEL_PROVIDERS.has(provider)) return null;
  return { provider, modelId: match[2] };
}

export function resolveModelForTask(params: {
  taskId: ManagedTaskId;
  policy: TaskRoutingPolicy;
  sessionOverride?: { provider?: string; modelId?: string; preset?: string } | null;
  configuredProviders: Array<Exclude<CatalogProviderId, 'local'>>;
  role?: 'teacher' | 'student';
  requiresVision?: boolean;
}): {
  provider: Exclude<CatalogProviderId, 'local'> | 'local';
  modelId: string;
  displayName: string;
  usedFallback: boolean;
  reason: string;
} {
  const configuredSet = new Set(params.configuredProviders);
  const isStudent = params.role === 'student';

  const isEligible = (entry: CatalogModelEntry) => {
    if (!configuredSet.has(entry.provider)) return false;
    if (params.requiresVision && !entry.supportsVision) return false;
    if (isStudent && params.taskId === 'chat' && !entry.allowedForStudentChat) return false;
    if (params.taskId === 'grading' && !entry.allowedForGrading) return false;
    return true;
  };

  // 1. Explicit session override (students cannot override grading tasks)
  const allowSessionOverride = !(isStudent && params.taskId === 'grading');
  if (allowSessionOverride && params.sessionOverride?.modelId && params.sessionOverride.modelId !== 'auto') {
    const exact = findCatalogModel(params.sessionOverride.modelId);
    if (exact && isEligible(exact)) {
      return {
        provider: exact.provider,
        modelId: exact.id,
        displayName: exact.displayName,
        usedFallback: false,
        reason: 'Selected for this session',
      };
    }
    const custom = parseCustomModelId(params.sessionOverride.modelId);
    if (custom && configuredSet.has(custom.provider)) {
      return {
        provider: custom.provider,
        modelId: `${custom.provider}:${custom.modelId}`,
        displayName: `Custom · ${custom.modelId}`,
        usedFallback: false,
        reason: 'Custom model for this session (verify your provider key has access)',
      };
    }
  }

  // 2. Teacher-configured specific model for this task
  if (params.policy.mode === 'specific' && params.policy.modelId !== 'auto') {
    const chosen = findCatalogModel(params.policy.modelId);
    if (chosen && isEligible(chosen)) {
      return {
        provider: chosen.provider,
        modelId: chosen.id,
        displayName: chosen.displayName,
        usedFallback: false,
        reason: `Task policy (${params.policy.label})`,
      };
    }
    const custom = parseCustomModelId(params.policy.modelId);
    if (custom && configuredSet.has(custom.provider)) {
      return {
        provider: custom.provider,
        modelId: `${custom.provider}:${custom.modelId}`,
        displayName: `Custom · ${custom.modelId}`,
        usedFallback: false,
        reason: `Task policy custom model (${params.policy.label})`,
      };
    }
  }

  // 3. Approach / preset tier matching
  const preset = params.sessionOverride?.preset;
  const desiredTiers: ModelTier[] =
    preset === 'fast' || (params.policy.mode === 'approach' && params.policy.approach === 'fastest')
      ? ['fast', 'balanced', 'advanced', 'deep']
      : preset === 'deep' || (params.policy.mode === 'approach' && params.policy.approach === 'deep_reasoning')
        ? ['deep', 'advanced', 'fast', 'balanced']
        : preset === 'high_quality' ||
            (params.policy.mode === 'approach' && params.policy.approach === 'highest_quality')
          ? ['advanced', 'fast', 'balanced', 'deep']
          : ['fast', 'balanced', 'advanced', 'deep'];

  const allCandidates = MODEL_CATALOG.filter((m) => isEligible(m) && !m.requiresPaidKey);

  for (const tier of desiredTiers) {
    const hit = allCandidates.find((m) => m.tier === tier);
    if (hit) {
      const wantedSpecific =
        (params.policy.mode === 'specific' && params.policy.modelId !== 'auto') ||
        Boolean(params.sessionOverride?.modelId && params.sessionOverride.modelId !== 'auto');
      return {
        provider: hit.provider,
        modelId: hit.id,
        displayName: hit.displayName,
        usedFallback: wantedSpecific,
        reason: wantedSpecific ? 'Approved fallback option' : 'Recommended for this task',
      };
    }
  }

  return {
    provider: 'local',
    modelId: 'papertrail-constraints-v3',
    displayName: 'Local engine',
    usedFallback: true,
    reason: 'Built-in offline engine',
  };
}
