/**
 * Live markscheme audit rows and an honest certainty indicator.
 *
 * The live result and grader screens have criterion totals and feedback but not
 * the full model rationale. This module turns that available evidence into
 * audit rows without inventing point-level evidence, and states plainly what
 * was deterministic, rubric-matched, or needs a human.
 */

import type { MarkPointAuditRow } from './markPointAudit';

export type CertaintyLevel = 'deterministic' | 'rubric' | 'review';

export interface CertaintyInput {
  objective?: boolean;
  hasAiSuggestion?: boolean;
  hasUnresolvedCriterion?: boolean;
  ambiguousEvidence?: boolean;
  fractionMarks?: boolean;
  feedback?: string;
}

export interface GradingCertainty {
  level: CertaintyLevel;
  label: string;
  tone: 'success' | 'info' | 'warning';
  studentMessage: string;
  teacherMessage: string;
  reasons: string[];
}

export interface LiveCriterion {
  id?: string;
  criterion_id?: string;
  name?: string;
  max_marks?: number;
  marks_awarded?: number | null;
}

export interface LiveAuditInput {
  criteria?: LiveCriterion[];
  awardedByCriterion?: Record<string, number>;
  feedback?: string;
  studentAnswer?: string;
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

function clean(value: unknown, max = 200): string {
  return String(value ?? '')
    .replace(/\u0000/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

export function buildLiveAuditRows(input: LiveAuditInput): MarkPointAuditRow[] {
  const answer = clean(input.studentAnswer, 400);
  const evidence = answer ? `Response excerpt: “${answer.slice(0, 180)}${answer.length > 180 ? '…' : ''}”` : '';
  return (input.criteria ?? []).map((criterion, index) => {
    const id = clean(criterion.id ?? criterion.criterion_id ?? `criterion-${index + 1}`, 80);
    const name = clean(criterion.name ?? `Criterion ${index + 1}`, 120);
    const maxMarks = Math.max(0, Number(criterion.max_marks) || 0);
    const rawAwarded =
      criterion.marks_awarded ??
      input.awardedByCriterion?.[id] ??
      input.awardedByCriterion?.[name];
    const pending = rawAwarded == null || !Number.isFinite(Number(rawAwarded));
    const awarded = pending ? 0 : clamp(Number(rawAwarded), 0, maxMarks);
    const status: MarkPointAuditRow['status'] = pending
      ? 'unsubstantiated'
      : awarded >= maxMarks
        ? 'earned'
        : awarded > 0
          ? 'partial'
          : 'lost';
    return {
      id,
      criterion: name,
      code: 'C',
      maxMarks,
      proposed: pending ? 0 : Number(rawAwarded),
      awarded,
      status,
      evidence: awarded > 0 && evidence ? evidence : pending ? 'No criterion score recorded yet.' : 'No credited evidence recorded for this criterion.',
      reason: pending
        ? 'Awaiting criterion scoring from the teacher or rubric evaluation.'
        : awarded >= maxMarks
          ? 'Full criterion credit recorded.'
          : awarded > 0
            ? `Partial credit (${awarded}/${maxMarks}); at least one criterion strand is incomplete.`
            : 'No criterion credit recorded.',
      howToEarn: `Address every strand of ${name} and support it with evidence from the stimulus.`,
      justification:
        awarded > 0
          ? `${awarded}/${maxMarks} awarded for ${name}; the recorded evidence supports this criterion strand.`
          : `${name} is worth ${maxMarks}; no credited evidence was recorded, so the mark stays at 0.`,
    };
  });
}

export function gradingCertainty(input: CertaintyInput): GradingCertainty {
  const feedback = String(input.feedback ?? '');
  const ambiguousEvidence =
    input.ambiguousEvidence === true ||
    input.fractionMarks === true ||
    /ocr|diagram|handwrit|borderline|ambiguous|unclear|needs? review|partial(?:ly)? interpret/i.test(feedback);
  const reasons: string[] = [];
  if (input.hasUnresolvedCriterion) reasons.push('At least one criterion has no finalized score.');
  if (ambiguousEvidence) reasons.push('The evidence involves interpretation (diagram, OCR, rounding or borderline wording).');
  if (input.objective) reasons.push('Objective answer key match.');
  if (input.hasAiSuggestion) reasons.push('AI rubric draft present; a teacher remains the authority.');

  if (input.hasUnresolvedCriterion || ambiguousEvidence) {
    return {
      level: 'review',
      label: 'Flagged for Teacher Review',
      tone: 'warning',
      studentMessage:
        'Most of your answer was checked, but part of it needs a human look (for example a diagram, handwriting, or a borderline justification). Nothing is final yet.',
      teacherMessage:
        'Unresolved criterion, interpreted evidence, or borderline rounding. Confirm the mark before publishing.',
      reasons,
    };
  }
  if (input.objective && !input.hasAiSuggestion) {
    return {
      level: 'deterministic',
      label: 'High Certainty — Deterministic Match',
      tone: 'success',
      studentMessage: 'Your answer matched the verified key exactly; nothing ambiguous was involved.',
      teacherMessage: 'Objective key match. No rubric interpretation was needed.',
      reasons,
    };
  }
  return {
    level: 'rubric',
    label: 'Verified Rubric Match',
    tone: 'info',
    studentMessage:
      'Each mark was matched against the rubric with evidence from your answer. A teacher can still review or adjust it.',
    teacherMessage: 'Point-by-point rubric match. Spot-check borderline wording before publishing.',
    reasons,
  };
}
