/**
 * Deterministic handler for the `/api/ai-learning` grading tasks.
 *
 * The route injects the real AI gateway; tests inject a fake one. In both
 * cases the rules live here: temperature is always 0, the model's JSON is
 * validated against the markscheme, every awarded mark is re-audited against
 * the rubric (valid mark code, tariff, quoted evidence, concrete
 * justification), a failed response is retried exactly once with an explicit
 * critique, and a final failure degrades honestly instead of saving
 * unreviewed marks.
 */

import {
  buildGradingAssistPrompt,
  buildWholePaperGradingPrompt,
  parseGradingAssistResponse,
  parseWholePaperGradingResponse,
  type GradingAssistRequest,
} from './learningAiContract.ts';
import { gradingTelemetry } from './gradingTelemetry.ts';
import {
  strictAuditPaperGrades,
  strictAuditQuestionGrade,
  withheldAuditSummary,
  type StrictGradeInput,
  type StrictRubricPoint,
} from './strictGradingLoop.ts';

export interface LearningGatewayRequest {
  task: 'grading_evaluation';
  prompt: string;
  temperature: number;
  maxTokens: number;
}

export interface LearningGatewayResult {
  data: unknown;
  provider?: string;
  model?: string;
}

export type LearningGateway = (request: LearningGatewayRequest) => Promise<LearningGatewayResult>;

export interface LearningAiResult {
  status: number;
  payload: Record<string, unknown>;
}

const MAX_ATTEMPTS = 2;

function offline(reason: string, extra: Record<string, unknown> = {}): LearningAiResult {
  return {
    status: 200,
    payload: {
      offlineFallback: true,
      provider: 'local',
      fallbackNotice: reason,
      ...extra,
    },
  };
}

function rubricFromCriteria(
  criteria: Array<{ criterion_id?: string; max_marks?: number }> | undefined,
  fallbackId: string,
  fallbackMax: number,
): StrictRubricPoint[] {
  const points = (criteria ?? [])
    .map((criterion) => ({
      id: String(criterion?.criterion_id ?? '').trim(),
      code: 'C',
      maxMarks: Math.max(0, Number(criterion?.max_marks) || 0),
      criterion: String(criterion?.criterion_id ?? '').trim(),
      howToEarn: 'Meet the criterion descriptor with evidence from the response.',
    }))
    .filter((point) => point.id);
  return points.length
    ? points
    : [{ id: fallbackId, code: 'C', maxMarks: Math.max(0, fallbackMax), criterion: 'Question', howToEarn: 'Meet the question demand.' }];
}

function logWithheld(summary: Record<string, unknown>): void {
  if (Number(summary.rubric_audit_withheld) > 0) {
    console.warn('[grading] rubric_audit_withheld', JSON.stringify(summary));
  }
}

