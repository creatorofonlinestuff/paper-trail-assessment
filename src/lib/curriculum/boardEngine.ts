/**
 * Polymorphic multi-board grade aggregation.
 *
 * Each board is a declarative definition: criteria with maximum levels, an
 * aggregation rule, and descending grade boundaries. MYP is special because
 * its final 1-7 grade comes from the raw 32-point criterion total, while DP,
 * AP, IGCSE and custom boards are percentage-based. Everything is pure and
 * deterministic, so the same scores always produce the same grade.
 */

export type BoardId = 'ib_myp' | 'ib_dp' | 'ap' | 'igcse' | 'custom';

export type AggregationRule = 'sum_criteria' | 'weighted_percent' | 'single_percent';

export interface GradeBoundary {
  /** Minimum percentage (0-100) for this grade, or minimum raw points when `by: 'points'`. */
  min: number;
  grade: string;
  label?: string;
}

export interface BoardDefinition {
  id: BoardId;
  name: string;
  criteria: Array<{ id: string; name: string; maxLevel: number; weight?: number; required?: boolean }>;
  rule: AggregationRule;
  /** Maximum raw total when the rule is sum_criteria (e.g. 32 for MYP A-D). */
  maxPoints?: number;
  boundaries: GradeBoundary[];
  /** Whether boundaries compare raw points instead of a percentage. */
  boundaryBasis?: 'percent' | 'points';
  rubricHint: string;
  isCustom?: boolean;
}

export interface CriterionInput {
  criterionId: string;
  level: number;
}

export interface CriterionResult {
  criterionId: string;
  name: string;
  level: number;
  maxLevel: number;
  weight: number;
  percent: number;
  missing: boolean;
}

export interface BoardGradeResult {
  board: BoardId;
  boardName: string;
  grade: string;
  label: string;
  percent: number;
  points: number;
  maxPoints: number;
  criteria: CriterionResult[];
  warnings: string[];
}

const REGISTRY = new Map<string, BoardDefinition>();

const MYP_BOUNDARIES: GradeBoundary[] = [
  { min: 26, grade: '7', label: 'Excellent' },
  { min: 22, grade: '6', label: 'Very good' },
  { min: 18, grade: '5', label: 'Good' },
  { min: 14, grade: '4', label: 'Satisfactory' },
  { min: 10, grade: '3', label: 'Mediocre' },
  { min: 6, grade: '2', label: 'Poor' },
  { min: 0, grade: '1', label: 'Very poor' },
];

const DP_BOUNDARIES: GradeBoundary[] = [
  { min: 80, grade: '7', label: 'Excellent' },
  { min: 70, grade: '6', label: 'Very good' },
  { min: 60, grade: '5', label: 'Good' },
  { min: 50, grade: '4', label: 'Satisfactory' },
  { min: 40, grade: '3', label: 'Mediocre' },
  { min: 30, grade: '2', label: 'Poor' },
  { min: 0, grade: '1', label: 'Very poor' },
];

const AP_BOUNDARIES: GradeBoundary[] = [
  { min: 75, grade: '5', label: 'Extremely well qualified' },
  { min: 62, grade: '4', label: 'Well qualified' },
  { min: 50, grade: '3', label: 'Qualified' },
  { min: 38, grade: '2', label: 'Possibly qualified' },
  { min: 0, grade: '1', label: 'No recommendation' },
];

const IGCSE_BOUNDARIES: GradeBoundary[] = [
  { min: 90, grade: 'A*', label: 'Distinction' },
  { min: 80, grade: 'A', label: 'Excellent' },
  { min: 70, grade: 'B', label: 'Very good' },
  { min: 60, grade: 'C', label: 'Good' },
  { min: 50, grade: 'D', label: 'Satisfactory' },
  { min: 40, grade: 'E', label: 'Marginal' },
  { min: 30, grade: 'F', label: 'Weak' },
  { min: 20, grade: 'G', label: 'Very weak' },
  { min: 0, grade: 'U', label: 'Ungraded' },
];

