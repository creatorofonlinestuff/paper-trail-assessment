/**
 * Mark-to-depth and mark-to-word-count proportionality engine.
 *
 * One source of truth for the cognitive calibration used by the paper builder,
 * the AI prompt contract and the pre-render linter:
 *
 *   1–2 marks   recall / identify / calculate   15–45 words, 1 atomic step
 *   3–4 marks   outline / explain / derive      60–120 words, claim + mechanism
 *   6–8 marks   analyse / compare / evaluate    180–320 words, competing views
 *   10–20 marks extended / criterion-graded    400–800+ words, full rubric
 *
 * The linter never silently changes a paper: `autoRebalanceMarks` returns an
 * explicit change list the teacher can accept with one click.
 */

export type MarkTierId = 'recall' | 'explain' | 'analyse' | 'extended';

export interface MarkTier {
  id: MarkTierId;
  label: string;
  marksMin: number;
  marksMax: number;
  wordMin: number;
  wordMax: number;
  rubricStepsMin: number;
  rubricStepsMax: number;
  commandTerms: string[];
  depth: string;
}

export const MARK_TIERS: MarkTier[] = [
  {
    id: 'recall',
    label: 'Recall / Identify / Calculate',
    marksMin: 1,
    marksMax: 2,
    wordMin: 15,
    wordMax: 45,
    rubricStepsMin: 1,
    rubricStepsMax: 2,
    commandTerms: ['state', 'define', 'identify', 'name', 'list', 'give', 'calculate', 'determine', 'label', 'true_false'],
    depth: 'One atomic fact or a single calculation step.',
  },
  {
    id: 'explain',
    label: 'Outline / Explain / Derive',
    marksMin: 3,
    marksMax: 4,
    wordMin: 60,
    wordMax: 120,
    rubricStepsMin: 2,
    rubricStepsMax: 4,
    commandTerms: ['outline', 'describe', 'explain', 'derive', 'calculate', 'compare', 'suggest', 'distinguish'],
    depth: 'Claim + mechanism + evidence or unit check.',
  },
  {
    id: 'analyse',
    label: 'Analyse / Compare & Contrast / Evaluate',
    marksMin: 6,
    marksMax: 8,
    wordMin: 180,
    wordMax: 320,
    rubricStepsMin: 4,
    rubricStepsMax: 6,
    commandTerms: ['analyse', 'analyze', 'compare', 'contrast', 'evaluate', 'discuss', 'justify', 'examine', 'assess'],
    depth: 'Multi-paragraph argument with citations, competing perspectives and synthesis.',
  },
  {
    id: 'extended',
    label: 'Extended Response / Criterion-Graded',
    marksMin: 10,
    marksMax: 20,
    wordMin: 400,
    wordMax: 800,
    rubricStepsMin: 6,
    rubricStepsMax: 12,
    commandTerms: ['evaluate', 'discuss', 'justify', 'synthesise', 'synthesize', 'to_what_extent', 'critique', 'essay'],
    depth: 'Full multi-criterion rubric; never a disguised short answer.',
  },
];

const EXTENDED_TYPES = new Set(['extended', 'extended_essay', 'essay', 'criterion_graded', 'criterion-graded', 'proof', 'derivation']);
const SHORT_TYPES = new Set(['mcq', 'multiple_choice', 'true_false', 'true_false_justify', 'short', 'short_response']);

export interface QuestionBudgetInput {
  id: string;
  label?: string;
  marks: number;
  questionType?: string;
  commandTerm?: string;
  expectedWords?: number | { min?: number; max?: number };
  rubricSteps?: number;
  hasJustification?: boolean;
  /** For compare & contrast items: marks split by source. */
  marksBySource?: { listening?: number; reading?: number };
  parts?: Array<{ marks?: number; source?: string }>;
}

export interface BudgetIssue {
  code:
    | 'invalid_marks'
    | 'marks_out_of_band'
    | 'word_count_out_of_band'
    | 'rubric_depth_mismatch'
    | 'command_term_out_of_band'
    | 'extended_type_underweight'
    | 'mcq_overweight'
    | 'compare_contrast_split'
    | 'true_false_needs_justification'
    | 'marks_in_transition_gap';
  severity: 'error' | 'warning';
  questionId: string;
  message: string;
  suggestion?: string;
}

export interface BudgetReport {
  ok: boolean;
  issues: BudgetIssue[];
  tiers: Record<string, MarkTier>;
  errors: number;
  warnings: number;
}

