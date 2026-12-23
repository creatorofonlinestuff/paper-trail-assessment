/**
 * Deterministic student difficulty & pacing estimator.
 *
 * Pure arithmetic over a paper: board minutes-per-mark norms, command-term
 * cognitive tiers, stimulus reading time, figure inspection allowances and
 * rubric step density. No clock, no network, no randomness - the same paper
 * always produces the same estimate.
 */

import type { FigureKind } from '../figures/boardFigureDirector.ts';

export type PacingBoardId = 'ib_myp' | 'ib_dp' | 'ap' | 'igcse' | 'a_level' | 'cbse' | 'universal';

export type CommandTier = 1 | 2 | 3 | 4;

export interface BoardPacingProfile {
  id: PacingBoardId;
  name: string;
  /** Baseline minutes per mark for structured written items. */
  minPerMark: number;
  /** Minutes for a single 1-mark multiple-choice item. */
  mcqMinPerQuestion: number;
  readingWpm: number;
  /** Standard exam windows a school timetable usually offers. */
  standardWindowsMinutes: number[];
}

export const BOARD_PACING_PROFILES: Record<PacingBoardId, BoardPacingProfile> = {
  ib_myp: {
    id: 'ib_myp',
    name: 'IB MYP',
    minPerMark: 1.65,
    mcqMinPerQuestion: 1.4,
    readingWpm: 170,
    standardWindowsMinutes: [45, 60, 90, 120],
  },
  ib_dp: {
    id: 'ib_dp',
    name: 'IB DP',
    minPerMark: 1.4,
    mcqMinPerQuestion: 1.5,
    readingWpm: 180,
    standardWindowsMinutes: [45, 60, 90, 120, 150],
  },
  ap: {
    id: 'ap',
    name: 'AP',
    minPerMark: 1.8,
    mcqMinPerQuestion: 1.2,
    readingWpm: 185,
    standardWindowsMinutes: [45, 60, 90, 120],
  },
  igcse: {
    id: 'igcse',
    name: 'IGCSE',
    minPerMark: 1.15,
    mcqMinPerQuestion: 1.0,
    readingWpm: 175,
    standardWindowsMinutes: [45, 60, 90, 120],
  },
  a_level: {
    id: 'a_level',
    name: 'A Level',
    minPerMark: 1.3,
    mcqMinPerQuestion: 1.2,
    readingWpm: 180,
    standardWindowsMinutes: [60, 90, 120, 150],
  },
  cbse: {
    id: 'cbse',
    name: 'CBSE',
    minPerMark: 1.2,
    mcqMinPerQuestion: 1.0,
    readingWpm: 165,
    standardWindowsMinutes: [60, 90, 120, 180],
  },
  universal: {
    id: 'universal',
    name: 'Universal',
    minPerMark: 1.3,
    mcqMinPerQuestion: 1.1,
    readingWpm: 175,
    standardWindowsMinutes: [45, 60, 90, 120],
  },
};

export const COMMAND_TERM_FACTORS: Record<CommandTier, number> = { 1: 0.85, 2: 1.0, 3: 1.2, 4: 1.45 };

const COMMAND_TERMS: Record<string, CommandTier> = {
  state: 1,
  identify: 1,
  list: 1,
  define: 1,
  name: 1,
  give: 1,
  label: 1,
  recall: 1,
  recognise: 1,
  recognize: 1,
  calculate: 2,
  determine: 2,
  describe: 2,
  outline: 2,
  show: 2,
  apply: 2,
  use: 2,
  complete: 2,
  measure: 2,
  draw: 2,
  sketch: 2,
  compare: 3,
  explain: 3,
  deduce: 3,
  annotate: 3,
  analyse: 3,
  analyze: 3,
  distinguish: 3,
  interpret: 3,
  discuss: 3,
  contrast: 3,
  classify: 3,
  predict: 3,
  derive: 3,
  evaluate: 4,
  justify: 4,
  design: 4,
  prove: 4,
  synthesise: 4,
  synthesize: 4,
  assess: 4,
  critique: 4,
  construct: 4,
  formulate: 4,
};

/** Figure inspection allowances by kind, in minutes. */
export const FIGURE_INSPECTION_MINUTES: Record<string, number> = {
  data_chart: 1.2,
  technical_diagram: 1.0,
  annotated_infographic: 1.3,
  process_flow: 0.9,
  comparison_matrix: 1.1,
  map_scene: 1.0,
  none: 0,
};

export interface PacingRubricPoint {
  code?: string;
  maxMarks?: number;
  dependsOn?: string[];
}

export interface PacingQuestionInput {
  questionId?: string;
  label?: string;
  prompt: string;
  source?: string;
  marks: number;
  questionType?: string;
  commandTerm?: string;
  criteria?: string[];
  rubricPoints?: PacingRubricPoint[];
  figureKind?: FigureKind | string;
  hasFigure?: boolean;
  options?: string[];
}

export interface PacingEstimateOptions {
  board?: string;
  programme?: string;
  declaredDurationMinutes?: number;
  readingBufferPct?: number;
}

