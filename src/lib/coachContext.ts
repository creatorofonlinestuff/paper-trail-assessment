/**
 * Server-side coach context.
 *
 * The coach should see the whole live paper as structured JSON, not whatever
 * snippet the client happened to put in localStorage. This module converts an
 * attempt bundle (already answer-key-stripped by the repository) into a compact,
 * privacy-safe context block.
 */

export interface CoachContextQuestion {
  label: string;
  type: string;
  marks: number;
  prompt: string;
  stimulus: string;
  options: string[];
  criterion: string;
  bloom: string;
  studentAnswer: string;
  flagged: boolean;
}

export interface CoachAssessmentContext {
  assessmentId: string;
  attemptId: string;
  title: string;
  subject: string;
  programme: string;
  instructions: string;
  totalMarks: number;
  questions: CoachContextQuestion[];
}

function text(value: unknown, max: number): string {
  return String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

export function buildCoachAssessmentContext(bundle: any): CoachAssessmentContext | null {
  if (!bundle || typeof bundle !== 'object') return null;
  const assessment = bundle.assessment || {};
  const attempt = bundle.attempt || {};
  const rawQuestions = Array.isArray(bundle.questions) ? bundle.questions : [];
  if (!rawQuestions.length) return null;
  const responseByQuestion = new Map<string, any>();
  for (const response of Array.isArray(bundle.responses) ? bundle.responses : []) {
    if (response?.question_id) responseByQuestion.set(String(response.question_id), response);
  }
  const questions: CoachContextQuestion[] = rawQuestions
    .filter((question: any) => question && String(question.prompt || '').trim())
    .slice(0, 120)
    .map((question: any) => {
      const response = responseByQuestion.get(String(question.id));
      return {
        label: text(question.label, 24) || 'Q',
        type: text(question.question_type, 40),
        marks: Math.max(0, Number(question.marks || 0) || 0),
        prompt: text(question.prompt, 2000),
        stimulus: text(question.source || question.stimulus_text, 2500),
        options: Array.isArray(question.options) ? question.options.slice(0, 8).map((option: unknown) => text(option, 240)) : [],
        criterion: text(question.criterion_label || question.criterion_name, 120),
        bloom: text(question.bloom_level, 40),
        studentAnswer: text(response?.answer ?? response?.answer_json, 1200),
        flagged: Boolean(response?.flagged),
      };
    });
  if (!questions.length) return null;
  return {
    assessmentId: text(assessment.id, 80),
    attemptId: text(attempt.id, 80),
    title: text(assessment.title, 160) || 'Assessment',
    subject: text(assessment.subject || assessment.subject_label, 120),
    programme: text(assessment.ib_programme, 80),
    instructions: text(assessment.instructions, 1500),
    totalMarks: questions.reduce((sum, question) => sum + question.marks, 0),
    questions,
  };
}

export function buildCoachContextBlock(context: CoachAssessmentContext | null): string {
  if (!context) return '';
  const header = [
    'LIVE ASSESSMENT CONTEXT (server-side JSON; the student is in this paper right now):',
    `Assessment: ${context.title} · ${context.subject || 'General'} · ${context.programme || 'General'}`,
    context.instructions ? `Instructions: ${context.instructions}` : '',
    'Use this context to answer about ANY question by label. Never reveal answer keys, never write the student a full model answer, and never mention another student.',
    `Questions (${context.questions.length}, ${context.totalMarks} marks total):`,
  ]
    .filter(Boolean)
    .join('\n');
  const body = JSON.stringify(
    context.questions.map((question) => ({
      label: question.label,
      type: question.type,
      marks: question.marks,
      prompt: question.prompt,
      stimulus: question.stimulus || undefined,
      options: question.options.length ? question.options : undefined,
      criterion: question.criterion || undefined,
      bloom: question.bloom || undefined,
      studentAnswer: question.studentAnswer || undefined,
      flagged: question.flagged || undefined,
    })),
  );
  return `${header}\n${body}`.slice(0, 30_000);
}