export function normalizeCommandTerm(term?: string): string {
  return String(term || '')
    .toLowerCase()
    .trim()
    .replace(/[\s-]+/g, '_');
}

export function tierForMarks(marks: number): MarkTier {
  const value = Math.max(1, Math.round(Number(marks) || 1));
  const exact = MARK_TIERS.find((tier) => value >= tier.marksMin && value <= tier.marksMax);
  if (exact) return exact;
  let best = MARK_TIERS[0];
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const tier of MARK_TIERS) {
    const distance = value < tier.marksMin ? tier.marksMin - value : value - tier.marksMax;
    if (distance < bestDistance) {
      best = tier;
      bestDistance = distance;
    }
  }
  return best;
}

export function expectedWordEnvelope(marks: number): { min: number; max: number } {
  const tier = tierForMarks(marks);
  return { min: tier.wordMin, max: tier.wordMax };
}

function wordRange(question: QuestionBudgetInput): { min: number; max: number } | null {
  const expected = question.expectedWords;
  if (expected == null) return null;
  if (typeof expected === 'number') return { min: Math.round(expected * 0.8), max: Math.round(expected * 1.2) };
  const min = Number(expected.min);
  const max = Number(expected.max);
  if (!Number.isFinite(min) && !Number.isFinite(max)) return null;
  return {
    min: Number.isFinite(min) ? min : Math.max(0, (Number(max) || 0) * 0.8),
    max: Number.isFinite(max) ? max : (Number(min) || 0) * 1.2,
  };
}

