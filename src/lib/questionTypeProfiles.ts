/**
 * Teacher-facing question type profiles.
 *
 * Each type owns the defaults the builder applies when a teacher switches an
 * item: calibrated mark floor, word-count envelope, rubric seed and answer-box
 * format. The mark budget validator consumes the same envelope, so the UI and
 * the linter can never disagree.
 */

import type { DynamicQuestionType } from './subjectHierarchy.ts';

export interface QuestionTypeProfile {
  type: DynamicQuestionType;
  label: string;
  short: string;
  marksHint: number;
  wordMin: number;
  wordMax: number;
  rubricSteps: number;
  answerFormat: 'inline' | 'box' | 'multi-part' | 'source-grid' | 'criterion-table' | 'proof-lines';
  commandTerm: string;
  criteriaSeeds: string[];
}

export const QUESTION_TYPE_PROFILES: Record<string, QuestionTypeProfile> = {
  short: {
    type: 'short',
    label: 'Short Response',
    short: 'Short',
    marksHint: 2,
    wordMin: 15,
    wordMax: 45,
    rubricSteps: 2,
    answerFormat: 'inline',
    commandTerm: 'identify',
    criteriaSeeds: ['Accuracy', 'Support'],
  },
  long: {
    type: 'long',
    label: 'Long Answer',
    short: 'Long',
    marksHint: 6,
    wordMin: 180,
    wordMax: 320,
    rubricSteps: 4,
    answerFormat: 'box',
    commandTerm: 'analyse',
    criteriaSeeds: ['Knowledge', 'Analysis', 'Evidence'],
  },
  multiple_choice: {
    type: 'multiple_choice',
    label: 'MCQ',
    short: 'MCQ',
    marksHint: 1,
    wordMin: 0,
    wordMax: 15,
    rubricSteps: 1,
    answerFormat: 'inline',
    commandTerm: 'identify',
    criteriaSeeds: ['Correct option'],
  },
  multiple_select: {
    type: 'multiple_select',
    label: 'Multiple Select',
    short: 'Multi-select',
    marksHint: 2,
    wordMin: 0,
    wordMax: 20,
    rubricSteps: 1,
    answerFormat: 'inline',
    commandTerm: 'identify',
    criteriaSeeds: ['Correct set'],
  },
  true_false: {
    type: 'true_false',
    label: 'True / False (must justify)',
    short: 'T/F + justify',
    marksHint: 2,
    wordMin: 20,
    wordMax: 40,
    rubricSteps: 2,
    answerFormat: 'inline',
    commandTerm: 'justify',
    criteriaSeeds: ['Correct choice', 'Justification'],
  },
  numeric: {
    type: 'numeric',
    label: 'Numeric Answer',
    short: 'Numeric',
    marksHint: 2,
    wordMin: 0,
    wordMax: 20,
    rubricSteps: 1,
    answerFormat: 'inline',
    commandTerm: 'calculate',
    criteriaSeeds: ['Correct value'],
  },
  calculation_sci: {
    type: 'calculation_sci',
    label: 'Scientific Calculation',
    short: 'Sci calc',
    marksHint: 3,
    wordMin: 20,
    wordMax: 60,
    rubricSteps: 3,
    answerFormat: 'proof-lines',
    commandTerm: 'calculate',
    criteriaSeeds: ['Formula', 'Substitution', 'Units / sig figs'],
  },
  fill_blank: {
    type: 'fill_blank',
    label: 'Fill in the Blank',
    short: 'Blank',
    marksHint: 2,
    wordMin: 1,
    wordMax: 20,
    rubricSteps: 1,
    answerFormat: 'inline',
    commandTerm: 'identify',
    criteriaSeeds: ['Correct term'],
  },
  structured: {
    type: 'structured',
    label: 'Structured Multi-Part',
    short: 'Structured',
    marksHint: 4,
    wordMin: 60,
    wordMax: 120,
    rubricSteps: 3,
    answerFormat: 'multi-part',
    commandTerm: 'explain',
    criteriaSeeds: ['Part (a)', 'Part (b)', 'Part (c)'],
  },
  data_analysis: {
    type: 'data_analysis',
    label: 'Data / Source Analysis',
    short: 'Data analysis',
    marksHint: 6,
    wordMin: 180,
    wordMax: 320,
    rubricSteps: 4,
    answerFormat: 'source-grid',
    commandTerm: 'analyse',
    criteriaSeeds: ['Data extraction', 'Interpretation', 'Limitation'],
  },
  compare_contrast: {
    type: 'compare_contrast',
    label: 'Compare & Contrast',
    short: 'Compare',
    marksHint: 4,
    wordMin: 60,
    wordMax: 120,
    rubricSteps: 3,
    answerFormat: 'source-grid',
    commandTerm: 'compare',
    criteriaSeeds: ['Listening evidence (2)', 'Reading evidence (2)', 'Synthesis'],
  },
  extended: {
    type: 'extended',
    label: 'Extended Essay / Criterion-Graded',
    short: 'Extended',
    marksHint: 10,
    wordMin: 400,
    wordMax: 800,
    rubricSteps: 6,
    answerFormat: 'criterion-table',
    commandTerm: 'evaluate',
    criteriaSeeds: ['Criterion A', 'Criterion B', 'Criterion C', 'Criterion D'],
  },
  proof: {
    type: 'proof',
    label: 'Proof / Derivation',
    short: 'Proof',
    marksHint: 4,
    wordMin: 60,
    wordMax: 120,
    rubricSteps: 3,
    answerFormat: 'proof-lines',
    commandTerm: 'derive',
    criteriaSeeds: ['Setup', 'Valid steps', 'Conclusion'],
  },
};

export const QUESTION_TYPE_ORDER = Object.keys(QUESTION_TYPE_PROFILES);

export function profileForQuestionType(type?: string): QuestionTypeProfile | null {
  return QUESTION_TYPE_PROFILES[String(type || '')] || null;
}

export function wordEnvelopeForType(type?: string): { min: number; max: number } | null {
  const profile = profileForQuestionType(type);
  return profile ? { min: profile.wordMin, max: profile.wordMax } : null;
}

/**
 * Defaults applied on a type switch. Marks only ever move up to the profile
 * floor (a teacher who deliberately gave 8 marks to a short answer keeps them
 * until the budget linter flags it).
 */
export function defaultsForTypeSwitch(
  type: string,
  currentMarks: number,
): { marks: number; commandTerm: string; criteriaSeeds: string[]; wordEnvelope: { min: number; max: number } | null } {
  const profile = profileForQuestionType(type);
  if (!profile) {
    return { marks: Math.max(1, Number(currentMarks) || 1), commandTerm: '', criteriaSeeds: [], wordEnvelope: null };
  }
  return {
    marks: Math.max(Number(currentMarks) || 0, profile.marksHint),
    commandTerm: profile.commandTerm,
    criteriaSeeds: profile.criteriaSeeds,
    wordEnvelope: { min: profile.wordMin, max: profile.wordMax },
  };
}
