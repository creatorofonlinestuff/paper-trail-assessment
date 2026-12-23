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
import { buildPlainAiBusyMessage } from './aiRetryPolicy';
import {
  synthesizeCustomExamPaper,
  type CustomExamGenParams,
  type GeneratedCustomExam,
  type GeneratedExamQuestion,
} from './customExamGeneratorEngine';
import { normalizePaperQuestions } from './generation/paperIntegrity';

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

export async function getOptionalAuthHeader(): Promise<Record<string, string>> {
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
      error: { code: 503, message: 'Device offline — waiting for connection to retry.' },
    });
    if (taskName === 'grade_whole_paper') {
      return {
        ok: false,
        offlineFallback: true,
        pausedForTeacherReview: true,
        provider: 'local',
        fallbackNotice: buildPlainAiBusyMessage('grading', 'teacher'),
        grades: [],
      };
    }
    return buildSmartOfflineLearningFallback(
      body,
      buildPlainAiBusyMessage(taskName === 'grading_assist' ? 'grading' : 'generic', 'teacher'),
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
          error: { code: 503, message: 'Smart help busy — waiting for background retry.' },
        });
        if (taskName === 'grade_whole_paper') {
          return {
            ok: false,
            offlineFallback: true,
            pausedForTeacherReview: true,
            provider: 'local',
            fallbackNotice: buildPlainAiBusyMessage('grading', 'teacher'),
            grades: [],
          };
        }
        if (taskName === 'grading_assist') {
          return buildSmartOfflineLearningFallback(
            body,
            buildPlainAiBusyMessage('grading', 'teacher'),
          );
        }
      }
      return json;
    }

    if (sb?.functions?.invoke) {
      const { data, error } = await sb.functions.invoke('ai-learning', { body });
      if (!error && data && !data.error) return data;
    }

    if (isRetryableHttpStatus(response.status)) {
      enqueueBackgroundSyncTask({
        type: taskName.includes('grad') ? 'ai_grading' : 'generic_ai',
        label: queueLabel,
        endpoint: '/api/ai-learning',
        body,
        error: {
          code: response.status,
          message: 'Waiting for background retry.',
        },
      });
    }
    if (taskName === 'grade_whole_paper') {
      return {
        ok: false,
        offlineFallback: true,
        pausedForTeacherReview: true,
        provider: 'local',
        fallbackNotice: buildPlainAiBusyMessage('grading', 'teacher'),
        grades: [],
      };
    }
    return buildSmartOfflineLearningFallback(
      body,
      buildPlainAiBusyMessage(taskName === 'grading_assist' ? 'grading' : 'generic', 'teacher'),
    );
  } catch {
    enqueueBackgroundSyncTask({
      type: taskName.includes('grad') ? 'ai_grading' : 'generic_ai',
      label: queueLabel,
      endpoint: '/api/ai-learning',
      body,
      error: { code: 503, message: 'Connection interrupted — waiting for background sync.' },
    });
    if (taskName === 'grade_whole_paper') {
      return {
        ok: false,
        offlineFallback: true,
        pausedForTeacherReview: true,
        provider: 'local',
        fallbackNotice: buildPlainAiBusyMessage('grading', 'teacher'),
        grades: [],
      };
    }
    return buildSmartOfflineLearningFallback(
      body,
      buildPlainAiBusyMessage(taskName === 'grading_assist' ? 'grading' : 'generic', 'teacher'),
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

export interface YouTubeVideoSearchItem {
  videoId: string;
  title: string;
  channelTitle: string;
  thumbnailUrl: string;
  watchUrl: string;
  embedUrl: string;
  source?: string;
}

export interface MiniQuizItem {
  id: string;
  prompt: string;
  type: 'mcq' | 'short';
  options?: string[];
  answerKey: string;
  explanation: string;
}

export interface MatchedAssessmentInfo {
  title: string;
  subject: string;
  difficulty: string;
  questionCount: number;
  totalMarks: number;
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
  studentContext?: Record<string, unknown>;
  history: ChatTurnInput[];
  role?: 'teacher' | 'student';
  context?: string;
  useSearch?: boolean;
  prepMode?: boolean;
  includeVideo?: boolean;
  requestMiniQuiz?: boolean;
}): Promise<{
  reply: string;
  model: string;
  provider?: string;
  displayName?: string;
  fallbackTriggered?: boolean;
  fallbackNotice?: string;
  draftedQuestions: any[] | null;
  sources?: WebSourceLink[];
  videos?: YouTubeVideoSearchItem[];
  miniQuiz?: MiniQuizItem[] | null;
  matchedAssessment?: MatchedAssessmentInfo | null;
  vaguePromptMeta?: {
    understoodSummary: string;
    action: 'answer' | 'answer_with_options' | 'ask_one_question';
    clarifyingQuestion?: string;
    clarifyingOptions?: Array<{ label: string; prompt: string }>;
    alternativeOptions?: Array<{ label: string; prompt: string }>;
    followupChips?: string[];
    phrasingTip?: string;
    qualityNudge?: {
      currentBandHint: string;
      upgradeHint: string;
      ctaLabel: string;
      pushPrompt: string;
    };
  };
}> {
  const safeRole = params.role === 'student' ? 'student' : 'teacher';
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return buildOfflineChatReply({
      message: params.message,
      mode: params.mode,
      role: safeRole,
      studentContext: params.studentContext,
      reasonNotice: buildPlainAiBusyMessage('chat', safeRole),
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
          error: { code: 503, message: 'Smart help busy — waiting for background check.' },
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
        error: { code: response.status, message: 'Waiting for background retry.' },
      });
    }
    return buildOfflineChatReply({
      message: params.message,
      mode: params.mode,
      role: safeRole,
      studentContext: params.studentContext,
      reasonNotice: buildPlainAiBusyMessage('chat', safeRole),
    });
  } catch {
    return buildOfflineChatReply({
      message: params.message,
      mode: params.mode,
      role: safeRole,
      studentContext: params.studentContext,
      reasonNotice: buildPlainAiBusyMessage('chat', safeRole),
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
  const authHeader = await getOptionalAuthHeader();
  const response = await fetch('/api/ai/transcribe', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader },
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
  const authHeader = await getOptionalAuthHeader();
  const response = await fetch('/api/ai/scribe', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader },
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
  const authHeader = await getOptionalAuthHeader();
  const response = await fetch('/api/ai/search-stats', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader },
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
  const authHeader = await getOptionalAuthHeader();
  const response = await fetch('/api/ai/maps-grounding', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader },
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

export async function ocrHandwrittenMath(params: {
  imageDataUrl: string;
  hint?: string;
}): Promise<{ latex: string; plainTextSteps: string; confidenceNote: string; offlineFallback?: boolean }> {
  const authHeader = await getOptionalAuthHeader();
  const response = await fetch('/api/ai/math-ocr', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader },
    body: JSON.stringify(params),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(payload?.error || 'Could not scan handwritten math right now.');
  }
  return payload;
}

export interface MistakePinpointResult {
  hasMistake: boolean;
  brokenLineIndex: number;
  brokenStepText: string;
  diagnosis: string;
  guidingQuestion: string;
  nextStepHint: string;
  offlineFallback?: boolean;
}

export async function pinpointMistakeStep(params: {
  prompt: string;
  studentSteps: string;
  answerKey?: string;
  subject?: string;
}): Promise<MistakePinpointResult> {
  const authHeader = await getOptionalAuthHeader();
  try {
    const response = await fetch('/api/ai/mistake-pinpoint', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeader },
      body: JSON.stringify(params),
    });
    const payload = await response.json().catch(() => ({}));
    if (response.ok) return payload;
  } catch {}
  const lines = params.studentSteps.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  return {
    hasMistake: true,
    brokenLineIndex: Math.max(0, lines.length - 1),
    brokenStepText: lines[Math.max(0, lines.length - 1)] || params.studentSteps.slice(0, 120),
    diagnosis: 'Check the transition, algebraic signs, and units on this final working line.',
    guidingQuestion: 'If you re-check each step back from your premise, where could a sign or unit shift?',
    nextStepHint: 'Verify your intermediate expression before finalizing.',
    offlineFallback: true,
  };
}