export function validateMarkBudget(questions: QuestionBudgetInput[]): BudgetReport {
  const issues: BudgetIssue[] = [];
  const tiers: Record<string, MarkTier> = {};

  for (const question of questions || []) {
    const id = String(question.id || 'question');
    const rawMarks = Number(question.marks);
    if (!Number.isFinite(rawMarks) || rawMarks <= 0) {
      issues.push({ code: 'invalid_marks', severity: 'error', questionId: id, message: 'A question needs at least 1 mark.' });
      continue;
    }
    if (!Number.isInteger(rawMarks)) {
      issues.push({
        code: 'invalid_marks',
        severity: 'error',
        questionId: id,
        message: `Marks must be whole numbers (got ${rawMarks}).`,
        suggestion: `Round to ${Math.round(rawMarks)}.`,
      });
    }
    if (rawMarks > 20) {
      issues.push({
        code: 'marks_out_of_band',
        severity: 'error',
        questionId: id,
        message: `${rawMarks} marks exceeds the 20-mark extended-response ceiling; split it into parts.`,
      });
    }

    const marks = Math.max(1, Math.round(rawMarks));
    const tier = tierForMarks(marks);
    tiers[id] = tier;

    const insideAnyBand = MARK_TIERS.some((item) => marks >= item.marksMin && marks <= item.marksMax);
    if (!insideAnyBand) {
      issues.push({
        code: 'marks_in_transition_gap',
        severity: 'warning',
        questionId: id,
        message: `${marks} marks sits between calibration bands.`,
        suggestion: `Use ${tier.marksMax} marks (${tier.label}) or ${tier.marksMax + 1} marks to enter the next band.`,
      });
    }

    const type = normalizeCommandTerm(question.questionType);
    const command = normalizeCommandTerm(question.commandTerm);

    if (EXTENDED_TYPES.has(type) && marks < 10) {
      issues.push({
        code: 'extended_type_underweight',
        severity: 'error',
        questionId: id,
        message: `An extended/criterion-graded response cannot carry ${marks} marks.`,
        suggestion: 'Raise it to at least 10 marks or change the question type to short response.',
      });
    }
    if (SHORT_TYPES.has(type) && marks >= 6) {
      issues.push({
        code: 'mcq_overweight',
        severity: 'warning',
        questionId: id,
          message: `A ${type.replace(/_/g, ' ')} item carrying ${marks} marks usually hides an unwritten rubric.`,
        suggestion: 'Split it into parts or convert it to a structured multi-part question.',
      });
    }

    const words = wordRange(question);
    if (words) {
      const tolerance = 0.15;
      const tooLong = words.max > tier.wordMax * (1 + tolerance);
      const tooShort = words.min < tier.wordMin * (1 - tolerance);
      if (tooLong || tooShort) {
        issues.push({
          code: 'word_count_out_of_band',
          severity: 'error',
          questionId: id,
          message: `${words.min}–${words.max} words contradicts ${marks} marks (${tier.label} expects ${tier.wordMin}–${tier.wordMax}).`,
          suggestion: `Either rebalance the marks to ${suggestMarksForWords(words)} or tighten the word target to ${tier.wordMin}–${tier.wordMax}.`,
        });
      }
    }

    if (question.rubricSteps != null) {
      const steps = Math.round(Number(question.rubricSteps));
      if (steps < tier.rubricStepsMin) {
        issues.push({
          code: 'rubric_depth_mismatch',
          severity: 'warning',
          questionId: id,
          message: `${steps} rubric step(s) is thin for ${marks} marks (expected ${tier.rubricStepsMin}–${tier.rubricStepsMax}).`,
          suggestion: 'Add the missing mechanism/evidence steps or reduce the marks.',
        });
      } else if (steps > tier.rubricStepsMax + 2) {
        issues.push({
          code: 'rubric_depth_mismatch',
          severity: 'warning',
          questionId: id,
          message: `${steps} rubric steps over-fragments ${marks} marks.`,
          suggestion: 'Merge steps that test the same idea.',
        });
      }
    }

    if (command) {
      const expectedTier = MARK_TIERS.find((item) => item.commandTerms.includes(command)) || null;
      const order = (tierId: MarkTierId) => MARK_TIERS.findIndex((item) => item.id === tierId);
      if (expectedTier && order(expectedTier.id) > order(tier.id)) {
        issues.push({
          code: 'command_term_out_of_band',
          severity: 'error',
          questionId: id,
          message: `"${command}" demands ${expectedTier.label} depth but the item is only ${marks} marks.`,
          suggestion: `Raise it to at least ${expectedTier.marksMin} marks or lower the command term.`,
        });
      } else if (expectedTier && order(expectedTier.id) < order(tier.id) && marks >= 6) {
        issues.push({
          code: 'command_term_out_of_band',
          severity: 'warning',
          questionId: id,
          message: `"${command}" under-asks for ${marks} marks.`,
          suggestion: `Use a ${tier.commandTerms.slice(0, 2).join(' / ')} command term.`,
        });
      }
    }

    const compareContrast =
      type.includes('compare') ||
      command === 'compare' ||
      command === 'contrast' ||
      command === 'compare_and_contrast';
    if (compareContrast && marks === 4) {
      const split = question.marksBySource || deriveSourceSplit(question.parts);
      if (!split) {
        issues.push({
          code: 'compare_contrast_split',
          severity: 'warning',
          questionId: id,
          message: 'A 4-mark compare & contrast item must declare its source split.',
          suggestion: 'Use 2 marks for listening and 2 marks for reading.',
        });
      } else if (Number(split.listening) !== 2 || Number(split.reading) !== 2) {
        issues.push({
          code: 'compare_contrast_split',
          severity: 'error',
          questionId: id,
          message: `4-mark compare & contrast must be 2 marks listening + 2 marks reading (got ${Number(split.listening) || 0} + ${Number(split.reading) || 0}).`,
          suggestion: 'Rebalance the parts to 2 + 2.',
        });
      }
    }

    const trueFalse = type.includes('true_false') || type === 'vrai_faux' || command === 'true_false';
    if (trueFalse && question.hasJustification !== true) {
      issues.push({
        code: 'true_false_needs_justification',
        severity: 'error',
        questionId: id,
        message: 'Vrai/Faux (true/false) always needs a justification, even at 1 mark.',
        suggestion: 'Add "Justify your choice" and a justification rubric line.',
      });
    }
  }

  const errors = issues.filter((issue) => issue.severity === 'error').length;
  const warnings = issues.filter((issue) => issue.severity === 'warning').length;
  return { ok: errors === 0, issues, tiers, errors, warnings };
}

function deriveSourceSplit(parts?: Array<{ marks?: number; source?: string }>): { listening: number; reading: number } | null {
  if (!parts?.length) return null;
  let listening = 0;
  let reading = 0;
  let found = false;
  for (const part of parts) {
    const source = normalizeCommandTerm(part.source);
    if (source.includes('listen')) {
      listening += Number(part.marks) || 0;
      found = true;
    } else if (source.includes('read') || source.includes('text')) {
      reading += Number(part.marks) || 0;
      found = true;
    }
  }
  return found ? { listening, reading } : null;
}

function suggestMarksForWords(words: { min: number; max: number }): number {
  const target = (words.min + words.max) / 2;
  const tier =
    MARK_TIERS.find((item) => target >= item.wordMin && target <= item.wordMax) ||
    tierForMarks(Math.round(target / 40));
  if (target > tier.wordMax) return tier.marksMax;
  if (target < tier.wordMin) return tier.marksMin;
  return Math.max(tier.marksMin, Math.min(tier.marksMax, Math.ceil((target / tier.wordMax) * tier.marksMax)));
}

