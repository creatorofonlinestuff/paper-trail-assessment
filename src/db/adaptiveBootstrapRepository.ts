/**
 * Schema v15 adaptive cold start.
 *
 * A published assessment is converted into 2D MIRT priors the first time an
 * adaptive session is requested, so "No calibrated items" is never the default
 * for a real paper. Empirical calibration later refines these bootstrap rows.
 */

import { asc, eq } from 'drizzle-orm';
import { db } from './index.ts';
import { assessments, itemCalibrationParams, questions } from './schema.ts';
import {
  answerOptionIndex,
  bootstrapCalibrationParamsForAssessment,
  difficultyForMarks,
  optionTexts,
  type PublishableAssessmentItem,
} from '../lib/psychometrics/adaptiveBootstrap.ts';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface BootstrapCalibrationResult {
  seeded: number;
  skipped: boolean;
}

export async function ensureAdaptiveCalibration(assessmentId: string): Promise<BootstrapCalibrationResult> {
  if (!UUID_PATTERN.test(String(assessmentId ?? ''))) return { seeded: 0, skipped: true };

  const existing = await db
    .select({ itemId: itemCalibrationParams.itemId })
    .from(itemCalibrationParams)
    .where(eq(itemCalibrationParams.assessmentId, assessmentId))
    .limit(1);
  if (existing.length > 0) return { seeded: 0, skipped: true };

  const [assessment] = await db
    .select({
      subjectId: assessments.subjectId,
      termId: assessments.termId,
      curriculumTopicId: assessments.curriculumTopicId,
    })
    .from(assessments)
    .where(eq(assessments.id, assessmentId))
    .limit(1);
  if (!assessment) return { seeded: 0, skipped: true };

  const questionRows = await db
    .select()
    .from(questions)
    .where(eq(questions.assessmentId, assessmentId))
    .orderBy(asc(questions.position));
  if (questionRows.length === 0) return { seeded: 0, skipped: true };

  const items: PublishableAssessmentItem[] = questionRows.map((question) => {
    const options = optionTexts(question.options);
    return {
      itemId: question.id,
      paperId: assessmentId,
      subjectId: assessment.subjectId,
      termId: assessment.termId,
      topicId: assessment.curriculumTopicId,
      topicTitle: question.label ? `Q${question.label}` : question.prompt.slice(0, 80),
      difficulty: difficultyForMarks(Number(question.marks) || 1),
      optionCount: options.length,
    };
  });

  const bootstrapped = bootstrapCalibrationParamsForAssessment(items);
  const values = bootstrapped.map((row, index) => {
    const question = questionRows[index];
    const options = optionTexts(question.options);
    return {
      itemId: row.itemId,
      assessmentId,
      topic: row.topic,
      promptText: question.prompt,
      optionsJson: options,
      correctOptionIndex: answerOptionIndex(question.answerKey, options),
      a1: row.a1,
      a2: row.a2,
      d: row.d,
      c: row.c,
      exposureRate: row.exposureRate,
      exposureCount: 0,
      maxExposureCount: 40,
      driftFlag: row.driftFlag,
      etsDifGrade: row.etsDifGrade,
      quarantined: row.quarantined,
      subjectId: row.subjectId,
      termId: row.termId,
      curriculumTopicId: row.topicId,
      calibrationSource: row.calibrationSource,
    };
  });

  await db.insert(itemCalibrationParams).values(values).onConflictDoNothing();
  return { seeded: values.length, skipped: false };
}