const DEFAULT_BOARDS: BoardDefinition[] = [
  {
    id: 'ib_myp',
    name: 'IB MYP',
    rule: 'sum_criteria',
    maxPoints: 32,
    boundaryBasis: 'points',
    criteria: ['A', 'B', 'C', 'D'].map((id) => ({ id, name: `Criterion ${id}`, maxLevel: 8 })),
    boundaries: MYP_BOUNDARIES,
    rubricHint:
      'IB MYP: assess Criteria A-D holistically on the 1-8 scale, then award the final 1-7 grade from the 32-point boundary table. Each criterion needs a descriptor-anchored justification.',
  },
  {
    id: 'ib_dp',
    name: 'IB DP',
    rule: 'weighted_percent',
    criteria: [
      { id: 'paper1', name: 'Paper 1', maxLevel: 40, weight: 0.3 },
      { id: 'paper2', name: 'Paper 2', maxLevel: 50, weight: 0.5 },
      { id: 'ia', name: 'Internal assessment', maxLevel: 10, weight: 0.2 },
    ],
    boundaries: DP_BOUNDARIES,
    rubricHint:
      'IB DP: mark each component against its official markscheme, weight components, and convert the percentage with the 1-7 boundaries. Command terms must be honoured exactly.',
  },
  {
    id: 'ap',
    name: 'AP',
    rule: 'weighted_percent',
    criteria: [
      { id: 'mcq', name: 'Multiple choice', maxLevel: 45, weight: 0.5 },
      { id: 'frq', name: 'Free response', maxLevel: 55, weight: 0.5 },
    ],
    boundaries: AP_BOUNDARIES,
    rubricHint:
      'AP: score MCQ and FRQ sections separately, weight them, and map the percentage through the 1-5 composite boundaries. FRQ scoring follows the official analytic rubric points.',
  },
  {
    id: 'igcse',
    name: 'IGCSE',
    rule: 'single_percent',
    criteria: [{ id: 'paper', name: 'Paper', maxLevel: 100 }],
    boundaries: IGCSE_BOUNDARIES,
    rubricHint:
      'IGCSE: award marks per the official markscheme, then map the percentage onto the A*-G boundaries. Grade thresholds may shift per session - treat them as configurable.',
  },
];

for (const board of DEFAULT_BOARDS) REGISTRY.set(board.id, board);

export function listBoards(): BoardDefinition[] {
  return [...REGISTRY.values()].sort((left, right) => left.id.localeCompare(right.id));
}

export function getBoardDefinition(id: string): BoardDefinition {
  const board = REGISTRY.get(String(id));
  if (!board) throw new Error(`Unknown curriculum board: ${id}`);
  return board;
}

export function registerBoard(definition: BoardDefinition): BoardDefinition {
  if (!definition?.id) throw new Error('A board needs an id.');
  if (!definition.criteria?.length) throw new Error('A board needs at least one criterion.');
  if (!definition.boundaries?.length) throw new Error('A board needs at least one boundary.');
  const normalized: BoardDefinition = {
    ...definition,
    isCustom: definition.id === 'custom' || definition.isCustom,
    boundaries: [...definition.boundaries].sort((left, right) => right.min - left.min),
    criteria: definition.criteria.map((criterion) => ({
      ...criterion,
      maxLevel: Math.max(1, Number(criterion.maxLevel) || 1),
      weight: Math.max(0, Number(criterion.weight ?? 1)),
    })),
  };
  REGISTRY.set(normalized.id, normalized);
  return normalized;
}

export function registerCustomBoard(
  definition: Omit<BoardDefinition, 'id' | 'rule'> & { rule?: AggregationRule; id?: string },
): BoardDefinition {
  return registerBoard({
    ...definition,
    id: 'custom',
    name: definition.name || 'Custom board',
    rule: definition.rule || 'sum_criteria',
    isCustom: true,
  });
}

