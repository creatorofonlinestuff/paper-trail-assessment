/**
 * Strict sub-part and question mark caps.
 *
 * A rendered item may never exceed 4 marks per sub-part or 8 marks per question
 * (12 for a scaffolded Criterion B investigation). Oversized questions are
 * reorganized - never silently truncated - into several capped questions that
 * preserve every scaffold step and the original mark total.
 */

export const MAX_SUBPART_MARKS = 4;
export const MAX_QUESTION_MARKS = 8;
export const MAX_CRITERION_B_MARKS = 12;

export interface CappedSubPart {
  label: string;
  commandTerm?: string;
  prompt: string;
  marks: number;
  markscheme?: string;
}

export interface CappedQuestion {
  id: string;
  section: string;
  criterion?: 'A' | 'B' | 'C' | 'D';
  stimulus?: string;
  stem: string;
  subParts: CappedSubPart[];
  totalMarks: number;
}

export interface CapIssue {
  severity: 'error' | 'warning';
  code: string;
  questionId: string;
  message: string;
}

export interface CapReport {
  questions: CappedQuestion[];
  issues: CapIssue[];
  requestedMarks: number;
  allocatedMarks: number;
  overSubpartCap: number;
  overQuestionCap: number;
}

export interface CapOptions {
  maxSubPartMarks?: number;
  maxQuestionMarks?: number;
  maxCriterionBMarks?: number;
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

function safeMarks(value: unknown): number {
  const marks = Math.round(Number(value));
  return Number.isFinite(marks) ? Math.max(1, marks) : 1;
}

/** (a) ... (z), (aa), (ab) ... - deterministic and collision-free. */
export function subPartLabel(index: number): string {
  let value = Math.max(0, Math.floor(index));
  let label = '';
  do {
    label = String.fromCharCode(97 + (value % 26)) + label;
    value = Math.floor(value / 26) - 1;
  } while (value >= 0);
  return `(${label})`;
}

export function isCriterionBQuestion(question: Pick<CappedQuestion, 'criterion' | 'section'>): boolean {
  return question.criterion === 'B' || /criterion\s*b|investigation|exploration/i.test(question.section);
}

export function questionMarkCap(
  question: Pick<CappedQuestion, 'criterion' | 'section'>,
  options: CapOptions = {},
): number {
  const base = options.maxQuestionMarks ?? MAX_QUESTION_MARKS;
  return isCriterionBQuestion(question) ? options.maxCriterionBMarks ?? MAX_CRITERION_B_MARKS : base;
}

/**
 * Splits one oversized sub-part into <=4-mark scaffold steps. The first step
 * keeps the original prompt; later steps explicitly build on the previous one.
 */
export function splitSubPart(part: CappedSubPart, maxMarks = MAX_SUBPART_MARKS): CappedSubPart[] {
  const marks = safeMarks(part.marks);
  if (marks <= maxMarks) return [{ ...part, marks }];
  const chunks: CappedSubPart[] = [];
  let remaining = marks;
  let step = 0;
  while (remaining > 0) {
    const chunk = Math.min(maxMarks, remaining);
    chunks.push({
      ...part,
      prompt:
        step === 0
          ? part.prompt
          : `Using your previous result, complete step ${step + 1} of the working.${
              part.prompt ? ` (Continues: ${part.prompt.slice(0, 120)})` : ''
            }`,
      markscheme: part.markscheme,
      marks: chunk,
    });
    remaining -= chunk;
    step += 1;
  }
  return chunks;
}

/**
 * Enforces every cap and returns a valid paper. Marks are conserved: an
 * oversized question becomes several questions rather than losing marks.
 */
export function enforcePaperMarkCaps(questions: CappedQuestion[], options: CapOptions = {}): CapReport {
  const issues: CapIssue[] = [];
  let requestedMarks = 0;
  let overSubpartCap = 0;
  let overQuestionCap = 0;
  const output: CappedQuestion[] = [];

  for (const question of questions || []) {
    const sourceParts = Array.isArray(question.subParts) && question.subParts.length
      ? question.subParts
      : [{ label: '(a)', prompt: question.stem, marks: question.totalMarks || 1 }];
    const requested = sourceParts.reduce((sum, part) => sum + safeMarks(part.marks), 0);
    requestedMarks += requested;
    if (sourceParts.some((part) => safeMarks(part.marks) > (options.maxSubPartMarks ?? MAX_SUBPART_MARKS))) {
      overSubpartCap += 1;
    }
    const cap = questionMarkCap(question, options);
    if (requested > cap) overQuestionCap += 1;

    const split = sourceParts.flatMap((part) => splitSubPart(part, options.maxSubPartMarks ?? MAX_SUBPART_MARKS));
    const groups: CappedSubPart[][] = [];
    let current: CappedSubPart[] = [];
    let currentMarks = 0;
    for (const part of split) {
      if (current.length && currentMarks + part.marks > cap) {
        groups.push(current);
        current = [];
        currentMarks = 0;
      }
      current.push(part);
      currentMarks += part.marks;
    }
    if (current.length) groups.push(current);

    groups.forEach((group, groupIndex) => {
      const subParts = group.map((part, partIndex) => ({ ...part, label: subPartLabel(partIndex) }));
      output.push({
        ...question,
        id: groups.length > 1 ? `${question.id}-${groupIndex + 1}` : question.id,
        subParts,
        totalMarks: subParts.reduce((sum, part) => sum + part.marks, 0),
      });
    });

    if (groups.length > 1) {
      issues.push({
        severity: 'warning',
        code: 'question_split',
        questionId: question.id,
        message: `A ${requested}-mark question exceeded the ${cap}-mark cap and was split into ${groups.length} questions.`,
      });
    }
  }

  const allocatedMarks = output.reduce((sum, question) => sum + question.totalMarks, 0);
  if (allocatedMarks !== requestedMarks) {
    issues.push({
      severity: 'error',
      code: 'marks_not_conserved',
      questionId: 'paper',
      message: `The cap pass changed the paper total from ${requestedMarks} to ${allocatedMarks}.`,
    });
  }

  return { questions: output, issues, requestedMarks, allocatedMarks, overSubpartCap, overQuestionCap };
}

/**
 * Reconciles a capped paper to an exact target budget without violating any
 * cap. Returns `feasible: false` when the target is outside the reachable range
 * instead of looping forever.
 */
export function reconcilePaperBudget(
  questions: CappedQuestion[],
  targetBudget = 100,
  options: CapOptions = {},
): CapReport & { feasible: boolean; target: number; capacity: number } {
  const capped = enforcePaperMarkCaps(questions, options);
  const target = Math.max(1, Math.round(targetBudget));
  const next = capped.questions.map((question) => ({
    ...question,
    subParts: question.subParts.map((part) => ({ ...part })),
  }));

  const capacity = next.reduce(
    (sum, question) => sum + questionMarkCap(question, options),
    0,
  );
  let total = next.reduce((sum, question) => sum + question.totalMarks, 0);

  while (total > target) {
    let trimmed = false;
    for (let index = next.length - 1; index >= 0 && total > target; index -= 1) {
      const question = next[index];
      for (let part = question.subParts.length - 1; part >= 0 && total > target; part -= 1) {
        if (question.subParts[part].marks > 1) {
          question.subParts[part].marks -= 1;
          question.totalMarks -= 1;
          total -= 1;
          trimmed = true;
        }
      }
    }
    if (!trimmed) break;
  }

  while (total < target) {
    let added = false;
    for (const question of next) {
      if (total >= target) break;
      const cap = questionMarkCap(question, options);
      for (const part of question.subParts) {
        if (total >= target) break;
        if (question.totalMarks >= cap) break;
        if (part.marks >= (options.maxSubPartMarks ?? MAX_SUBPART_MARKS)) continue;
        part.marks += 1;
        question.totalMarks += 1;
        total += 1;
        added = true;
      }
    }
    if (!added) break;
  }

  const feasible = total === target;
  const issues = [...capped.issues];
  if (!feasible) {
    issues.push({
      severity: 'error',
      code: 'budget_infeasible',
      questionId: 'paper',
      message:
        total < target
          ? `Only ${capacity} marks fit under the caps, so the ${target}-mark target cannot be reached without adding questions.`
          : `The paper still carries ${total} marks after trimming to 1 mark per sub-part; remove or merge sub-parts to reach ${target}.`,
    });
  }

  return {
    ...capped,
    questions: next,
    issues,
    allocatedMarks: total,
    feasible,
    target,
    capacity,
  };
}

export interface MarkTagAudit {
  ok: boolean;
  tags: string[];
  sum: number;
  expected: number;
}

/** Every sub-part prints its own `[n]` tag and the tags equal the question total. */
export function auditMarkTags(question: CappedQuestion): MarkTagAudit {
  const tags = question.subParts.map((part) => `${part.label} [${part.marks}]`);
  const sum = question.subParts.reduce((total, part) => total + part.marks, 0);
  return { ok: sum === question.totalMarks && question.subParts.every((part) => part.marks >= 1), tags, sum, expected: question.totalMarks };
}
