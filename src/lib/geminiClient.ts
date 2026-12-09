// Client for Papertrail multi-provider AI features (server-proxied with offline local fallback).
import { auth } from './firebase';
import { getInMemoryAuthSession } from './cloudClient';
import {
  buildOfflineChatReply,
  buildOfflineLearningTaskResult,
} from './offlineAiEngine';
import {
  enqueueBackgroundSyncTask,
  isRetryableHttpStatus,
} from './syncQueueEngine';
import {
  gradeAssessmentOffline,
  gradeQuestionOffline,
} from './offlineGrader';

function buildSmartOfflineLearningFallback(body: Record<string, unknown>, reason: string) {
  const task = String(body?.task || '');
  if (task === 'grading_assist') {
    const g = gradeQuestionOffline(
      {
        id: String(body?.question_id || body?.question_label || 'q1'),
        label: String(body?.question_label || 'Question'),
        question_type: String(body?.question_type || 'short_answer'),
        prompt: String(body?.prompt || ''),
        marks: Number(body?.marks || 0),
        answer_key: String(body?.answer_key || ''),
        model_answer: String(body?.model_answer || ''),
        rubric: String(body?.rubric || ''),
        options: Array.isArray(body?.options) ? (body.options as string[]) : undefined,
        correct_option: body?.correct_option as any,
      },
      body?.answer,
    );
    return {
      ok: true,
      offlineFallback: true,
      provider: 'local',
      model: 'papertrail-offline-grader-v1',
      fallbackNotice: reason,
      suggestion: {
        suggested_marks: g.suggested_score,
        feedback: `[${g.status_label} · Confidence: ${g.confidence}] ${g.feedback}`,
        status: g.status,
        status_label: g.status_label,
        confidence: g.confidence,
        matched_concepts: g.matched_concepts,
        missing_concepts: g.missing_concepts,
        needs_teacher_review: g.needs_teacher_review,
      },
    };
  }
  if (task === 'grade_whole_paper' && Array.isArray(body?.items)) {
    const rawItems = body.items as Array<Record<string, any>>;
    const respMap: Record<string, unknown> = {};
    const qInputs = rawItems.map((it) => {
      const id = String(it.question_id || it.id || it.label || '');
      respMap[id] = it.student_answer ?? it.answer ?? '';
      return {
        id,
        label: String(it.label || id),
        question_type: String(it.question_type || 'short_answer'),
        prompt: String(it.prompt || ''),
        marks: Number(it.marks || 0),
        answer_key: String(it.answer_key || ''),
        model_answer: String(it.model_answer || ''),
        rubric: String(it.rubric || ''),
        options: Array.isArray(it.options) ? it.options : undefined,
        correct_option: it.correct_option,
      };
    });
    const report = gradeAssessmentOffline(qInputs, respMap);
    return {
      ok: true,
      offlineFallback: true,
      provider: 'local',
      model: 'papertrail-offline-grader-v1',
      fallbackNotice: reason,
      offlineReport: report,
      grades: report.items.map((item) => ({
        question_id: item.question_id,
        suggested_marks: item.suggested_score,
        feedback: `[${item.status_label} · ${item.confidence} confidence] ${item.feedback}`,
        status: item.status,
        status_label: item.status_label,
        confidence: item.confidence,
        matched_concepts: item.matched_concepts,
        missing_concepts: item.missing_concepts,
      })),
    };
  }
  return buildOfflineLearningTaskResult(body, reason);
}

async function getOptionalAuthHeader(): Promise<Record<string, string>> {
  try {
    const inMem = getInMemoryAuthSession();
    if (inMem?.token) {
      return { Authorization: `Bearer ${inMem.token}` };
    }
    if (auth.currentUser) {
      const token = await auth.currentUser.getIdToken();
      if (token) return { Authorization: `Bearer ${token}` };
    }
  } catch {
    // Ignore optional auth failure for public AI helpers
  }
  return {};
}

