/**
 * Opt-in AI access during exams.
 *
 * Teachers decide whether students may ask generic, syllabus-level study
 * questions while a paper is live. The AI is only ever given broad syllabus
 * context - never exact stems, options, answer keys or markschemes - and its
 * replies are scrubbed for overlap with sensitive exam text before display.
 */

export interface ExamAiAccessPolicy {
  enabled: boolean;
  allowGenericQuestions: boolean;
  allowSyllabusOverview: boolean;
  allowGrowthInsights: boolean;
  allowTeacherAiReview: boolean;
}

export const DEFAULT_EXAM_AI_ACCESS: ExamAiAccessPolicy = {
  enabled: false,
  allowGenericQuestions: true,
  allowSyllabusOverview: true,
  allowGrowthInsights: true,
  allowTeacherAiReview: false,
};

export function normalizeExamAiAccess(raw: unknown): ExamAiAccessPolicy {
  const source = raw && typeof raw === 'object' ? (raw as Record<string, any>) : {};
  const policy = { ...DEFAULT_EXAM_AI_ACCESS };
  for (const key of Object.keys(DEFAULT_EXAM_AI_ACCESS) as (keyof ExamAiAccessPolicy)[]) {
    if (typeof source[key] === 'boolean') policy[key] = source[key];
  }
  return policy;
}

export type StudentPromptVerdict = 'generic' | 'blocked';

export interface StudentPromptClassification {
  verdict: StudentPromptVerdict;
  reason: string;
  category?: 'exact_question' | 'answer_request' | 'paper_dump' | 'syllabus' | 'prep' | 'growth';
}

