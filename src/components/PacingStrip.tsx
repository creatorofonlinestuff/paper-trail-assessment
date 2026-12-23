/**
 * Compact live pacing readout for the Builder canvas.
 *
 * Deterministic and local: it re-estimates on every question/mark/figure edit
 * and never calls the network. Detailed per-question breakdowns stay in the
 * estimator so this strip can remain a one-line status.
 */

import React, { useMemo } from 'react';
import { Badge } from './ui/pt-ui';
import {
  BOARD_PACING_PROFILES,
  estimateAssessmentPacing,
  pacingStatusLabel,
  pacingStatusTone,
  resolvePacingBoard,
  type PacingQuestionInput,
} from '../lib/pacing/pacingEstimator';

export interface PacingStripQuestion extends PacingQuestionInput {
  hasFigure?: boolean;
}

export function PacingStrip({
  questions,
  board,
  programme,
  declaredDurationMinutes,
}: {
  questions: PacingStripQuestion[];
  board: string;
  programme?: string;
  declaredDurationMinutes?: number;
}) {
  const report = useMemo(
    () =>
      estimateAssessmentPacing(questions, {
        board,
        programme,
        declaredDurationMinutes,
      }),
    [questions, board, programme, declaredDurationMinutes],
  );

  if (report.perQuestion.length === 0) return null;
  const bottlenecks = report.perQuestion.filter((question) => question.bottleneckFlag);
  const profile = BOARD_PACING_PROFILES[resolvePacingBoard(board, programme ?? '')];
  const declared = report.declaredDurationMinutes;

  return (
    <div
      className="pacing-strip"
      role="status"
      aria-live="polite"
      aria-label="Estimated paper pacing"
      title={report.drivers.join('\n')}
      style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center', marginTop: 8 }}
    >
      <Badge tone="accent">
        Est. {report.totalEstimatedMinutes} min
        {declared ? ` / ${declared} min` : ` / ${report.recommendedExamDurationMinutes} min`}
      </Badge>
      <Badge tone={pacingStatusTone(report.pacingStatus)}>{pacingStatusLabel(report.pacingStatus)}</Badge>
      <Badge tone="neutral">Difficulty {report.difficultyIndex}/10</Badge>
      <Badge tone="outline">{report.minutesPerMark} min/mark</Badge>
      <Badge tone="outline">{profile.name}</Badge>
      {bottlenecks.length > 0 && (
        <Badge tone="warning">
          {bottlenecks.length} bottleneck{bottlenecks.length > 1 ? 's' : ''}: {bottlenecks.map((entry) => entry.label).join(', ')}
        </Badge>
      )}
    </div>
  );
}