export async function invokeLearningAI(
  sb: { functions?: { invoke?: (name: string, options: { body: unknown }) => Promise<{ data: any; error: any }> } } | null,
  body: Record<string, unknown>,
) {
  const taskName = String(body?.task || 'ai_task');
  const queueLabel =
    taskName === 'grading_assist' || taskName === 'grade_whole_paper'
      ? `Cloud grading: ${String(body?.paper_title || body?.question_label || 'Assessment')}`
      : `AI task (${taskName})`;

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    enqueueBackgroundSyncTask({
      type: taskName.includes('grad') ? 'ai_grading' : 'generic_ai',
      label: queueLabel,
      endpoint: '/api/ai-learning',
      body,
      error: { code: 503, message: 'Device offline — queued for automatic retry on reconnect.' },
    });
    return buildSmartOfflineLearningFallback(
      body,
      'You are offline — generated locally and queued for background sync when reconnected.',
    );
  }
  try {
    const authHeader = await getOptionalAuthHeader();
    const response = await fetch('/api/ai-learning', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeader },
      body: JSON.stringify(body),
    });

    if (response.ok) {
      const json = await response.json();
      if (json?.offlineFallback === true) {
        enqueueBackgroundSyncTask({
          type: taskName.includes('grad') ? 'ai_grading' : 'generic_ai',
          label: queueLabel,
          endpoint: '/api/ai-learning',
          body,
          error: { code: 503, message: 'Cloud AI busy (503) — local result shown; queued for retry.' },
        });
        if (taskName === 'grading_assist' || taskName === 'grade_whole_paper') {
          return buildSmartOfflineLearningFallback(
            body,
            'Cloud AI busy (503) — provisional local grading ready and cloud review queued.',
          );
        }
      }
      return json;
    }

    if (sb?.functions?.invoke) {
      const { data, error } = await sb.functions.invoke('ai-learning', { body });
      if (!error && data && !data.error) return data;
    }

    const payload = await response.json().catch(() => ({}));
    if (isRetryableHttpStatus(response.status)) {
      enqueueBackgroundSyncTask({
        type: taskName.includes('grad') ? 'ai_grading' : 'generic_ai',
        label: queueLabel,
        endpoint: '/api/ai-learning',
        body,
        error: {
          code: response.status,
          message: `HTTP ${response.status} — queued for background retry with backoff.`,
        },
      });
    }
    return buildSmartOfflineLearningFallback(
      body,
      `${payload?.error || `Cloud AI busy (${response.status}).`} Switched to local offline engine and queued retry.`,
    );
  } catch {
    enqueueBackgroundSyncTask({
      type: taskName.includes('grad') ? 'ai_grading' : 'generic_ai',
      label: queueLabel,
      endpoint: '/api/ai-learning',
      body,
      error: { code: 503, message: 'Network unreachable — queued for automatic sync.' },
    });
    return buildSmartOfflineLearningFallback(
      body,
      'Network unavailable — generated locally and queued for background sync.',
    );
  }
}

export interface ChatTurnInput {
  role: 'user' | 'assistant';
  content: string;
}

export interface WebSourceLink {
  title: string;
  uri: string;
}

export async function sendChatMessage(params: {
  message: string;
  mode:
    | 'paper_maker'
    | 'study_tips'
    | 'grading_coach'
    | 'standout_arguments'
    | 'search_stats'
    | 'chief_examiner_langlit'
    | 'toughest_paper_author'
    | 'general';
  model?: string;
  provider?: string;
  preset?: string;
  helpStyle?: string;
  history: ChatTurnInput[];
  role?: 'teacher' | 'student';
  context?: string;
  useSearch?: boolean;
}): Promise<{
  reply: string;
  model: string;
  provider?: string;
  displayName?: string;
  fallbackTriggered?: boolean;
  fallbackNotice?: string;
  draftedQuestions: any[] | null;
  sources?: WebSourceLink[];
}> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return buildOfflineChatReply({
      message: params.message,
      mode: params.mode,
      role: params.role,
      reasonNotice: 'You are currently offline — answered using Papertrail Offline Engine.',
    });
  }
  try {
    const authHeader = await getOptionalAuthHeader();
    const response = await fetch('/api/ai/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeader },
      body: JSON.stringify(params),
    });
    const payload = await response.json().catch(() => ({}));
    if (response.ok && payload?.reply) {
      if (payload?.offlineFallback === true) {
        enqueueBackgroundSyncTask({
          type: 'ai_chat',
          label: `Chat refinement: ${params.message.slice(0, 38)}`,
          endpoint: '/api/ai/chat',
          body: params,
          error: { code: 503, message: 'Cloud AI busy (503) — local answer shown; retry queued.' },
        });
      }
      return payload;
    }
    if (isRetryableHttpStatus(response.status)) {
      enqueueBackgroundSyncTask({
        type: 'ai_chat',
        label: `Chat refinement: ${params.message.slice(0, 38)}`,
        endpoint: '/api/ai/chat',
        body: params,
        error: { code: response.status, message: `HTTP ${response.status} — queued for retry.` },
      });
    }
    return buildOfflineChatReply({
      message: params.message,
      mode: params.mode,
      role: params.role,
      reasonNotice: `${payload?.error || 'Cloud AI unreachable.'} Answered locally and queued for retry.`,
    });
  } catch {
    return buildOfflineChatReply({
      message: params.message,
      mode: params.mode,
      role: params.role,
      reasonNotice: 'Network unreachable — answered using Papertrail Offline Engine.',
    });
  }
}