export interface RebalanceChange {
  questionId: string;
  fromMarks: number;
  toMarks: number;
  reason: string;
}

/**
 * One-click calibration. Idempotent and conservative: it only changes marks
 * that provably contradict the word envelope, the extended type or the command
 * term, and reports every change for teacher review.
 */
export function autoRebalanceMarks(questions: QuestionBudgetInput[]): {
  questions: QuestionBudgetInput[];
  changes: RebalanceChange[];
} {
  const changes: RebalanceChange[] = [];
  const next = (questions || []).map((question) => {
    const original = Math.max(1, Math.round(Number(question.marks) || 1));
    let marks = original;
    let reason = '';
    const type = normalizeCommandTerm(question.questionType);
    const command = normalizeCommandTerm(question.commandTerm);

    if (EXTENDED_TYPES.has(type) && marks < 10) {
      marks = 10;
      reason = 'Extended responses start at 10 marks.';
    }

    const words = wordRange(question);
    if (words) {
      const suggested = Math.max(1, Math.min(20, suggestMarksForWords(words)));
      const tier = tierForMarks(marks);
      const mismatch = words.max > tier.wordMax * 1.15 || words.min < tier.wordMin * 0.85;
      if (mismatch && suggested !== marks) {
        marks = suggested;
        reason = `${words.min}–${words.max} words maps to ${suggested} marks.`;
      }
    }

    const commandTier = MARK_TIERS.find((tier) => tier.commandTerms.includes(command));
    if (commandTier && marks < commandTier.marksMin) {
      marks = commandTier.marksMin;
      reason = `"${command}" needs at least ${commandTier.marksMin} marks.`;
    }

    marks = Math.max(1, Math.min(20, Math.round(marks)));
    if (marks !== original) {
      changes.push({ questionId: question.id, fromMarks: original, toMarks: marks, reason });
      return { ...question, marks };
    }
    return question;
  });
  return { questions: next, changes };
}

/** Mark allocation the AI prompt contract must copy verbatim. */
export function markCalibrationContract(): string {
  return MARK_TIERS.map(
    (tier) =>
      `- ${tier.marksMin}–${tier.marksMax} marks (${tier.label}): ${tier.wordMin}–${tier.wordMax} words, ${tier.rubricStepsMin}–${tier.rubricStepsMax} rubric steps. ${tier.depth}`,
  ).join('\n');
}

const KNOWN_COMMAND_TERMS = Array.from(new Set(MARK_TIERS.flatMap((tier) => tier.commandTerms)))
  .map((term) => term.replace(/_/g, ' '))
  .sort((a, b) => b.length - a.length);

/**
 * Reads the command term a stem actually asks for. When the stem is silent the
 * first command term of the mark band is used, so the prompt never loses the
 * cognitive depth encoded by the marks.
 */
export function detectCommandTerm(text: string, marks?: number): string {
  const normalized = String(text || '')
    .toLowerCase()
    .replace(/[^a-z\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const fallback = marks ? tierForMarks(marks).commandTerms[0] : '';
  if (!normalized) return fallback;
  const head = ` ${normalized.split(' ').slice(0, 18).join(' ')} `;
  for (const term of KNOWN_COMMAND_TERMS) {
    if (head.includes(` ${term} `)) return term.replace(/\s+/g, '_');
  }
  return fallback;
}

/** The exact instructions an AI generator must follow for one mark weight. */
export function markAwareGenerationBrief(marks: number, commandTerm?: string): string {
  const safeMarks = Math.max(1, Math.min(20, Math.round(Number(marks) || 1)));
  const tier = tierForMarks(safeMarks);
  const command = normalizeCommandTerm(commandTerm) || detectCommandTerm('', safeMarks) || tier.commandTerms[0];
  return [
    `MARK-AWARE CONTRACT: this item carries exactly ${safeMarks} mark${safeMarks === 1 ? '' : 's'} (${tier.label}).`,
    `Cognitive depth: ${tier.depth}`,
    `Command term to use: "${command.replace(/_/g, ' ')}".`,
    `Expected response length: ${tier.wordMin}–${tier.wordMax} words; rubric steps: ${tier.rubricStepsMin}–${tier.rubricStepsMax}.`,
    'Every rubric line must name its mark value and kind (M1 method, A1 accuracy, R1 reasoning), and the rubric must total exactly the declared marks.',
    'Full calibration bands:',
    markCalibrationContract(),
  ].join('\n');
}
