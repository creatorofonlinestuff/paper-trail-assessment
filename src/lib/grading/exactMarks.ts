/**
 * Exact mark arithmetic.
 *
 * Marks arrive as floats (0.5, 0.25, 1/3) and ordinary addition drifts:
 * 0.1 + 0.2 !== 0.3. Every total is therefore accumulated as integer
 * hundredths and converted back once, so point sums, question scores and paper
 * scores reconcile bit-for-bit.
 */

export const MARK_SCALE = 100;

export function toHundredths(value: unknown): number {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return 0;
  return Math.round(numeric * MARK_SCALE);
}

export function fromHundredths(value: number): number {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return 0;
  return Math.round(numeric) / MARK_SCALE;
}

export function sumMarks(values: Array<number | string | null | undefined>): number {
  return fromHundredths((values ?? []).reduce<number>((sum, value) => sum + toHundredths(value), 0));
}

export interface QuestionScoreInput {
  questionId: string;
  awarded: number;
  maxMarks: number;
}

export interface ReconciledQuestionScore extends QuestionScoreInput {
  awarded: number;
  maxMarks: number;
  capped: boolean;
}

export interface PaperScoreReconciliation {
  paperScore: number;
  paperMax: number;
  perQuestion: ReconciledQuestionScore[];
  /** True when no question had to be capped and the exact sums agree. */
  consistent: boolean;
  hundredths: { awarded: number; max: number };
}

/** Caps each question at its maximum and sums the paper in hundredths. */
export function reconcilePaperScore(questionScores: QuestionScoreInput[]): PaperScoreReconciliation {
  let awardedTotal = 0;
  let maxTotal = 0;
  let cappedAny = false;
  const perQuestion = (questionScores ?? []).map((entry) => {
    const maxHundredths = Math.max(0, toHundredths(entry.maxMarks));
    const rawHundredths = toHundredths(entry.awarded);
    const awardedHundredths = Math.min(maxHundredths, Math.max(0, rawHundredths));
    const capped = awardedHundredths !== rawHundredths;
    if (capped) cappedAny = true;
    awardedTotal += awardedHundredths;
    maxTotal += maxHundredths;
    return {
      questionId: String(entry.questionId ?? ''),
      awarded: fromHundredths(awardedHundredths),
      maxMarks: fromHundredths(maxHundredths),
      capped,
    };
  });
  return {
    paperScore: fromHundredths(awardedTotal),
    paperMax: fromHundredths(maxTotal),
    perQuestion,
    consistent: !cappedAny,
    hundredths: { awarded: awardedTotal, max: maxTotal },
  };
}

/** Exact equality for two mark values (avoids 0.1 + 0.2 vs 0.3 false negatives). */
export function marksEqual(left: unknown, right: unknown): boolean {
  return toHundredths(left) === toHundredths(right);
}