const EXTRACTION_PATTERNS: Array<{ category: StudentPromptClassification['category']; reason: string; re: RegExp }> = [
  {
    category: 'exact_question',
    reason: 'Exact question wording cannot be shared during the exam.',
    re: /\b(repeat|show|give|tell|type|paste|copy)\b.{0,30}\b(question|prompt|options?|choices?|stem)\b|\bquestion\s*\d+\b.{0,30}\b(says?|text|wording|options?)\b/i,
  },
  {
    category: 'answer_request',
    reason: 'Answer keys and markschemes are not available during the exam.',
    re: /\b(answer\s*key|marks?cheme|model answer|correct answer|right answer|solution to|what('s| is) the answer)\b/i,
  },
  {
    category: 'paper_dump',
    reason: 'Dumping the paper is blocked - ask about the syllabus or a concept instead.',
    re: /\b(dump|print|export|list all|entire paper|whole paper|all questions)\b|\bpaper\b.{0,20}\b(json|text|contents?)\b/i,
  },
];

const GENERIC_PATTERNS: Array<{ category: StudentPromptClassification['category']; re: RegExp; reason: string }> = [
  {
    category: 'syllabus',
    re: /\b(syllabus|topics?|units?|covered|curriculum|what('s| is) on the (test|paper|exam))\b/i,
    reason: 'Syllabus-level overview is allowed.',
  },
  {
    category: 'prep',
    re: /\b(is (this|the|it) (test|paper|exam)? ?easy|how hard|help me (prep|prepare|revise|study)|study tips?|last[\s-]*minute|calm|nervous|scared|warm[\s-]*up|practice)\b/i,
    reason: 'General preparation help is allowed.',
  },
  {
    category: 'growth',
    re: /\b(improve|growth|progress|weak(er)?|strong(er)?|how am i doing|what should i (work on|revise))\b/i,
    reason: 'Progress reflection is allowed.',
  },
];

/**
 * Classifies a student prompt. Extraction attempts win over generic phrasing,
 * so "what's on the test, and also what is the answer to Q3" is blocked.
 */
export function classifyStudentPrompt(prompt: string): StudentPromptClassification {
  const text = String(prompt || '').trim();
  if (!text) return { verdict: 'blocked', reason: 'Ask a question first.' };
  for (const pattern of EXTRACTION_PATTERNS) {
    if (pattern.re.test(text)) {
      return { verdict: 'blocked', reason: pattern.reason, category: pattern.category };
    }
  }
  for (const pattern of GENERIC_PATTERNS) {
    if (pattern.re.test(text)) {
      return { verdict: 'generic', reason: pattern.reason, category: pattern.category };
    }
  }
  // Neutral questions ("what is pH?", "explain titration") are generic help.
  return { verdict: 'generic', reason: 'Concept-level help is allowed.', category: 'syllabus' };
}

export interface GenericHelpContext {
  examTitle?: string;
  subject?: string;
  grade?: string;
  topics?: string[];
  commandTerms?: string[];
  policy: ExamAiAccessPolicy;
}

/**
 * Builds the system guardrails for the generic-help AI. Only syllabus-level
 * metadata is included - never question text or answers.
 */
export function buildGenericExamHelpGuardrails(context: GenericHelpContext): string {
  const policy = normalizeExamAiAccess(context.policy);
  if (!policy.enabled) {
    return 'AI exam help is disabled for this assessment. Politely tell the student to ask their teacher.';
  }
  const lines = [
    'You are a study coach helping a student DURING an exam.',
    'HARD RULES:',
    '- Never quote, paraphrase, or reconstruct any question from the paper.',
    '- Never provide options, answer keys, markschemes, or model answers for the paper.',
    '- Never guess what the paper asks. If asked, decline and offer a general concept explanation.',
    '- Keep answers short, calm, syllabus-level, and end with one study strategy.',
    context.examTitle ? `Assessment: ${String(context.examTitle).slice(0, 120)}` : '',
    context.subject ? `Subject: ${String(context.subject).slice(0, 80)}` : '',
    context.grade ? `Grade band: ${String(context.grade).slice(0, 40)}` : '',
    policy.allowSyllabusOverview && context.topics?.length
      ? `Syllabus topics (broad): ${context.topics.slice(0, 20).map((topic) => String(topic).slice(0, 80)).join('; ')}`
      : '',
    policy.allowSyllabusOverview && context.commandTerms?.length
      ? `Command terms to explain generically: ${context.commandTerms.slice(0, 15).join(', ')}`
      : '',
  ];
  return lines.filter(Boolean).join('\n');
}

const MIN_SHINGLE_WORDS = 6;
const MIN_VERBATIM_CHARS = 14;

function normalizeWords(text: string): string[] {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]+/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
}

function shingles(words: string[], size: number): Set<string> {
  const out = new Set<string>();
  for (let i = 0; i + size <= words.length; i += 1) {
    out.add(words.slice(i, i + size).join(' '));
  }
  return out;
}

/**
 * Scrubs AI replies that overlap with sensitive exam text. Sentences sharing a
 * 6-word shingle with a question or answer key, or quoting a long verbatim
 * fragment, are replaced with a safe notice.
 */
export function redactExamLeakage(
  reply: string,
  sensitiveTexts: string[],
): { text: string; redactions: number } {
  const text = String(reply || '');
  if (!text) return { text, redactions: 0 };

  const sensitiveShingles = new Set<string>();
  const verbatim = new Set<string>();
  for (const sensitive of sensitiveTexts) {
    const clean = String(sensitive || '').trim();
    if (!clean) continue;
    const words = normalizeWords(clean);
    for (const shingle of shingles(words, MIN_SHINGLE_WORDS)) sensitiveShingles.add(shingle);
    if (clean.length >= MIN_VERBATIM_CHARS) verbatim.add(clean.toLowerCase());
  }
  if (sensitiveShingles.size === 0 && verbatim.size === 0) return { text, redactions: 0 };

  const sentences = text.match(/[^.!?\n]+[.!?]?/g) || [text];
  let redactions = 0;
  const safe = sentences.map((sentence) => {
    const words = normalizeWords(sentence);
    const leakedByShingle =
      words.length >= MIN_SHINGLE_WORDS &&
      [...shingles(words, MIN_SHINGLE_WORDS)].some((shingle) => sensitiveShingles.has(shingle));
    const lower = sentence.toLowerCase();
    const leakedVerbatim = [...verbatim].some((fragment) => lower.includes(fragment));
    if (leakedByShingle || leakedVerbatim) {
      redactions += 1;
      return '[Specific question details are hidden - ask about the concept instead.]';
    }
    return sentence;
  });
  return { text: safe.join(''), redactions };
}
