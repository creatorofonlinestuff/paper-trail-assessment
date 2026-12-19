/**
 * Who may see a paper.
 *
 * - The backend ALWAYS sees the full paper: it must serve, grade, audit and
 *   return it. This is not configurable.
 * - The student-facing AI coach is teacher-controlled and defaults to
 *   objectives-only. Even with full access, answer keys stay withheld unless
 *   the teacher explicitly allows them, and other students' responses are
 *   never included.
 */

export type CoachPaperAccess = 'full' | 'objectives_only' | 'none';

export interface PaperAiAccessPolicy {
  coachAccess: CoachPaperAccess;
  allowAnswerKeyToCoach: boolean;
  allowStimuliToCoach: boolean;
  allowRubricDescriptorsToCoach: boolean;
}

export const DEFAULT_PAPER_AI_ACCESS: PaperAiAccessPolicy = {
  coachAccess: 'objectives_only',
  allowAnswerKeyToCoach: false,
  allowStimuliToCoach: true,
  allowRubricDescriptorsToCoach: true,
};

export function normalizePaperAiAccess(raw: unknown): PaperAiAccessPolicy {
  const source = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const policy = { ...DEFAULT_PAPER_AI_ACCESS };
  if (source.coachAccess === 'full' || source.coachAccess === 'objectives_only' || source.coachAccess === 'none') {
    policy.coachAccess = source.coachAccess;
  }
  for (const key of ['allowAnswerKeyToCoach', 'allowStimuliToCoach', 'allowRubricDescriptorsToCoach'] as const) {
    if (typeof source[key] === 'boolean') policy[key] = source[key] as boolean;
  }
  // Answer keys are never available to the coach when access is off.
  if (policy.coachAccess === 'none') {
    policy.allowAnswerKeyToCoach = false;
    policy.allowStimuliToCoach = false;
    policy.allowRubricDescriptorsToCoach = false;
  }
  return policy;
}

export interface BackendPaperVisibility {
  canView: true;
  scope: 'full';
  note: string;
}

/** Documents the non-negotiable backend access. */
export function backendPaperVisibility(): BackendPaperVisibility {
  return {
    canView: true,
    scope: 'full',
    note: 'The backend serves, grades, audits and returns papers, so it always sees the full paper. Only the AI coach context is gated.',
  };
}

export interface CoachPaperInput {
  title?: string;
  subject?: string;
  grade?: string;
  topics?: string[];
  commandTerms?: string[];
  questions?: Array<{
    id: string;
    label?: string;
    type?: string;
    marks?: number;
    prompt?: string;
    options?: string[];
    stimulus?: string;
    answerKey?: string;
    competencyCodes?: string[];
  }>;
  rubricDescriptors?: Record<string, string>;
  otherStudentResponses?: unknown[];
  teacherPrivateNotes?: string;
}

export interface CoachQuestionContext {
  id: string;
  label?: string;
  type?: string;
  marks?: number;
  prompt?: string;
  options?: string[];
  stimulus?: string;
  answerKey?: string;
  competencyCodes?: string[];
}

export interface CoachPaperContext {
  title?: string;
  subject?: string;
  grade?: string;
  topics?: string[];
  commandTerms?: string[];
  questions: CoachQuestionContext[];
  rubricDescriptors?: Record<string, string>;
  questionCount: number;
  totalMarks: number;
  withheld: string[];
  access: CoachPaperAccess;
  notice: string;
}

/**
 * Builds the only paper context the coach may receive. It never mutates and
 * never includes fields the policy does not allow.
 */
export function buildCoachPaperContext(paper: CoachPaperInput, rawPolicy: unknown): CoachPaperContext {
  const policy = normalizePaperAiAccess(rawPolicy);
  const questions = Array.isArray(paper?.questions) ? paper.questions : [];
  const totalMarks = questions.reduce((sum, question) => sum + Number(question.marks || 0), 0);
  const withheld = new Set<string>();

  if (policy.coachAccess === 'none') {
    withheld.add('questions');
    withheld.add('answerKeys');
    withheld.add('stimuli');
    withheld.add('rubricDescriptors');
    return {
      title: paper?.title,
      subject: paper?.subject,
      grade: paper?.grade,
      topics: paper?.topics,
      commandTerms: paper?.commandTerms,
      questions: [],
      questionCount: questions.length,
      totalMarks,
      withheld: [...withheld],
      access: policy.coachAccess,
      notice: 'The AI coach is not allowed to see this paper. It can still explain general concepts.',
    };
  }

  const includePrompt = policy.coachAccess === 'full';
  if (!includePrompt) withheld.add('questionPrompts');
  if (!policy.allowStimuliToCoach) withheld.add('stimuli');
  if (!policy.allowAnswerKeyToCoach) withheld.add('answerKeys');
  if (!policy.allowRubricDescriptorsToCoach) withheld.add('rubricDescriptors');
  withheld.add('otherStudentResponses');
  if (paper?.teacherPrivateNotes) withheld.add('teacherPrivateNotes');

  const coachQuestions: CoachQuestionContext[] = questions.map((question) => {
    const base: CoachQuestionContext = {
      id: String(question.id),
      label: question.label,
      type: question.type,
      marks: Number(question.marks || 0),
      competencyCodes: question.competencyCodes,
    };
    if (includePrompt) {
      base.prompt = question.prompt;
      base.options = question.options;
      if (policy.allowStimuliToCoach) base.stimulus = question.stimulus;
      if (policy.allowAnswerKeyToCoach) base.answerKey = question.answerKey;
    }
    return base;
  });

  return {
    title: paper?.title,
    subject: paper?.subject,
    grade: paper?.grade,
    topics: paper?.topics,
    commandTerms: paper?.commandTerms,
    questions: coachQuestions,
    rubricDescriptors: policy.allowRubricDescriptorsToCoach ? paper?.rubricDescriptors : undefined,
    questionCount: questions.length,
    totalMarks,
    withheld: [...withheld],
    access: policy.coachAccess,
    notice:
      policy.coachAccess === 'full'
        ? 'The coach can see the paper content allowed by your teacher, but it must never reveal answer keys it was not given.'
        : 'The coach sees learning objectives, question types and marks only - not the question wording.',
  };
}

/** Prompt guardrails for any coach call that receives paper context. */
export function buildCoachPaperGuardrails(policy: unknown): string {
  const normalized = normalizePaperAiAccess(policy);
  const rules = [
    'You are the Papertrail study coach.',
    'The backend always has the authoritative paper; you only see the context passed in this request.',
    'Never invent, guess or reconstruct question wording, options, answer keys or markschemes that were not provided.',
    'If the student asks for withheld content, say the teacher has not shared it and offer a general concept explanation.',
    'Never mention other students, their answers or any private teacher notes.',
  ];
  if (normalized.coachAccess === 'none') {
    rules.push('You have NO access to the paper in this session. Only discuss general syllabus concepts.');
  } else if (normalized.coachAccess === 'objectives_only') {
    rules.push('You may reference objectives, topics, question types and mark totals, but not exact question text.');
  }
  return rules.join('\n');
}
