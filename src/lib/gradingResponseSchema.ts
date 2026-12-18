/**
 * Strict validation for AI grading responses. The model is asked for JSON, but
 * nothing trusts it: malformed, partial, duplicate or hallucinated question ids
 * are rejected so the caller can retry or fall back instead of saving garbage.
 */

export interface ValidatedCriterionSuggestion {
  criterion_id: string;
  suggested_marks: number;
  rationale: string;
}

export interface ValidatedGradeSuggestion {
  question_id: string;
  marks_awarded: number;
  feedback: string;
  criterion_suggestions: ValidatedCriterionSuggestion[];
}

export interface GradeValidationOptions {
  expectedQuestionIds?: string[];
  maxMarksByQuestion?: Record<string, number>;
}

export type GradeValidationResult =
  | { ok: true; grades: ValidatedGradeSuggestion[] }
  | { ok: false; errors: string[] };

function numberOf(value: unknown): number | null {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export function validateGradeResponse(
  raw: unknown,
  options: GradeValidationOptions = {},
): GradeValidationResult {
  if (!Array.isArray(raw)) return { ok: false, errors: ['grades must be an array.'] };

  const errors: string[] = [];
  const expected = options.expectedQuestionIds ? new Set(options.expectedQuestionIds) : null;
  const seen = new Set<string>();
  const grades: ValidatedGradeSuggestion[] = [];

  raw.forEach((item, index) => {
    if (!item || typeof item !== 'object') {
      errors.push(`grade[${index}] is not an object.`);
      return;
    }
    const record = item as Record<string, any>;
    const questionId = String(record.question_id || '').trim();
    if (!questionId) {
      errors.push(`grade[${index}].question_id is required.`);
      return;
    }
    if (seen.has(questionId)) errors.push(`Duplicate grade for "${questionId}".`);
    if (expected && !expected.has(questionId)) errors.push(`Unexpected question_id "${questionId}".`);

    const marks = numberOf(record.marks_awarded);
    if (marks === null || marks < 0) {
      errors.push(`grade[${index}].marks_awarded must be a non-negative number.`);
      return;
    }
    const maxMarks = options.maxMarksByQuestion?.[questionId];
    if (maxMarks != null && marks > maxMarks + 0.001) {
      errors.push(`grade[${index}] awards ${marks} > max ${maxMarks}.`);
      return;
    }

    if (record.criterion_suggestions != null && !Array.isArray(record.criterion_suggestions)) {
      errors.push(`grade[${index}].criterion_suggestions must be an array when present.`);
      return;
    }
    const criterionRaw = Array.isArray(record.criterion_suggestions)
      ? record.criterion_suggestions
      : [];
    const criterionSuggestions: ValidatedCriterionSuggestion[] = [];
    for (const criterion of criterionRaw) {
      // Invalid criterion entries are dropped, never trusted.
      if (!criterion || typeof criterion !== 'object') continue;
      const criterionId = String(criterion.criterion_id || '').trim();
      const suggested = numberOf(criterion.suggested_marks);
      if (!criterionId || suggested === null || suggested < 0) continue;
      criterionSuggestions.push({
        criterion_id: criterionId,
        suggested_marks: suggested,
        rationale: String(criterion.rationale || '').slice(0, 1200),
      });
    }

    seen.add(questionId);
    grades.push({
      question_id: questionId,
      marks_awarded: maxMarks != null ? Math.min(marks, maxMarks) : marks,
      feedback: typeof record.feedback === 'string' ? record.feedback.slice(0, 4000) : '',
      criterion_suggestions: criterionSuggestions,
    });
  });

  if (grades.length === 0 && errors.length === 0) errors.push('grades array is empty.');
  return errors.length > 0 ? { ok: false, errors: errors.slice(0, 8) } : { ok: true, grades };
}