function gradeFor(value: number, boundaries: GradeBoundary[]): GradeBoundary {
  const sorted = [...boundaries].sort((left, right) => right.min - left.min);
  return sorted.find((boundary) => value >= boundary.min) || sorted[sorted.length - 1];
}

/**
 * Aggregates criterion scores into a board grade. Levels are clamped to each
 * criterion's maximum, unknown criteria are ignored with a warning, and a
 * missing required criterion scores zero but is flagged.
 */
export function aggregateBoardGrade(boardId: string, scores: readonly CriterionInput[]): BoardGradeResult {
  const board = getBoardDefinition(boardId);
  const warnings: string[] = [];
  const byId = new Map(scores.map((score) => [String(score.criterionId), Number(score.level)]));
  const known = new Set(board.criteria.map((criterion) => criterion.id));
  for (const id of byId.keys()) if (!known.has(id)) warnings.push(`Ignored unknown criterion ${id}.`);

  const criteria: CriterionResult[] = board.criteria.map((criterion) => {
    const provided = byId.get(criterion.id);
    const missing = provided === undefined || !Number.isFinite(provided);
    const level = missing ? 0 : Math.max(0, Math.min(criterion.maxLevel, provided));
    if (missing && criterion.required !== false) warnings.push(`Criterion ${criterion.id} was not scored; counted as 0.`);
    return {
      criterionId: criterion.id,
      name: criterion.name,
      level,
      maxLevel: criterion.maxLevel,
      weight: Number(criterion.weight ?? 1),
      percent: Number(((level / criterion.maxLevel) * 100).toFixed(2)),
      missing,
    };
  });

  const points = criteria.reduce((sum, criterion) => sum + criterion.level, 0);
  const weightSum = criteria.reduce((sum, criterion) => sum + criterion.weight, 0) || 1;
  const maxPoints = board.maxPoints ?? criteria.reduce((sum, criterion) => sum + criterion.maxLevel, 0);
  const weightedPercent =
    board.rule === 'sum_criteria'
      ? (points / Math.max(1, maxPoints)) * 100
      : board.rule === 'single_percent'
        ? criteria[0]?.percent ?? 0
        : criteria.reduce((sum, criterion) => sum + criterion.percent * criterion.weight, 0) / weightSum;
  const percent = Number(Math.max(0, Math.min(100, weightedPercent)).toFixed(2));
  const basis = board.boundaryBasis === 'points' ? points : percent;
  const boundary = gradeFor(basis, board.boundaries);

  return {
    board: board.id,
    boardName: board.name,
    grade: boundary.grade,
    label: boundary.label || '',
    percent,
    points,
    maxPoints,
    criteria,
    warnings,
  };
}

/** Short directive an AI prompt can embed to generate board-aligned rubrics. */
export function boardRubricHint(boardId: string): string {
  const board = getBoardDefinition(boardId);
  const criteria = board.criteria.map((criterion) => `${criterion.id} (0-${criterion.maxLevel})`).join(', ');
  return `${board.name} rubric · criteria: ${criteria} · ${board.rubricHint}`;
}

/** Converts a percentage from one board's scale into another's grade label. */
export function convertGrade(fromBoard: string, toBoard: string, percent: number): { from: string; to: string; percent: number } {
  const from = getBoardDefinition(fromBoard);
  const to = getBoardDefinition(toBoard);
  const clamped = Math.max(0, Math.min(100, Number(percent) || 0));
  // MYP boundaries are raw points; normalize them to a percentage for cross-board comparison.
  const asPercent = (board: BoardDefinition): GradeBoundary[] =>
    board.boundaryBasis === 'points' && board.maxPoints
      ? board.boundaries.map((boundary) => ({ ...boundary, min: (boundary.min / board.maxPoints!) * 100 }))
      : board.boundaries;
  const source = gradeFor(clamped, asPercent(from));
  const target = gradeFor(clamped, asPercent(to));
  return { from: source.grade, to: target.grade, percent: clamped };
}
