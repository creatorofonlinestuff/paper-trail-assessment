/**
 * Strict grading loop.
 *
 * Wraps `auditMarkPoints({ requireJustification: true })` with the rules a
 * model-proposed grade must satisfy before it can be saved:
 *
 * - the cited mark code must exist in the question's audited rubric,
 * - the awarded mark can never exceed that point's tariff,
 * - an awarded mark needs quoted evidence AND a concrete justification,
 * - every total is reconciled in exact hundredths.
 *
 * Nothing here trusts the model's total; the audited point sum is authoritative.
 */

import {
  auditMarkPoints,
  type MarkPointAuditResult,
  type MarkPointAuditRow,
  type MarkPointInput,
  type MarkPointIssue,
} from './markPointAudit.ts';
import { fromHundredths, reconcilePaperScore, sumMarks, toHundredths, type PaperScoreReconciliation } from './exactMarks.ts';
import { GradingTelemetry, type GradingTelemetryCounter } from './gradingTelemetry.ts';

export interface StrictRubricPoint {
  id: string;
  code: string;
  maxMarks: number;
  criterion?: string;
  howToEarn?: string;
  justification?: string;
}

export interface ProposedMarkPoint {
  id: string;
  code?: string;
  awarded: number;
  evidence?: string;
  reason?: string;
  justification?: string;
  dependsOn?: string[];
}

export interface StrictGradeInput {
  questionId: string;
  maxMarks: number;
  rubricPoints: StrictRubricPoint[];
  proposedPoints: ProposedMarkPoint[];
  declaredTotal?: number;
  minimumJustificationChars?: number;
  telemetry?: GradingTelemetry;
}

export interface StrictGradeOutcome {
  questionId: string;
  maxMarks: number;
  awarded: number;
  exact: { awardedHundredths: number; maxHundredths: number };
  rows: MarkPointAuditRow[];
  audit: MarkPointAuditResult;
  withheldCount: number;
  marksWithheld: number;
  unknownCodes: string[];
  issues: MarkPointIssue[];
  needsReview: boolean;
  telemetryDelta: Partial<Record<GradingTelemetryCounter, number>>;
}

const DEFAULT_MIN_JUSTIFICATION = 12;

function normalizeCode(value: unknown): string {
  return String(value ?? '').trim().toUpperCase().replace(/\s+/g, '');
}

/** Leading letter family: M1 -> M, ECF2 -> ECF, C -> C. */
export function markCodeFamily(code: unknown): string {
  const normalized = normalizeCode(code);
  const match = normalized.match(/^[A-Z]+/);
  return match ? match[0] : normalized;
}

function rubricCodeSet(rubricPoints: StrictRubricPoint[]): Set<string> {
  const codes = new Set<string>();
  for (const point of rubricPoints) {
    const code = normalizeCode(point.code);
    if (!code) continue;
    codes.add(code);
    codes.add(markCodeFamily(code));
  }
  return codes;
}

export function isKnownMarkCode(code: unknown, rubricPoints: StrictRubricPoint[]): boolean {
  const normalized = normalizeCode(code);
  if (!normalized) return false;
  const codes = rubricCodeSet(rubricPoints);
  return codes.has(normalized) || codes.has(markCodeFamily(normalized));
}

function matchRubricPoint(
  proposed: ProposedMarkPoint,
  rubricPoints: StrictRubricPoint[],
): StrictRubricPoint | null {
  const id = String(proposed.id ?? '').trim().toLowerCase();
  if (!id) return null;
  return rubricPoints.find((point) => String(point.id ?? '').trim().toLowerCase() === id) ?? null;
}

function telemetryDelta(
  telemetry: GradingTelemetry,
  before: Partial<Record<GradingTelemetryCounter, number>>,
): Partial<Record<GradingTelemetryCounter, number>> {
  const after = telemetry.snapshot().counters;
  const delta: Partial<Record<GradingTelemetryCounter, number>> = {};
  for (const [counter, value] of Object.entries(after) as Array<[GradingTelemetryCounter, number]>) {
    const previous = before[counter] ?? 0;
    if (value !== previous) delta[counter] = value - previous;
  }
  return delta;
}

/**
 * Audits one question's proposed mark points against its rubric.
 * Unknown codes and unsubstantiated marks are stripped, never saved.
 */