export interface QuestionPacingBreakdown {
  baseMarkTime: number;
  commandTermMultiplier: number;
  commandTermTime: number;
  stimulusReadingTime: number;
  figureInspectionTime: number;
  rubricStepOverhead: number;
}

export interface QuestionPacing {
  questionId: string;
  label: string;
  marks: number;
  commandTerm: string;
  commandTier: CommandTier;
  estimatedMinutes: number;
  difficultyScore: number;
  bottleneckFlag: boolean;
  breakdown: QuestionPacingBreakdown;
}

export interface FatiguePoint {
  index: number;
  label: string;
  cumulativeMinutes: number;
  difficultyScore: number;
}

export type PacingStatus = 'under_allocated' | 'balanced' | 'over_allocated';

export interface PacingEstimateReport {
  board: PacingBoardId;
  boardName: string;
  totalEstimatedMinutes: number;
  recommendedExamDurationMinutes: number;
  declaredDurationMinutes: number | null;
  pacingStatus: PacingStatus;
  difficultyIndex: number;
  minutesPerMark: number;
  cognitiveFatigueCurve: FatiguePoint[];
  perQuestion: QuestionPacing[];
  drivers: string[];
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function roundHalf(value: number): number {
  return Math.round(value * 2) / 2;
}

function words(text: unknown): number {
  return String(text ?? '')
    .trim()
    .split(/\s+/)
    .filter(Boolean).length;
}

export function resolvePacingBoard(board: string, programme = ''): PacingBoardId {
  const text = `${board} ${programme}`.toLowerCase();
  if (/cbse/.test(text)) return 'cbse';
  if (/\bap\b|advanced placement/.test(text)) return 'ap';
  if (/igcse|o-level|olevel/.test(text)) return 'igcse';
  if (/a-level|a level|as & a|as and a/.test(text)) return 'a_level';
  if (/cambridge|caie/.test(text)) return 'igcse';
  if (/\bdp\b|diploma/.test(text)) return 'ib_dp';
  if (/myp|pyp|\bib\b/.test(text)) return 'ib_myp';
  return 'universal';
}

export function detectCommandTerm(prompt: string): { term: string; tier: CommandTier } {
  const tokens = String(prompt ?? '').toLowerCase().match(/[a-z]+/g) ?? [];
  for (const token of tokens) {
    const tier = COMMAND_TERMS[token];
    if (tier) return { term: token, tier };
  }
  return { term: 'describe', tier: 2 };
}

export function commandTermTier(term: string): CommandTier {
  return COMMAND_TERMS[String(term ?? '').toLowerCase()] ?? 2;
}

function figureMinutes(input: PacingQuestionInput): number {
  const kind = String(input.figureKind ?? '').toLowerCase();
  if (kind && FIGURE_INSPECTION_MINUTES[kind] != null) return FIGURE_INSPECTION_MINUTES[kind];
  return input.hasFigure ? FIGURE_INSPECTION_MINUTES.technical_diagram : 0;
}

function rubricOverhead(points: PacingRubricPoint[] | undefined, marks: number): number {
  if (!Array.isArray(points) || points.length === 0) return 0;
  const ecfChains = points.filter((point) => Array.isArray(point.dependsOn) && point.dependsOn.length > 0).length;
  const extraPoints = Math.max(0, points.length - Math.max(1, marks));
  const tariffGaps = points.filter((point) => Number(point.maxMarks) > 1).length;
  return round1(ecfChains * 0.25 + extraPoints * 0.1 + tariffGaps * 0.05);
}

function questionPacing(
  input: PacingQuestionInput,
  index: number,
  profile: BoardPacingProfile,
): QuestionPacing {
  const marks = Math.max(0, Number(input.marks) || 0);
  const type = String(input.questionType ?? '').toLowerCase();
  const isMcq = type === 'multiple_choice' || type === 'multiple_select' || type === 'true_false';
  const optionCount = Array.isArray(input.options) ? input.options.length : 0;
  const baseMarkTime = isMcq
    ? round1(Math.max(1, marks) * profile.mcqMinPerQuestion * (optionCount > 4 ? 1.1 : 1))
    : round1(marks * profile.minPerMark);

  const explicit = String(input.commandTerm ?? '').trim().toLowerCase();
  const detected = detectCommandTerm(`${input.commandTerm ?? ''} ${input.prompt ?? ''}`);
  const commandTerm = explicit || detected.term;
  const commandTier = explicit ? commandTermTier(explicit) : detected.tier;
  const commandTermMultiplier = COMMAND_TERM_FACTORS[commandTier];
  const commandTermTime = round1(baseMarkTime * (commandTermMultiplier - 1));

  const sourceWords = words(input.source);
  const promptWords = words(input.prompt);
  const stimulusReadingTime = round1(
    sourceWords / profile.readingWpm + promptWords / (profile.readingWpm * 2),
  );

  const figureInspectionTime = figureMinutes(input);
  const rubricStepOverhead = rubricOverhead(input.rubricPoints, marks);

  const estimatedMinutes = round1(
    baseMarkTime + commandTermTime + stimulusReadingTime + figureInspectionTime + rubricStepOverhead,
  );

  const markPressure = Math.min(1, marks / 12);
  const tierPressure = (commandTier - 1) / 3;
  const figurePressure = Math.min(1, figureInspectionTime / 1.5);
  const readingPressure = Math.min(1, sourceWords / 600);
  const rubricPressure = Math.min(1, (input.rubricPoints?.length ?? 0) / 10);
  const difficultyScore = round1(
    clamp(
      1 +
        9 *
          (0.34 * markPressure +
            0.3 * tierPressure +
            0.14 * figurePressure +
            0.12 * readingPressure +
            0.1 * rubricPressure),
      1,
      10,
    ),
  );

  return {
    questionId: String(input.questionId ?? `q-${index + 1}`),
    label: String(input.label ?? index + 1),
    marks,
    commandTerm,
    commandTier,
    estimatedMinutes,
    difficultyScore,
    bottleneckFlag: false,
    breakdown: {
      baseMarkTime,
      commandTermMultiplier,
      commandTermTime,
      stimulusReadingTime,
      figureInspectionTime,
      rubricStepOverhead,
    },
  };
}

export function estimateAssessmentPacing(
  questions: PacingQuestionInput[],
  options: PacingEstimateOptions = {},
): PacingEstimateReport {
  const boardId = resolvePacingBoard(options.board ?? 'Universal', options.programme ?? '');
  const profile = BOARD_PACING_PROFILES[boardId];
  const gradable = (questions ?? []).filter(
    (question) =>
      question &&
      Number(question.marks) > 0 &&
      String(question.questionType ?? '').toLowerCase() !== 'section' &&
      String(question.questionType ?? '').toLowerCase() !== 'content',
  );
  const perQuestion = gradable.map((question, index) => questionPacing(question, index, profile));

  const rawTotal = perQuestion.reduce((sum, question) => sum + question.estimatedMinutes, 0);
  const totalEstimatedMinutes = roundHalf(rawTotal);
  const buffer = clamp(Number(options.readingBufferPct) || 10, 0, 40);
  const recommendedExamDurationMinutes = Math.max(
    5,
    Math.ceil((totalEstimatedMinutes * (1 + buffer / 100)) / 5) * 5,
  );

  const declaredRaw = Number(options.declaredDurationMinutes);
  const declaredDurationMinutes = Number.isFinite(declaredRaw) && declaredRaw > 0 ? declaredRaw : null;
  let pacingStatus: PacingStatus = 'balanced';
  if (declaredDurationMinutes != null) {
    if (totalEstimatedMinutes > declaredDurationMinutes * 1.1) pacingStatus = 'under_allocated';
    else if (totalEstimatedMinutes < declaredDurationMinutes * 0.8) pacingStatus = 'over_allocated';
  }

  const meanMinutes =
    perQuestion.length > 0 ? rawTotal / perQuestion.length : 0;
  for (const question of perQuestion) {
    question.bottleneckFlag = meanMinutes > 0 && question.estimatedMinutes > meanMinutes * 1.8;
  }

  const minuteWeight = perQuestion.reduce((sum, question) => sum + question.estimatedMinutes, 0) || 1;
  const difficultyIndex = round1(
    perQuestion.reduce((sum, question) => sum + question.difficultyScore * question.estimatedMinutes, 0) /
      minuteWeight,
  );

  let cumulative = 0;
  const cognitiveFatigueCurve: FatiguePoint[] = perQuestion.map((question, index) => {
    cumulative += question.estimatedMinutes;
    return {
      index,
      label: question.label,
      cumulativeMinutes: round1(cumulative),
      difficultyScore: question.difficultyScore,
    };
  });

  const drivers = [...perQuestion]
    .sort((left, right) => right.estimatedMinutes - left.estimatedMinutes || left.questionId.localeCompare(right.questionId))
    .slice(0, 3)
    .map(
      (question) =>
        `${question.label}: ${question.estimatedMinutes} min (${question.commandTerm}${
          question.breakdown.figureInspectionTime > 0 ? ` + figure` : ''
        })`,
    );

  return {
    board: boardId,
    boardName: profile.name,
    totalEstimatedMinutes,
    recommendedExamDurationMinutes,
    declaredDurationMinutes,
    pacingStatus,
    difficultyIndex,
    minutesPerMark: round1(
      totalEstimatedMinutes /
        Math.max(1, perQuestion.reduce((sum, question) => sum + question.marks, 0)),
    ),
    cognitiveFatigueCurve,
    perQuestion,
    drivers,
  };
}

export function pacingStatusLabel(status: PacingStatus): string {
  if (status === 'under_allocated') return 'Under-allocated';
  if (status === 'over_allocated') return 'Over-allocated';
  return 'Balanced';
}

export function pacingStatusTone(status: PacingStatus): 'success' | 'warning' | 'danger' {
  if (status === 'under_allocated') return 'danger';
  if (status === 'over_allocated') return 'warning';
  return 'success';
}