export async function testAiProviderConnection(provider = 'auto'): Promise<{
  ok: boolean;
  provider: string;
  model?: string;
  status: string;
  latencyMs: number;
  message: string;
}> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return {
      ok: true,
      provider: 'local',
      model: 'papertrail-offline-v1',
      status: 'offline_ready',
      latencyMs: 1,
      message: 'Browser is offline — Papertrail Offline Engine is active locally.',
    };
  }
  const response = await fetch('/api/ai/test-connection', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ provider }),
  });
  return await response.json();
}

export async function fetchLiveModelCatalog(): Promise<{
  models: import('./modelCatalog').LiveCatalogModel[];
  providers: Array<{
    id: string;
    label: string;
    configured: boolean;
    available: boolean;
    healthState: string;
    healthLabel: string;
    defaultModel: string;
  }>;
  routingPolicy: { strategy: 'auto_performance' | 'availability_first' | 'pinned'; pinnedProvider: string };
  taskPolicies: Record<import('./modelCatalog').ManagedTaskId, import('./modelCatalog').TaskRoutingPolicy>;
}> {
  const response = await fetch('/api/ai/models');
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(payload?.error || 'Could not load AI model options.');
  }
  return payload;
}

export async function saveTaskRoutingPolicies(body: {
  strategy?: 'auto_performance' | 'availability_first' | 'pinned';
  taskId?: import('./modelCatalog').ManagedTaskId;
  patch?: Partial<import('./modelCatalog').TaskRoutingPolicy>;
  policies?: Partial<Record<import('./modelCatalog').ManagedTaskId, Partial<import('./modelCatalog').TaskRoutingPolicy>>>;
}) {
  const authHeader = await getOptionalAuthHeader();
  const response = await fetch('/api/ai/task-policies', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader },
    body: JSON.stringify(body),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(payload?.error || 'Could not save AI preferences.');
  }
  return payload;
}

export async function generateStudyDiagram(params: {
  prompt: string;
  subject?: string;
  style?: string;
}): Promise<{ dataUrl: string; title: string; caption: string }> {
  const authHeader = await getOptionalAuthHeader();
  const response = await fetch('/api/ai/diagram', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader },
    body: JSON.stringify(params),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(payload?.error || 'Could not generate diagram right now.');
  }
  return payload;
}

export interface DiagramAnalysisResult {
  analysis: {
    diagram_type?: string;
    overview: string;
    extracted_text?: string[];
    labels?: Array<{ label: string; role: string }>;
    schematic_structure?: string;
    connections?: Array<{ from: string; to: string; relation: string }>;
    key_elements: string[];
    relationships: string[];
    study_tips: string[];
  };
  formatted_analysis: string;
}

export async function analyzeQuestionDiagram(params: {
  dataUrl: string;
  questionPrompt?: string;
  subject?: string;
  preferences?: {
    labelFormat?: 'latex' | 'plain';
    detailLevel?: 'concise' | 'standard' | 'detailed';
    extractOcrText?: boolean;
    extractLabels?: boolean;
    extractSchematic?: boolean;
    includeStudyTips?: boolean;
  };
}): Promise<DiagramAnalysisResult> {
  const authHeader = await getOptionalAuthHeader();
  const response = await fetch('/api/ai/analyze-diagram', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader },
    body: JSON.stringify(params),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(payload?.error || 'Could not analyze this diagram right now.');
  }
  return payload;
}

export interface TeaStandardTagSuggestion {
  code: string;
  objective: string;
  framework: string;
  confidence: number;
}

