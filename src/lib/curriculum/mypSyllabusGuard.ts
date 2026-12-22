/**
 * Board-scope and physical-realism guard for generated questions.
 *
 * IB MYP 4 Mathematics has a deliberately narrow syllabus. This module blocks
 * DP/CBSE-only tropes (point-to-line distance, logarithms/linearization,
 * calculus, complex numbers), catches decay models that go negative without
 * asking for the domain boundary, and checks that a Criterion B investigation
 * is a real scaffolded inquiry rather than a one-line "find the rule".
 */

export type GuardBoard = 'IB_MYP4' | 'IB_MYP5' | 'IB_DP' | 'CBSE';

export interface GuardViolation {
  code: string;
  message: string;
  severity: 'error' | 'warning';
}

export interface SyllabusGuardResult {
  valid: boolean;
  violations: GuardViolation[];
}

export const MYP4_ALLOWED_TOPICS = [
  'number, surds, standard form and bounds',
  'linear and quadratic functions',
  'sequences',
  'right-angled and non-right trigonometry',
  'coordinate geometry',
  'bivariate statistics',
  'probability',
] as const;

export const MYP4_EXCLUDED_TOPICS = [
  'point-to-line distance formulas',
  'logarithms and logarithmic linearization',
  'formal calculus limits, continuity, derivatives and integrals',
  'complex numbers',
] as const;

interface ScopeRule {
  pattern: RegExp;
  code: string;
  message: string;
}