export interface TwinPracticeQuestion {
  prompt: string;
  question_type: string;
  options: string[];
  marks: number;
  answer_key: string;
  explanation: string;
  criterion_focus: string;
}

export async function generateTwinPracticeQuestion(params: {
  prompt: string;
  question_type: string;
  options?: string[];
  marks?: number;
  answer_key?: string;
  subject?: string;
  criterion?: string;
}): Promise<{ twin: TwinPracticeQuestion; offlineFallback?: boolean }> {
  const authHeader = await getOptionalAuthHeader();
  try {
    const response = await fetch('/api/ai/twin-question', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeader },
      body: JSON.stringify(params),
    });
    const payload = await response.json().catch(() => ({}));
    if (response.ok && payload?.twin) return payload;
  } catch {}
  const perturbed = params.prompt.replace(/\b(\d+)\b/g, (m) => {
    const n = Number(m);
    return Number.isFinite(n) && n > 0 && n < 500 ? String(n + 3) : m;
  });
  return {
    offlineFallback: true,
    twin: {
      prompt: perturbed !== params.prompt ? perturbed : `Practice variant: ${params.prompt}`,
      question_type: params.question_type === 'mcq' ? 'short' : params.question_type,
      options: [],
      marks: Math.max(1, Number(params.marks || 2)),
      answer_key: 'Apply the same underlying theorem/method cleanly with full justification.',
      explanation: 'Practice variants test transfer of reasoning without memorizing exact numbers.',
      criterion_focus: params.criterion || 'Concept Mastery',
    },
  };
}

