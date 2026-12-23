/**
 * Before/after pacing comparison for cross-board translation.
 *
 * Consumes two PacingEstimateReports (source board vs. target board) and
 * reports the time/difficulty delta, whether the translated paper still fits a
 * standard target window, the questions that moved materially, and an
 * auto-fit suggestion that trims marks rather than dropping concepts.
 */

import {
  BOARD_PACING_PROFILES,
  estimateAssessmentPacing,
  type PacingEstimateReport,
  type PacingQuestionInput,
} from './pacingEstimator.ts';

export interface QuestionPacingShift {
  questionId: string;
  label: string;
  sourceMinutes: number;
  targetMinutes: number;
  deltaMinutes: number;
  deltaPct: number;
  driver: string;
}

export interface AutoFitPlan {
  requestedMinutes: number;
  excessMinutes: number;
  suggestedMarkTrim: number;
  feasible: boolean;
}

export interface TranslationPacingDiff {
  source: PacingEstimateReport;
  target: PacingEstimateReport;
  deltaMinutes: number;
  deltaPct: number;
  deltaDifficulty: number;
  targetBoardStandardWindow: number | null;
  fitsTargetWindow: boolean;
  underAllocated: boolean;
  questionShifts: QuestionPacingShift[];
  autoFit: AutoFitPlan | null;
  summary: string;
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function standardWindowFor(target: PacingEstimateReport): number | null {
  const windows = BOARD_PACING_PROFILES[target.board]?.standardWindowsMinutes ?? [];
  if (!windows.length) return null;
  const ordered = [...windows].sort((left, right) => left - right);
  return ordered.find((window) => window >= target.totalEstimatedMinutes) ?? ordered[ordered.length - 1];
}

export function diffPacingEstimates(
  source: PacingEstimateReport,
  target: PacingEstimateReport,
  options: { autoFitDurationMinutes?: number } = {},
): TranslationPacingDiff {
  const deltaMinutes = round1(target.totalEstimatedMinutes - source.totalEstimatedMinutes);
  const deltaPct = source.totalEstimatedMinutes
    ? round1((deltaMinutes / source.totalEstimatedMinutes) * 100)
    : 0;

  const shifts: QuestionPacingShift[] = [];
  const targetById = new Map(target.perQuestion.map((question) => [question.questionId, question]));
  source.perQuestion.forEach((sourceQuestion, index) => {
    const targetQuestion = targetById.get(sourceQuestion.questionId) ?? target.perQuestion[index];
    if (!targetQuestion) return;
    const delta = round1(targetQuestion.estimatedMinutes - sourceQuestion.estimatedMinutes);
    const pct = sourceQuestion.estimatedMinutes
      ? round1((delta / sourceQuestion.estimatedMinutes) * 100)
      : 0;
    if (Math.abs(delta) < 1.5 && Math.abs(pct) < 25) return;
    const driver =
      targetQuestion.commandTier !== sourceQuestion.commandTier
        ? `command term ${sourceQuestion.commandTerm} -> ${targetQuestion.commandTerm}`
        : targetQuestion.breakdown.figureInspectionTime !== sourceQuestion.breakdown.figureInspectionTime
          ? 'figure recalibration'
          : targetQuestion.breakdown.rubricStepOverhead !== sourceQuestion.breakdown.rubricStepOverhead
            ? 'rubric step expansion'
            : 'mark tariff rescale';
    shifts.push({
      questionId: sourceQuestion.questionId,
      label: targetQuestion.label,
      sourceMinutes: sourceQuestion.estimatedMinutes,
      targetMinutes: targetQuestion.estimatedMinutes,
      deltaMinutes: delta,
      deltaPct: pct,
      driver,
    });
  });
  shifts.sort((left, right) => Math.abs(right.deltaMinutes) - Math.abs(left.deltaMinutes));

  const requested = Number(options.autoFitDurationMinutes);
  const autoFit: AutoFitPlan | null =
    Number.isFinite(requested) && requested > 0
      ? (() => {
          const excess = round1(Math.max(0, target.totalEstimatedMinutes - requested));
          const profile = BOARD_PACING_PROFILES[target.board];
          const suggestedMarkTrim = Math.ceil(excess / Math.max(0.1, profile.minPerMark));
          const totalMarks = target.perQuestion.reduce((sum, question) => sum + question.marks, 0);
          return {
            requestedMinutes: requested,
            excessMinutes: excess,
            suggestedMarkTrim,
            feasible: suggestedMarkTrim <= Math.max(1, totalMarks * 0.4),
          };
        })()
      : null;

  const window = standardWindowFor(target);
  const fitsTargetWindow = window != null && target.totalEstimatedMinutes <= window;

  return {
    source,
    target,
    deltaMinutes,
    deltaPct,
    deltaDifficulty: round1(target.difficultyIndex - source.difficultyIndex),
    targetBoardStandardWindow: window,
    fitsTargetWindow,
    underAllocated: target.pacingStatus === 'under_allocated',
    questionShifts: shifts,
    autoFit,
    summary: `${source.boardName} ${source.totalEstimatedMinutes} min (difficulty ${source.difficultyIndex}) -> ${target.boardName} ${target.totalEstimatedMinutes} min (difficulty ${target.difficultyIndex}); ${
      deltaMinutes >= 0 ? '+' : ''
    }${deltaMinutes} min (${deltaPct >= 0 ? '+' : ''}${deltaPct}%).`,
  };
}

/** Convenience wrapper: estimate both papers and diff them in one call. */
export function comparePaperPacing(
  sourceQuestions: PacingQuestionInput[],
  targetQuestions: PacingQuestionInput[],
  options: {
    sourceBoard: string;
    targetBoard: string;
    sourceProgramme?: string;
    targetProgramme?: string;
    declaredDurationMinutes?: number;
    autoFitDurationMinutes?: number;
  },
): TranslationPacingDiff {
  const source = estimateAssessmentPacing(sourceQuestions, {
    board: options.sourceBoard,
    programme: options.sourceProgramme,
    declaredDurationMinutes: options.declaredDurationMinutes,
  });
  const target = estimateAssessmentPacing(targetQuestions, {
    board: options.targetBoard,
    programme: options.targetProgramme,
    declaredDurationMinutes: options.declaredDurationMinutes,
  });
  return diffPacingEstimates(source, target, { autoFitDurationMinutes: options.autoFitDurationMinutes });
}