export async function suggestRubricTeaTags(params: {
  title: string;
  subject?: string;
  gradeBand?: string;
  summary?: string;
  traits?: Array<{
    name: string;
    maxPoints: number;
    bands?: Array<{ level: string; title: string; descriptor: string }>;
  }>;
}): Promise<{ suggestions: TeaStandardTagSuggestion[]; keywords: string[] }> {
  const authHeader = await getOptionalAuthHeader();
  const response = await fetch('/api/ai/tag-rubric', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader },
    body: JSON.stringify(params),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(payload?.error || 'Could not auto-tag rubric TEA standard codes right now.');
  }
  return {
    suggestions: Array.isArray(payload?.suggestions) ? payload.suggestions : [],
    keywords: Array.isArray(payload?.keywords) ? payload.keywords : [],
  };
}

export async function transcribeAudio(params: { audioBase64: string; mimeType: string }): Promise<{ text: string }> {
  const response = await fetch('/api/ai/transcribe', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(payload?.error || 'Could not transcribe your speech right now.');
  }
  return payload;
}

export async function scribeExamText(params: {
  text: string;
  subject?: string;
  grade?: string;
  criteria?: Array<{ id?: string; name?: string; max_level?: number }>;
}): Promise<{ paper: any }> {
  const response = await fetch('/api/ai/scribe', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(payload?.error || 'AI Paper Scriber could not structure this text.');
  }
  return payload;
}

export async function searchStatsAndArguments(params: {
  topic: string;
  mode?: 'real_stats' | 'standout_arguments';
  side?: string;
}): Promise<{ text: string; sources: WebSourceLink[]; queries: string[] }> {
  const response = await fetch('/api/ai/search-stats', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(payload?.error || 'Google Search statistics lookup failed.');
  }
  return payload;
}

export interface MapsGroundingPlace {
  title: string;
  uri: string;
  placeId: string;
  snippets: string[];
}

export async function searchMapsGrounding(params: {
  query: string;
  lat?: number;
  lng?: number;
}): Promise<{ text: string; places: MapsGroundingPlace[]; widgetToken: string | null }> {
  const response = await fetch('/api/ai/maps-grounding', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(payload?.error || 'Could not retrieve fieldwork grounding sites right now.');
  }
  return payload;
}

export async function analyzeWorkspaceFile(params: {
  filename: string;
  mimeType: string;
  dataBase64?: string;
  textContent?: string;
  mode: 'analyze' | 'draft_paper';
  subject?: string;
  programme?: string;
  difficulty?: string;
  includeDiagrams?: boolean;
}): Promise<any> {
  const authHeader = await getOptionalAuthHeader();
  const response = await fetch('/api/ai/analyze-file', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader },
    body: JSON.stringify(params),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(payload?.error || 'Could not process the uploaded file.');
  }
  return payload;
}

export async function runGeminiDecision(params: {
  input: string;
  questions: Record<string, any>;
}): Promise<{ answers: Record<string, any>; model: string }> {
  const authHeader = await getOptionalAuthHeader();
  const response = await fetch('/api/ai/decisions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader },
    body: JSON.stringify(params),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(payload?.error || 'Decisions API evaluation failed.');
  }
  return payload;
}

export async function translateStudyText(params: {
  text: string;
  targetLanguage: string;
}): Promise<{ translated: string; targetLanguage: string }> {
  const authHeader = await getOptionalAuthHeader();
  const response = await fetch('/api/ai/translate-text', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader },
    body: JSON.stringify(params),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(payload?.error || 'Translation failed.');
  }
  return payload;
}

export interface ResourceBundleAnalysis {
  bundle_summary: string;
  key_concepts: string[];
  learning_objectives: string[];
  terminology: string[];
  question_styles: string[];
  cross_document_links: string[];
  misconception_alerts: string[];
}

export async function analyzeResourceBundle(resourceIds: string[]): Promise<{
  analysis: ResourceBundleAnalysis;
  analyzed_count: number;
}> {
  const authHeader = await getOptionalAuthHeader();
  const response = await fetch('/api/ai/analyze-resource-bundle', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader },
    body: JSON.stringify({ resource_ids: resourceIds }),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(payload?.error || 'Resource bundle analysis failed.');
  }
  return payload;
}

export async function generateBlueprintPaper(params: {
  blueprint: Record<string, any>;
  criteria?: any[];
}): Promise<{ paper: any }> {
  const authHeader = await getOptionalAuthHeader();
  const response = await fetch('/api/ai/generate-blueprint-paper', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader },
    body: JSON.stringify(params),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(payload?.error || 'Blueprint exam generation failed.');
  }
  return payload;
}