const MYP4_FORBIDDEN: ScopeRule[] = [
  {
    pattern: /point[-\s]to[-\s]line|distance\s+from\s+(?:the\s+)?point[\s\S]{0,40}?\bto\s+(?:the\s+)?line\b|\|\s*Ax_?0\s*\+\s*By_?0\s*\+\s*C\s*\|/i,
    code: 'myp4:point_line_distance',
    message: 'Point-to-line distance is outside IB MYP 4 scope.',
  },
  {
    pattern: /\blog(?:arithm)?\b|\bln\s*\(|lineariz(?:e|ing|ation)/i,
    code: 'myp4:logarithms',
    message: 'Logarithms and logarithmic linearization belong to DP / MYP 5 Extended.',
  },
  {
    pattern: /\blimits?\b|continuity|differentiab|\bderivatives?\b|\bintegrals?\b|\\frac\{d[a-z]\}\{d[a-z]\}|\\int\b|\bd\s*\/\s*dx\b/i,
    code: 'myp4:calculus',
    message: 'Formal limits, continuity, derivatives and integrals are DP-only topics.',
  },
  {
    pattern: /complex\s+numbers?|imaginary\s+unit|argand|\bde\s+moivre\b/i,
    code: 'myp4:complex_numbers',
    message: 'Complex numbers are outside IB MYP 4 scope.',
  },
];

const PHYSICAL_QUANTITY = /\b(concentration|population|mass|bacteria|cells|volume|water|fuel|medicine|drug|fish|individuals|people|students)\b/i;
const DECAY_MODEL = /([a-zA-Z])\s*\(\s*t\s*\)\s*=\s*(\d+(?:\.\d+)?)\s*-\s*(\d+(?:\.\d+)?)\s*\*?\s*t\b/i;
const ASKS_BOUNDARY = /=\s*0\b|\bdomain\b|reach(?:es)?\s+zero|zero\s+at|deplet|empty|no\s+longer|valid\s+for|model\s+(?:stops|fails)/i;
const NEGATIVE_PHYSICAL = /-\s*\d+(?:\.\d+)?\s*(?:mg|ml|mol|g\/l|individuals|bacteria|cells|fish|people|students)\b/i;

function normalizeText(input: string): string {
  return String(input ?? '')
    .replace(/\u0000/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function validateSyllabusScope(text: string, board: GuardBoard): SyllabusGuardResult {
  const body = normalizeText(text);
  const violations: GuardViolation[] = [];
  if (board === 'IB_MYP4') {
    for (const rule of MYP4_FORBIDDEN) {
      if (rule.pattern.test(body)) {
        violations.push({ code: rule.code, message: rule.message, severity: 'error' });
      }
    }
  }
  return { valid: violations.length === 0, violations };
}

export function validatePhysicalRealism(text: string): SyllabusGuardResult {
  const body = normalizeText(text);
  const violations: GuardViolation[] = [];
  if (!PHYSICAL_QUANTITY.test(body)) return { valid: true, violations };

  const decay = DECAY_MODEL.exec(body);
  if (decay) {
    const initial = Number(decay[2]);
    const rate = Number(decay[3]);
    const zeroAt = rate > 0 ? initial / rate : Number.POSITIVE_INFINITY;
    const queried = new Set<number>();
    for (const match of body.matchAll(/\bt\s*=\s*(\d+(?:\.\d+)?)/gi)) queried.add(Number(match[1]));
    for (const match of body.matchAll(/\b(?:after|at)\s+(\d+(?:\.\d+)?)\s*(?:hours?|minutes?|days?|weeks?|months?|years?)/gi)) {
      queried.add(Number(match[1]));
    }
    if (!ASKS_BOUNDARY.test(body)) {
      for (const time of queried) {
        if (time > zeroAt) {
          violations.push({
            code: 'realism:negative_quantity',
            message: `Model hits 0 at t=${zeroAt.toFixed(2)}; t=${time} would give a negative quantity. Ask for the domain boundary where the quantity equals 0 instead.`,
            severity: 'error',
          });
        }
      }
    }
    if (initial <= 0) {
      violations.push({
        code: 'realism:non_positive_initial',
        message: 'A physical decay model must start from a positive quantity.',
        severity: 'error',
      });
    }
  }

  if (NEGATIVE_PHYSICAL.test(body)) {
    violations.push({
      code: 'realism:negative_physical_value',
      message: 'A concentration, population or count cannot be negative; clamp the domain or ask for the boundary.',
      severity: 'error',
    });
  }

  return { valid: violations.length === 0, violations };
}

const CRITERION_B_STAGES: Array<{ key: string; pattern: RegExp; label: string }> = [
  { key: 'stage1', pattern: /stage\s*1/i, label: 'Stage 1' },
  { key: 'stage2', pattern: /stage\s*2/i, label: 'Stage 2' },
  { key: 'stage3', pattern: /stage\s*3/i, label: 'Stage 3' },
  { key: 'table', pattern: /\btable\b|next\s+term/i, label: 'a completed table' },
  { key: 'words', pattern: /in\s+words|describe\s+the\s+pattern|words\b/i, label: 'the pattern described in words' },
  { key: 'rule', pattern: /general\s+(?:rule|formula)|in\s+terms\s+of\s+n|algebraic\s+rule/i, label: 'the general algebraic rule' },
  { key: 'verify', pattern: /verif|test\s+your\s+rule|check\s+your\s+rule/i, label: 'rule verification' },
  { key: 'justify', pattern: /justif|prove|why\s+(?:does|is)/i, label: 'a justification/proof' },
];

const CRITERION_B_CORE_ORDER = ['table', 'words', 'rule', 'verify', 'justify'] as const;

export interface CriterionBCheck {
  ok: boolean;
  missing: string[];
  outOfOrder: string[];
  hasDiagram: boolean;
  violations: GuardViolation[];
}

export function validateCriterionBScaffold(text: string, hasDiagram: boolean): CriterionBCheck {
  const body = normalizeText(text);
  const missing = CRITERION_B_STAGES.filter((stage) => !stage.pattern.test(body)).map((stage) => stage.label);
  const positions = new Map<string, number>();
  for (const stage of CRITERION_B_STAGES) {
    const match = body.match(stage.pattern);
    if (match && match.index != null) positions.set(stage.key, match.index);
  }
  const outOfOrder: string[] = [];
  for (let index = 1; index < CRITERION_B_CORE_ORDER.length; index += 1) {
    const previous = positions.get(CRITERION_B_CORE_ORDER[index - 1]);
    const current = positions.get(CRITERION_B_CORE_ORDER[index]);
    if (previous != null && current != null && current < previous) {
      outOfOrder.push(CRITERION_B_STAGES.find((stage) => stage.key === CRITERION_B_CORE_ORDER[index])?.label ?? '');
    }
  }
  const violations: GuardViolation[] = [];
  if (missing.length) {
    violations.push({
      code: 'criterion_b:missing_stages',
      message: `Criterion B must scaffold: Stage 1-3 -> table/next term -> pattern in words -> general rule -> verify -> justify. Missing: ${missing.join(', ')}.`,
      severity: 'error',
    });
  }
  if (outOfOrder.length) {
    violations.push({
      code: 'criterion_b:out_of_order',
      message: `Criterion B stages are out of order near: ${outOfOrder.join(', ')}.`,
      severity: 'error',
    });
  }
  if (!hasDiagram) {
    violations.push({
      code: 'criterion_b:missing_diagram',
      message: 'Criterion B needs an inline SVG of the geometric stages.',
      severity: 'error',
    });
  }
  return {
    ok: missing.length === 0 && outOfOrder.length === 0 && hasDiagram,
    missing,
    outOfOrder,
    hasDiagram,
    violations,
  };
}

export interface MypQuestionCheck extends SyllabusGuardResult {
  criterionB?: CriterionBCheck;
}

export function validateMypQuestion(input: {
  text: string;
  board?: GuardBoard;
  criterion?: 'A' | 'B' | 'C' | 'D';
  hasDiagram?: boolean;
}): MypQuestionCheck {
  const board = input.board ?? 'IB_MYP4';
  const scope = validateSyllabusScope(input.text, board);
  const realism = validatePhysicalRealism(input.text);
  const criterionB =
    input.criterion === 'B' ? validateCriterionBScaffold(input.text, input.hasDiagram === true) : undefined;
  const violations = [...scope.violations, ...realism.violations, ...(criterionB?.violations ?? [])];
  return { valid: violations.length === 0, violations, criterionB };
}

/** Compact scope contract for the generation prompt. */
export function mypScopeContract(board: GuardBoard = 'IB_MYP4'): string {
  if (board !== 'IB_MYP4') return `Board scope: ${board}.`;
  return [
    'IB MYP 4 Mathematics scope - allowed:',
    ...MYP4_ALLOWED_TOPICS.map((topic) => `- ${topic}`),
    'Excluded (do not generate):',
    ...MYP4_EXCLUDED_TOPICS.map((topic) => `- ${topic}`),
    'Every time-dependent physical model must stay non-negative on its domain, or the question must ask for the boundary where it reaches zero.',
  ].join('\n');
}

export interface RegenerationAttempt {
  attempt: number;
  feedback: string[];
  violations: GuardViolation[];
}

export interface RegenerationResult<T> {
  value: T;
  attempts: number;
  accepted: boolean;
  violations: GuardViolation[];
  history: RegenerationAttempt[];
}

/**
 * Generates, validates and regenerates with the violations fed back into the
 * next attempt. This is the pipeline hook - a blocked topic triggers a rewrite
 * request rather than a warning that nobody reads.
 */
export async function generateWithSyllabusGuard<T>(options: {
  generate: (attempt: number, feedback: string[]) => Promise<T> | T;
  textOf: (value: T) => string;
  board?: GuardBoard;
  criterion?: 'A' | 'B' | 'C' | 'D';
  hasDiagram?: (value: T) => boolean;
  maxAttempts?: number;
}): Promise<RegenerationResult<T>> {
  const maxAttempts = Math.max(1, Math.floor(options.maxAttempts ?? 3));
  const history: RegenerationAttempt[] = [];
  let feedback: string[] = [];
  let value: T | undefined;
  let violations: GuardViolation[] = [];
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    value = await options.generate(attempt, feedback);
    const check = validateMypQuestion({
      text: options.textOf(value),
      board: options.board ?? 'IB_MYP4',
      criterion: options.criterion,
      hasDiagram: options.hasDiagram ? options.hasDiagram(value) : undefined,
    });
    violations = check.violations;
    history.push({ attempt, feedback, violations });
    if (check.valid) {
      return { value, attempts: attempt, accepted: true, violations: [], history };
    }
    feedback = violations.map((violation) => violation.message);
  }
  return {
    value: value as T,
    attempts: history.length,
    accepted: false,
    violations,
    history,
  };
}