export async function rebalancePaperRigour(params: {
  title: string;
  subject: string;
  duration_minutes: number;
  questions: Array<Record<string, any>>;
}): Promise<{
  estimatedMinutes: number;
  bloomBalance: string;
  summary: string;
  adjustments: Array<{
    questionIndex: number;
    recommendedMarks: number;
    recommendedBloom: string;
    suggestion: string;
  }>;
}> {
  const authHeader = await getOptionalAuthHeader();
  const response = await fetch('/api/ai/rebalance-paper', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader },
    body: JSON.stringify(params),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(payload?.error || 'Could not rebalance paper pacing right now.');
  }
  return payload;
}

export interface SourceStudyKit {
  title: string;
  studyGuide: string;
  flashcards: Array<{ front: string; back: string }>;
  miniQuiz: Array<{ question: string; answer: string }>;
  mindMap: {
    root: string;
    branches: Array<{ label: string; subpoints: string[] }>;
  };
}

export async function generateSourceStudyKit(params: {
  notesText: string;
  subject?: string;
}): Promise<{ kit: SourceStudyKit; offlineFallback?: boolean }> {
  const authHeader = await getOptionalAuthHeader();
  const response = await fetch('/api/ai/source-study-kit', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader },
    body: JSON.stringify(params),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || !payload?.kit) {
    throw new Error(payload?.error || 'Could not synthesize study kit right now.');
  }
  return payload;
}

export async function searchYouTubeVideos(
  query: string,
  maxResults = 5,
): Promise<{ items: YouTubeVideoSearchItem[]; source?: string }> {
  const cleanQ = String(query || '').trim();
  if (cleanQ.length < 2) return { items: [], source: 'empty' };
  const params = new URLSearchParams({
    q: cleanQ,
    maxResults: String(Math.max(1, Math.min(8, maxResults))),
  });
  const response = await fetch(`/api/youtube/search?${params.toString()}`);
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(payload?.error || 'Could not search YouTube right now.');
  }
  return {
    items: Array.isArray(payload?.items) ? payload.items : [],
    source: payload?.source || 'search',
  };
}

export interface YouTubePluginQuestion {
  label: string;
  question_type: string;
  prompt: string;
  source?: string;
  stimulus_text?: string;
  media_caption?: string;
  options?: string[];
  marks: number;
  bloom_level?: string;
  command_term?: string;
  criterion?: string;
  answer_key?: string;
  explanation?: string;
  coach_tip?: string;
  youtube_url?: string;
  youtube_start?: number;
  youtube_end?: number;
  media_placement?: string;
  split_stimulus?: boolean;
}

export interface YouTubePluginClip {
  title: string;
  url: string;
  videoId?: string;
  channelTitle?: string;
  thumbnailUrl?: string;
  verified?: boolean;
  whyUseful?: string;
}