export async function regenerateSingleQuestion(params: {
  question: Record<string, any>;
  instruction?: string;
  subject?: string;
  programme?: string;
}): Promise<{ question: Record<string, any> }> {
  const authHeader = await getOptionalAuthHeader();
  const response = await fetch('/api/ai/regenerate-question', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader },
    body: JSON.stringify(params),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(payload?.error || 'Could not regenerate this question.');
  }
  return payload;
}

export async function markAttemptComprehensive(params: {
  attempt_id: string;
  assessment_title?: string;
  subject?: string;
  programme?: string;
  criteria?: any[];
  items: Array<Record<string, any>>;
}): Promise<{ report: any; attempt: any }> {
  const authHeader = await getOptionalAuthHeader();
  const response = await fetch('/api/ai/mark-attempt-comprehensive', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader },
    body: JSON.stringify(params),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(payload?.error || 'Comprehensive AI marking failed.');
  }
  return payload;
}

export async function runStudyCompanion(params: {
  mode: 'notes' | 'summary' | 'quiz' | 'concept_explain' | 'study_plan' | 'gap_check';
  subject: string;
  topic: string;
  resource_ids?: string[];
}): Promise<{ artifact: any }> {
  const authHeader = await getOptionalAuthHeader();
  const response = await fetch('/api/ai/study-companion', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader },
    body: JSON.stringify(params),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(payload?.error || 'Study companion request failed.');
  }
  return payload;
}



export interface CalculusTrainingSample {
  label: string;
  timestampIndex: number;
  scorePercent: number;
  effortIndex: number;
  activeMinutes: number;
  interactionsPerMin: number;
  stakesWeight: number;
  timeEfficiency: number;
  interactionRate: number;
  blockDwell: number;
  revisionDepth: number;
  evidenceDensity: number;
  focusIntegrity: number;
  persistence: number;
}

export interface CalculusTrainingResult {
  ok: boolean;
  engine: string;
  sampleCount: number;
  epochs: number;
  learningRate: number;
  l2Alpha: number;
  integrals: {
    effortExposureSimpson: number;
    effortExposureTrapezoidal: number;
    quadratureErrorEstimate: number;
    masteryExposureSimpson: number;
    meanEffortOverInterval: number;
    meanMasteryOverInterval: number;
    cognitiveWorkIntegral: number;
    effortMasteryGapIntegral: number;
  };
  derivatives: {
    latestMasteryVelocity: number;
    latestMasteryAcceleration: number;
    latestEffortVelocity: number;
    meanMarginalReturn: number;
    series: Array<{
      label: string;
      dM_dt: number;
      d2M_dt2: number;
      dE_dt: number;
      dM_dE: number;
    }>;
  };
  limits: {
    asymptoticMasteryCeiling: number;
    intrinsicGrowthRateR: number;
    forgettingDecayConstantK: number;
    retentionHalfLifeDays: number;
    asymptoticRetentionFloor: number;
    instantaneousInteractionLimit: number;
    gradientNormLimit: number;
  };
  optimization: {
    initialLoss: number;
    finalLoss: number;
    lossReductionPercent: number;
    bias: number;
    rmsePercent: number;
    r2: number;
    finiteDiffCheckMaxError: number;
    optimalRecencyLambda: number;
    recommendedMasteryWeight: number;
    recommendedEffortWeight: number;
    learnedWeights: {
      timeEfficiency: number;
      interactionRate: number;
      blockDwell: number;
      revisionDepth: number;
      evidenceDensity: number;
      focusIntegrity: number;
      persistence: number;
    };
    featureDiagnostics: Array<{
      key: string;
      label: string;
      weight: number;
      weightPercent: number;
      partialDerivative: number;
      hessianCurvature: number;
    }>;
    lossCurve: Array<{ epoch: number; loss: number; gradNorm: number }>;
  };
}

export async function trainCalculusModel(params: {
  samples: CalculusTrainingSample[];
  epochs?: number;
  learningRate?: number;
  l2Alpha?: number;
}): Promise<CalculusTrainingResult> {
  const response = await fetch('/api/ai/train-calculus', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(payload?.error || 'Could not run the Python calculus AI trainer.');
  }
  return payload as CalculusTrainingResult;
}
