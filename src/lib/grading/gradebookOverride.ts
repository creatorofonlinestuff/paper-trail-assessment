/**
 * Atomic teacher mark overrides for the gradebook.
 *
 * An override targets one audited row, rewrites that row's justification and
 * status, then recomputes the question and paper totals in exact hundredths -
 * so a manual mark can never leave the totals out of sync with the rows.
 */

import { fromHundredths, reconcilePaperScore, sumMarks, toHundredths } from './exactMarks.ts';
import type { MarkPointAuditRow } from './markPointAudit.ts';

export interface TeacherMarkOverride {
  /** Audit row id (or criterion name) the teacher edited. */
  pointId: string;
  awarded: number;
  justification?: string;
  overriddenBy: string;
  overriddenAtMs?: number;
}

export interface GradebookOverrideResult {
  rows: MarkPointAuditRow[];
  changedRow: MarkPointAuditRow | null;
  questionScore: number;
  questionMax: number;
  paperScore: number;
  paperMax: number;
  applied: boolean;
  reason: string;
}

export function applyTeacherOverride(input: {
  rows: MarkPointAuditRow[];
  override: TeacherMarkOverride;
  questionId?: string;
  paperQuestionScores?: Array<{ questionId: string; awarded: number; maxMarks: number }>;
}): GradebookOverrideResult {
  const rows = (input.rows ?? []).map((row) => ({ ...row }));
  const needle = String(input.override?.pointId ?? '').trim().toLowerCase();
  const targetIndex = needle
    ? rows.findIndex(
        (row) =>
          String(row.id ?? '').toLowerCase() === needle || String(row.criterion ?? '').toLowerCase() === needle,
      )
    : -1;

  const questionId = String(input.questionId ?? 'question');
  const fallbackScore = sumMarks(rows.map((row) => row.awarded));
  const fallbackMax = sumMarks(rows.map((row) => row.maxMarks));

  if (targetIndex < 0) {
    const paper = reconcilePaperScore([
      ...(input.paperQuestionScores ?? []).filter((entry) => entry.questionId !== questionId),
      { questionId, awarded: fallbackScore, maxMarks: fallbackMax },
    ]);
    return {
      rows,
      changedRow: null,
      questionScore: fallbackScore,
      questionMax: fallbackMax,
      paperScore: paper.paperScore,
      paperMax: paper.paperMax,
      applied: false,
      reason: `No audited row matches "${input.override?.pointId ?? ''}".`,
    };
  }

  const row = rows[targetIndex];
  const maxHundredths = Math.max(0, toHundredths(row.maxMarks));
  const awardedHundredths = Math.min(maxHundredths, Math.max(0, toHundredths(input.override.awarded)));
  const awarded = fromHundredths(awardedHundredths);
  const justification =
    String(input.override.justification ?? '').trim() ||
    `Teacher override by ${String(input.override.overriddenBy || 'teacher').slice(0, 80)}: ${row.id} set to ${awarded}/${row.maxMarks} (was ${row.awarded}).`;
  const status: MarkPointAuditRow['status'] =
    awarded >= row.maxMarks ? 'earned' : awarded > 0 ? 'partial' : 'lost';

  rows[targetIndex] = {
    ...row,
    proposed: Number(input.override.awarded) || 0,
    awarded,
    status,
    justification,
    reason: [row.reason, justification].filter(Boolean).join(' ').slice(0, 2000),
  };

  const questionScore = sumMarks(rows.map((entry) => entry.awarded));
  const questionMax = sumMarks(rows.map((entry) => entry.maxMarks));
  const paper = reconcilePaperScore([
    ...(input.paperQuestionScores ?? []).filter((entry) => entry.questionId !== questionId),
    { questionId, awarded: questionScore, maxMarks: questionMax },
  ]);

  return {
    rows,
    changedRow: rows[targetIndex],
    questionScore,
    questionMax,
    paperScore: paper.paperScore,
    paperMax: paper.paperMax,
    applied: true,
    reason: justification,
  };
}