export interface YouTubePluginResult {
  title: string;
  videoSummary: string;
  accentAndRegisterNotes?: string;
  themes?: Array<{ theme: string; evidence: string }>;
  keyVocabulary?: Array<{ term: string; meaning: string; context?: string }>;
  recommendedClips?: YouTubePluginClip[];
  questions?: YouTubePluginQuestion[];
}

export interface YouTubeVideoMetadata {
  videoId: string;
  watchUrl: string;
  title: string;
  channelTitle: string;
  thumbnailUrl: string;
}

export async function runYouTubePlugin(params: {
  mode: 'search' | 'url';
  youtubeUrl?: string;
  query?: string;
  subject?: string;
  programme?: string;
  languageLabel?: string;
  examStyle?: string;
  count?: number;
  board?: string;
  difficulty?: string;
  focusNotes?: string;
  startSeconds?: number;
  endSeconds?: number;
  tuningDirectives?: string[];
}): Promise<{
  youtubeUrl: string;
  videoMeta: YouTubeVideoMetadata | null;
  verifiedClips: YouTubePluginClip[];
  result: YouTubePluginResult;
  sources: Array<{ title: string; uri: string }>;
}> {
  const authHeader = await getOptionalAuthHeader();
  const response = await fetch('/api/ai/youtube-plugin', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader },
    body: JSON.stringify(params),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || !payload?.result) {
    throw new Error(payload?.error || 'YouTube plugin could not build this exam.');
  }
  return {
    youtubeUrl: String(payload.youtubeUrl || ''),
    videoMeta: payload.videoMeta || null,
    verifiedClips: Array.isArray(payload.verifiedClips) ? payload.verifiedClips : [],
    result: payload.result as YouTubePluginResult,
    sources: Array.isArray(payload.sources) ? payload.sources : [],
  };
}

export async function fetchYouTubeMetadata(url: string): Promise<YouTubeVideoMetadata> {
  const clean = String(url || '').trim();
  if (!clean) throw new Error('Paste a YouTube link first.');
  const response = await fetch(`/api/youtube/metadata?url=${encodeURIComponent(clean)}`);
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || !payload?.video) {
    throw new Error(payload?.error || 'Could not verify this YouTube video.');
  }
  return payload.video as YouTubeVideoMetadata;
}

export async function generateCustomExamPaper(
    params: CustomExamGenParams & {
      criteria?: any[];
      trainingExamples?: any[];
    },
): Promise<{ paper: GeneratedCustomExam; offlineFallback?: boolean }> {
  const requestedCount = Math.round(Number(params.questionCount) || 0);
  const finalize = (paper: GeneratedCustomExam): GeneratedCustomExam => {
    if (requestedCount <= 0) return paper;
    const pool = synthesizeCustomExamPaper({ ...params, questionCount: Math.min(40, requestedCount + 4) })
      .sections.flatMap((section) => section.questions)
      .filter((question) => Boolean(question.prompt));
    let poolIndex = 0;
    const normalized = normalizePaperQuestions<GeneratedExamQuestion, GeneratedCustomExam>(paper, {
      expectedCount: Math.min(40, requestedCount),
      subject: params.subjectAndTopics,
      avoidPrompts: (params.baseAssessment?.questions || []).map((question) => String(question?.prompt || '')),
      fill: () => pool[poolIndex++] || null,
    });
    return { ...normalized.paper, integrity: normalized.report };
  };

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return { paper: finalize(synthesizeCustomExamPaper(params)), offlineFallback: true };
  }
  try {
    const authHeader = await getOptionalAuthHeader();
    const response = await fetch('/api/ai/generate-custom-exam', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeader },
      body: JSON.stringify(params),
    });
    const payload = await response.json().catch(() => ({}));
    if (response.ok && payload?.paper?.sections?.length) {
      return {
        paper: finalize(payload.paper as GeneratedCustomExam),
        offlineFallback: Boolean(payload.offlineFallback),
      };
    }
  } catch {
    // Fall back to deterministic exam synthesizer when network/server is unavailable
  }
  return { paper: finalize(synthesizeCustomExamPaper(params)), offlineFallback: true };
}


