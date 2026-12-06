// Client for Papertrail Gemini AI features (server-proxied).
import { auth } from './firebase';
import { getInMemoryAuthSession } from './cloudClient';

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
  const authHeader = await getOptionalAuthHeader();
  const response = await fetch('/api/ai-learning', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader },
    body: JSON.stringify(body),
  });

  if (response.ok) {
    return await response.json();
  }

  const payload = await response.json().catch(() => ({}));

  if (sb?.functions?.invoke) {
    const { data, error } = await sb.functions.invoke('ai-learning', { body });
    if (!error && data && !data.error) return data;
  }

  throw new Error(
    payload?.error || 'Gemini AI could not complete this request right now. Check server GEMINI_API_KEY or try again.',
  );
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
  model: 'gemini-4-hydrogen' | 'gemini-3.5-flash-lite';
  history: ChatTurnInput[];
  role?: 'teacher' | 'student';
  context?: string;
  useSearch?: boolean;
}): Promise<{ reply: string; model: string; draftedQuestions: any[] | null; sources?: WebSourceLink[] }> {
  const response = await fetch('/api/ai/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(payload?.error || 'Could not reach Papertrail Assistant right now.');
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