export async function handleLearningAiRequest(
  body: Record<string, unknown>,
  gateway: LearningGateway,
): Promise<LearningAiResult> {
  const task = String(body?.task || '').trim();
  if (task !== 'grading_assist' && task !== 'grade_whole_paper') {
    return {
      status: 404,
      payload: { error: 'This learning task is not handled by the local deterministic gateway.', task },
    };
  }

  try {
    if (task === 'grading_assist') {
      const request: GradingAssistRequest = {
        ...body,
        marks: Math.max(0, Number(body?.marks) || 0),
        criteria: Array.isArray(body?.criteria) ? body.criteria : [],
      };
      const rubric = rubricFromCriteria(request.criteria, 'Q1', request.marks ?? 0);
      let critique = '';
      let lastErrors: string[] = [];
      for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
        const result = await gateway({
          task: 'grading_evaluation',
          prompt: [buildGradingAssistPrompt(request), critique].filter(Boolean).join('\n\n'),
          temperature: 0,
          maxTokens: 1800,
        });
        const parsed = parseGradingAssistResponse(result.data, {
          maxMarks: request.marks ?? 0,
          criteria: request.criteria,
        });
        if (!parsed.ok) {
          lastErrors = parsed.errors;
          critique = `STRICT CRITIQUE of your previous JSON: ${parsed.errors.join(' ')} Return corrected JSON only.`;
          continue;
        }

        const linked = (request.criteria ?? []).length > 0;
        const proposed = linked
          ? parsed.suggestion.criterion_suggestions.map((entry) => ({
              id: entry.criterion_id,
              code: 'C',
              awarded: entry.suggested_marks,
              evidence: entry.rationale,
              justification: entry.rationale,
            }))
          : [
              {
                id: rubric[0].id,
                code: 'C',
                awarded: parsed.suggestion.suggested_marks,
                evidence: parsed.suggestion.feedback,
                justification: parsed.suggestion.feedback,
              },
            ];
        const strict = strictAuditQuestionGrade({
          questionId: 'grading_assist',
          maxMarks: request.marks ?? 0,
          rubricPoints: rubric,
          proposedPoints: proposed,
          declaredTotal: parsed.suggestion.suggested_marks,
          telemetry: gradingTelemetry,
        });

        if (strict.withheldCount > 0 && attempt < MAX_ATTEMPTS) {
          lastErrors = [
            `${strict.withheldCount} mark(s) were withheld: a rubric-valid mark code, a tariff within the maximum, quoted evidence and a concrete justification are all required.`,
          ];
          critique = `STRICT CRITIQUE of your previous JSON: ${lastErrors.join(' ')} Return corrected JSON only.`;
          continue;
        }

        const suggestion = {
          suggested_marks: strict.awarded,
          feedback: parsed.suggestion.feedback,
          criterion_suggestions: linked
            ? strict.rows.map((row) => ({
                criterion_id: row.id,
                suggested_marks: row.awarded,
                rationale: row.justification || row.reason,
              }))
            : [],
        };
        return {
          status: 200,
          payload: {
            ok: true,
            provider: result.provider,
            model: result.model,
            suggestion,
            rubricAudit: {
              withheld: strict.withheldCount,
              unknownCodes: strict.unknownCodes,
              needsReview: strict.needsReview,
              awarded: strict.awarded,
              maxMarks: strict.maxMarks,
            },
          },
        };
      }
      return offline('The grading model could not produce a reconciled point-by-point response.', {
        errors: lastErrors,
      });
    }

    const items = Array.isArray(body?.items) ? body.items.slice(0, 40) : [];
    if (!items.length) return { status: 400, payload: { error: 'At least one item is required.' } };
    const expectedQuestionIds = items.map((item: any) => String(item?.question_id || '')).filter(Boolean);
    const maxMarksByQuestion = Object.fromEntries(
      items.map((item: any) => [String(item?.question_id || ''), Number(item?.marks) || 0]),
    );
    const maxMarksByCriterion = Object.fromEntries(
      items.map((item: any) => [
        String(item?.question_id || ''),
        Object.fromEntries(
          (Array.isArray(item?.criteria) ? item.criteria : []).map((criterion: any) => [
            String(criterion?.criterion_id || ''),
            Number(criterion?.max_marks) || 0,
          ]),
        ),
      ]),
    );
    let critique = '';
    let lastErrors: string[] = [];
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
      const result = await gateway({
        task: 'grading_evaluation',
        prompt: [
          buildWholePaperGradingPrompt({
            paper_title: body?.paper_title as string | undefined,
            student_name: body?.student_name as string | undefined,
            items,
            custom_prompt: body?.custom_prompt as string | undefined,
            board: body?.board as string | undefined,
            ib_programme: body?.ib_programme as string | undefined,
          }),
          critique,
        ]
          .filter(Boolean)
          .join('\n\n'),
        temperature: 0,
        maxTokens: 6000,
      });
      const parsed = parseWholePaperGradingResponse(result.data, {
        expectedQuestionIds,
        maxMarksByQuestion,
        maxMarksByCriterion,
      });
      if (!parsed.ok) {
        lastErrors = parsed.errors;
        critique = `STRICT CRITIQUE of your previous JSON: ${parsed.errors.join(' ')} Correct every point and return the complete JSON.`;
        continue;
      }

      const strictInputs: StrictGradeInput[] = parsed.grades.map((grade) => {
        const item = items.find((entry: any) => String(entry?.question_id) === grade.question_id);
        const criteria = Array.isArray(item?.criteria) ? item.criteria : [];
        const rubric = rubricFromCriteria(
          criteria,
          `${grade.question_id}:Q1`,
          maxMarksByQuestion[grade.question_id] ?? 0,
        );
        const proposed = grade.criterion_suggestions.length
          ? grade.criterion_suggestions.map((entry) => ({
              id: entry.criterion_id,
              code: 'C',
              awarded: entry.suggested_marks,
              evidence: entry.rationale,
              justification: entry.rationale,
            }))
          : [
              {
                id: rubric[0].id,
                code: 'C',
                awarded: grade.marks_awarded,
                evidence: grade.feedback,
                justification: grade.feedback,
              },
            ];
        return {
          questionId: grade.question_id,
          maxMarks: maxMarksByQuestion[grade.question_id] ?? 0,
          rubricPoints: rubric,
          proposedPoints: proposed,
          declaredTotal: grade.marks_awarded,
        };
      });
      const paper = strictAuditPaperGrades(strictInputs, gradingTelemetry);
      const summary = withheldAuditSummary(paper.questions);

      if (paper.needsReview && attempt < MAX_ATTEMPTS) {
        logWithheld(summary);
        lastErrors = [
          'Some marks were withheld or a question total contradicted its audited points. Every mark needs a rubric-valid code, a tariff within the maximum, quoted evidence and a concrete justification, and the totals must agree exactly.',
        ];
        critique = `STRICT CRITIQUE of your previous JSON: ${lastErrors.join(' ')} Return corrected JSON.`;
        continue;
      }

      logWithheld(summary);
      const auditedGrades = parsed.grades.map((grade, index) => {
        const outcome = paper.questions[index];
        const item = items.find((entry: any) => String(entry?.question_id) === grade.question_id);
        const linked = Array.isArray(item?.criteria) && item.criteria.length > 0;
        return {
          ...grade,
          marks_awarded: outcome?.awarded ?? 0,
          criterion_suggestions: linked
            ? (outcome?.rows ?? []).map((row) => ({
                criterion_id: row.id,
                suggested_marks: row.awarded,
                rationale: row.justification || row.reason,
              }))
            : [],
        };
      });
      return {
        status: 200,
        payload: {
          ok: true,
          provider: result.provider,
          model: result.model,
          grades: auditedGrades,
          rubricAudit: {
            paperScore: paper.paperScore,
            paperMax: paper.paperMax,
            needsReview: paper.needsReview,
            withheld: summary.rubric_audit_withheld ?? 0,
            marksWithheld: summary.marks_withheld ?? 0,
          },
        },
      };
    }
    return offline('Smart grading could not produce a reconciled point-by-point response.', {
      errors: lastErrors,
    });
  } catch (error: any) {
    return offline(String(error?.message || 'The grading gateway is unavailable right now.'));
  }
}
