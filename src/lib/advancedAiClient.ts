// Client for Papertrail advanced assessment-intelligence APIs.
import { getOptionalAuthHeader } from './geminiClient';

export interface AdvancedAiResponse {
  ok: boolean;
  provider?: string;
  model?: string;
  fallbackTriggered?: boolean;
  attemptedProviders?: string[];
  error?: string;
  [key: string]: any;
}

async function postAdvanced<T extends AdvancedAiResponse = AdvancedAiResponse>(
  path: string,
  body: object,
): Promise<T> {
  const authHeader = await getOptionalAuthHeader();
  const response = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader },
    body: JSON.stringify(body),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || payload?.error) {
    throw new Error(payload?.error || `Request to ${path} failed (${response.status}).`);
  }
  return payload as T;
}

export interface AdvancedToolCommonParams {
  subject?: string;
  board?: string;
  programme?: string;
  preferredProvider?: 'auto' | 'gemini' | 'openai' | 'mistral' | 'anthropic' | 'openrouter' | 'groq' | 'deepseek';
}

export function reviewItemQuality(params: AdvancedToolCommonParams & { items: any[]; strictness?: string }) {
  return postAdvanced('/api/ai/item-quality-review', params);
}

export function differentiatePaper(params: AdvancedToolCommonParams & {
  paper?: any;
  questions?: any[];
  tiers?: string[];
  classNotes?: string;
}) {
  return postAdvanced('/api/ai/paper-differentiation', params);
}

export function buildMcqDistractors(params: AdvancedToolCommonParams & {
  mode?: 'generate' | 'audit';
  question: { prompt: string; options?: string[]; answer_key?: string; subject?: string; marks?: number };
  count?: number;
}) {
  return postAdvanced('/api/ai/mcq-distractor-builder', params);
}

export function scanCollusion(params: AdvancedToolCommonParams & {
  submissions: Array<{ student_id: string; student_name?: string; responses: Array<{ question_id: string; answer: string }> }>;
  threshold?: number;
}) {
  return postAdvanced('/api/ai/plagiarism-collusion-scan', params);
}

export function rewriteForAccessibility(params: AdvancedToolCommonParams & {
  items: any[];
  supportProfile?: 'dyslexia' | 'adhd' | 'visual' | 'eal' | 'general' | string;
}) {
  return postAdvanced('/api/ai/accessibility-rewrite', params);
}

export function translatePaper(params: AdvancedToolCommonParams & {
  paper?: any;
  questions?: any[];
  targetLanguage: string;
  keepCommandTermsEnglish?: boolean;
}) {
  return postAdvanced('/api/ai/paper-translate', params);
}

export function generateStudyPlan(params: AdvancedToolCommonParams & {
  student?: { name?: string; goal?: string };
  attempts: any[];
  daysUntilExam?: number;
  sessionsPerWeek?: number;
  sessionMinutes?: number;
}) {
  return postAdvanced('/api/ai/study-plan-from-attempts', params);
}

export function deriveRubric(params: AdvancedToolCommonParams & {
  paper?: any;
  questions?: any[];
  levelCount?: number;
  existingCriteria?: any[];
}) {
  return postAdvanced('/api/ai/rubric-from-paper', params);
}

export function generateReportComment(params: AdvancedToolCommonParams & {
  student?: { name?: string; pronouns?: string };
  assessments: any[];
  tone?: 'encouraging' | 'balanced' | 'direct';
  audience?: 'student' | 'parent';
  notes?: string;
}) {
  return postAdvanced('/api/ai/report-card-comment', params);
}

export function transcriptToInsights(params: AdvancedToolCommonParams & {
  transcript: string;
  count?: number;
}) {
  return postAdvanced('/api/ai/transcript-to-insights', params);
}