export function strictAuditQuestionGrade(input: StrictGradeInput): StrictGradeOutcome {
  const telemetry = input.telemetry ?? new GradingTelemetry();
  const before = telemetry.snapshot().counters;
  const rubricPoints = Array.isArray(input.rubricPoints) ? input.rubricPoints : [];
  const maxMarks = Math.max(0, Number(input.maxMarks) || 0);
  const unknownCodes: string[] = [];
  let unknownHundredths = 0;

  interface Aggregated {
    rubric: StrictRubricPoint;
    awarded: number;
    evidence: string[];
    reason: string[];
    justification: string[];
    codes: string[];
    dependsOn: string[];
  }
  const aggregated = new Map<string, Aggregated>();

  for (const proposed of Array.isArray(input.proposedPoints) ? input.proposedPoints : []) {
    if (!proposed) continue;
    const known = isKnownMarkCode(proposed.code, rubricPoints);
    const rubric = matchRubricPoint(proposed, rubricPoints);
    if (!rubric || (!known && proposed.code)) {
      const code = normalizeCode(proposed.code) || String(proposed.id ?? '').trim() || 'UNKNOWN';
      unknownCodes.push(code);
      unknownHundredths += toHundredths(Math.max(0, Number(proposed.awarded) || 0));
      continue;
    }
    const key = rubric.id;
    const existing = aggregated.get(key);
    const awarded = Math.max(0, Number(proposed.awarded) || 0);
    const evidence = String(proposed.evidence ?? '').trim();
    const reason = String(proposed.reason ?? '').trim();
    const justification = String(proposed.justification ?? reason).trim();
    const code = normalizeCode(proposed.code) || normalizeCode(rubric.code);
    const dependsOn = (proposed.dependsOn ?? []).map(String);
    if (existing) {
      existing.awarded += awarded;
      if (evidence) existing.evidence.push(evidence);
      if (reason) existing.reason.push(reason);
      if (justification) existing.justification.push(justification);
      existing.codes.push(code);
      existing.dependsOn.push(...dependsOn);
    } else {
      aggregated.set(key, {
        rubric,
        awarded,
        evidence: evidence ? [evidence] : [],
        reason: reason ? [reason] : [],
        justification: justification ? [justification] : [],
        codes: [code],
        dependsOn,
      });
    }
  }

  const markPointInputs: MarkPointInput[] = [...aggregated.values()]
    .sort((left, right) => String(left.rubric.id).localeCompare(String(right.rubric.id)))
    .map((entry) => ({
      id: entry.rubric.id,
      criterion: entry.rubric.criterion,
      code: (entry.rubric.code || entry.codes[0] || 'C').toUpperCase().slice(0, 3) as MarkPointInput['code'],
      maxMarks: Math.max(0, Number(entry.rubric.maxMarks) || 0),
      awarded: Math.max(0, entry.awarded),
      evidence: entry.evidence.join(' '),
      reason: entry.reason.join(' '),
      justification: entry.justification.join(' '),
      howToEarn: entry.rubric.howToEarn,
      dependsOn: [...new Set(entry.dependsOn)],
    }));

  const audit = auditMarkPoints(markPointInputs, {
    questionMax: maxMarks,
    declaredTotal: input.declaredTotal,
    requireJustification: true,
    minimumJustificationChars: input.minimumJustificationChars ?? DEFAULT_MIN_JUSTIFICATION,
    requireEvidence: true,
  });

  const withheldRows = audit.rows.filter(
    (row) =>
      row.awarded < row.proposed &&
      (row.status === 'unsubstantiated' || row.status === 'clamped' || row.status === 'ecf-unavailable'),
  );
  const marksWithheld = sumMarks([
    ...withheldRows.map((row) => row.proposed - row.awarded),
    fromHundredths(unknownHundredths),
  ]);
  const withheldCount = withheldRows.length + unknownCodes.length;

  if (unknownCodes.length > 0) telemetry.increment('unknown_mark_code', unknownCodes.length);
  if (withheldRows.some((row) => row.status === 'unsubstantiated')) telemetry.increment('missing_justification');
  if (withheldRows.some((row) => row.status === 'clamped')) telemetry.increment('tariff_clamped');
  if (withheldCount > 0) telemetry.increment('rubric_audit_withheld');
  if (marksWithheld > 0) telemetry.increment('marks_withheld', Math.round(marksWithheld * 100));
  telemetry.increment('questions_audited');

  const awarded = sumMarks(audit.rows.map((row) => row.awarded));

  return {
    questionId: String(input.questionId ?? ''),
    maxMarks,
    awarded,
    exact: { awardedHundredths: toHundredths(awarded), maxHundredths: toHundredths(maxMarks) },
    rows: audit.rows,
    audit,
    withheldCount,
    marksWithheld,
    unknownCodes: [...new Set(unknownCodes)].sort(),
    issues: audit.issues,
    needsReview: withheldCount > 0 || audit.issues.some((issue) => issue.severity === 'error'),
    telemetryDelta: telemetryDelta(telemetry, before),
  };
}

export interface StrictPaperOutcome {
  questions: StrictGradeOutcome[];
  reconciliation: PaperScoreReconciliation;
  paperScore: number;
  paperMax: number;
  needsReview: boolean;
}

/** Audits a whole paper and reconciles question scores into the paper total. */
export function strictAuditPaperGrades(
  inputs: StrictGradeInput[],
  telemetry?: GradingTelemetry,
): StrictPaperOutcome {
  const shared = telemetry ?? new GradingTelemetry();
  const questions = (inputs ?? []).map((input) => strictAuditQuestionGrade({ ...input, telemetry: shared }));
  const reconciliation = reconcilePaperScore(
    questions.map((question) => ({
      questionId: question.questionId,
      awarded: question.awarded,
      maxMarks: question.maxMarks,
    })),
  );
  if (reconciliation.consistent) shared.increment('paper_totals_reconciled');
  return {
    questions,
    reconciliation,
    paperScore: reconciliation.paperScore,
    paperMax: reconciliation.paperMax,
    needsReview: questions.some((question) => question.needsReview) || !reconciliation.consistent,
  };
}

/** Renders the withheld reasons for a structured server log line. */
export function withheldAuditSummary(outcomes: StrictGradeOutcome[]): Record<string, unknown> {
  const withheld = outcomes.filter((outcome) => outcome.withheldCount > 0);
  return {
    rubric_audit_withheld: withheld.reduce((sum, outcome) => sum + outcome.withheldCount, 0),
    marks_withheld: fromHundredths(withheld.reduce((sum, outcome) => sum + toHundredths(outcome.marksWithheld), 0)),
    questions: withheld.map((outcome) => ({
      question_id: outcome.questionId,
      withheld: outcome.withheldCount,
      unknown_codes: outcome.unknownCodes,
    })),
  };
}
