/**
 * Point-by-point markscheme auditing.
 *
 * The model may propose marks, but this layer decides what is admissible:
 * every awarded point needs quoted student evidence, no point can exceed its
 * maximum, ECF is only granted when the original error is actually lost, and
 * the final total is always the sum of audited points - never the model's
 * declared total.
 */

export type MarkPointCode = 'M' | 'A' | 'R' | 'B' | 'C' | 'ECF';

export type MarkPointStatus =
  | 'earned'
  | 'lost'
  | 'partial'
  | 'clamped'
  | 'unsubstantiated'
  | 'ecf-applied'
  | 'ecf-unavailable';

export interface MarkPointInput {
  id: string;
  criterion?: string;
  code: MarkPointCode;
  maxMarks: number;
  awarded: number;
  evidence?: string;
  reason?: string;
  howToEarn?: string;
  /** Why this mark exists and what evidence earns it - one line per mark point. */
  justification?: string;
  dependsOn?: string[];
}

export interface MarkPointAuditRow {
  id: string;
  criterion: string;
  code: MarkPointCode;
  maxMarks: number;
  proposed: number;
  awarded: number;
  status: MarkPointStatus;
  evidence: string;
  reason: string;
  howToEarn: string;
  justification: string;
}

export interface MarkPointIssue {
  severity: 'error' | 'warning';
  code: string;
  pointId?: string;
  message: string;
}

export interface MarkPointAuditResult {
  ok: boolean;
  rows: MarkPointAuditRow[];
  totalAwarded: number;
  maxMarks: number;
  byCode: Record<string, number>;
  issues: MarkPointIssue[];
  reconciledTotal: number;
}

export interface MarkPointAuditOptions {
  questionMax?: number;
  declaredTotal?: number;
  requireEvidence?: boolean;
  requireJustification?: boolean;
  minimumJustificationChars?: number;
  allowEcf?: boolean;
  minimumEvidenceChars?: number;
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

export function auditMarkPoints(
  points: MarkPointInput[],
  options: MarkPointAuditOptions = {},
): MarkPointAuditResult {
  const requireEvidence = options.requireEvidence !== false;
  const requireJustification = options.requireJustification === true;
  const allowEcf = options.allowEcf !== false;
  const minimumEvidence = Math.max(1, options.minimumEvidenceChars ?? 1);
  const minimumJustification = Math.max(1, options.minimumJustificationChars ?? 20);
  const issues: MarkPointIssue[] = [];
  const rows: MarkPointAuditRow[] = [];
  const seen = new Set<string>();

  for (const point of points ?? []) {
    const id = String(point.id ?? '').trim();
    if (!id) {
      issues.push({ severity: 'error', code: 'missing_id', message: 'A mark point has no id.' });
      continue;
    }
    if (seen.has(id)) {
      issues.push({ severity: 'error', code: 'duplicate_id', pointId: id, message: `Duplicate mark point "${id}" was ignored.` });
      continue;
    }
    seen.add(id);
    const maxMarks = Math.max(0, Number(point.maxMarks) || 0);
    if (maxMarks <= 0) {
      issues.push({ severity: 'warning', code: 'zero_max', pointId: id, message: `"${id}" has no maximum and was ignored.` });
      continue;
    }
    const proposed = Number(point.awarded);
    let awarded = Number.isFinite(proposed) ? proposed : 0;
    let status: MarkPointStatus = awarded > 0 ? 'earned' : 'lost';
    let reason = String(point.reason ?? '').trim();
    const evidence = String(point.evidence ?? '').trim();
    const justification = String(point.justification ?? '').trim();

    const clamped = clamp(awarded, 0, maxMarks);
    if (clamped !== awarded) {
      issues.push({
        severity: 'warning',
        code: 'awarded_clamped',
        pointId: id,
        message: `"${id}" proposed ${awarded} but its maximum is ${maxMarks}; clamped to ${clamped}.`,
      });
      awarded = clamped;
      status = 'clamped';
    }

    if (awarded > 0 && requireEvidence && evidence.length < minimumEvidence) {
      issues.push({
        severity: 'warning',
        code: 'missing_evidence',
        pointId: id,
        message: `"${id}" was proposed ${awarded} without quoted evidence; the mark was withheld.`,
      });
      awarded = 0;
      status = 'unsubstantiated';
      reason = [reason, 'No evidence quoted from the student response.'].filter(Boolean).join(' ');
    }

    if (awarded > 0 && requireJustification && justification.length < minimumJustification) {
      issues.push({
        severity: 'warning',
        code: 'missing_justification',
        pointId: id,
        message: `"${id}" was proposed ${awarded} without a mark-by-mark justification; the mark was withheld.`,
      });
      awarded = 0;
      status = 'unsubstantiated';
      reason = [reason, 'No justification anchored the mark to the evidence.'].filter(Boolean).join(' ');
    }

    if (point.code === 'ECF' && awarded > 0) {
      if (!allowEcf) {
        awarded = 0;
        status = 'ecf-unavailable';
        reason = [reason, 'ECF is disabled for this question.'].filter(Boolean).join(' ');
      } else {
        const dependencies = (point.dependsOn ?? []).map(String);
        if (!dependencies.length) {
          awarded = 0;
          status = 'ecf-unavailable';
          reason = [reason, 'ECF must name the earlier mark point it carries forward.'].filter(Boolean).join(' ');
        } else {
          const lostDependency = dependencies.find((dependency) => {
            const row = rows.find((entry) => entry.id === dependency);
            return row && row.awarded < row.maxMarks;
          });
          if (!lostDependency) {
            awarded = 0;
            status = 'ecf-unavailable';
            reason = [reason, 'No earlier error was found to carry forward.'].filter(Boolean).join(' ');
          } else {
            status = 'ecf-applied';
            reason = [reason, `Carried forward from ${lostDependency}; the original slip is not penalised twice.`]
              .filter(Boolean)
              .join(' ');
          }
        }
      }
    }

    rows.push({
      id,
      criterion: String(point.criterion ?? 'General'),
      code: point.code,
      maxMarks,
      proposed: Number.isFinite(proposed) ? proposed : 0,
      awarded,
      status,
      evidence,
      reason,
      howToEarn: String(point.howToEarn ?? '').trim(),
      justification,
    });
  }

  const questionMax = options.questionMax;
  if (questionMax != null && Number.isFinite(questionMax) && questionMax >= 0) {
    let total = rows.reduce((sum, row) => sum + row.awarded, 0);
    if (total > questionMax) {
      issues.push({
        severity: 'error',
        code: 'question_total_capped',
        message: `Mark points total ${total} but the question is worth ${questionMax}; the excess was removed from the last points.`,
      });
      for (let index = rows.length - 1; index >= 0 && total > questionMax; index -= 1) {
        const row = rows[index];
        const removable = Math.min(row.awarded, total - questionMax);
        if (removable <= 0) continue;
        row.awarded -= removable;
        if (row.status === 'earned' || row.status === 'ecf-applied') row.status = 'clamped';
        total -= removable;
      }
    }
  }

  const totalAwarded = rows.reduce((sum, row) => sum + row.awarded, 0);
  const maxMarks = rows.reduce((sum, row) => sum + row.maxMarks, 0);
  if (options.declaredTotal != null && Math.abs(Number(options.declaredTotal) - totalAwarded) > 1e-9) {
    issues.push({
      severity: 'error',
      code: 'declared_total_mismatch',
      message: `The declared total ${options.declaredTotal} contradicts the audited point sum ${totalAwarded}; the point sum is authoritative.`,
    });
  }

  const byCode: Record<string, number> = {};
  for (const row of rows) byCode[row.code] = (byCode[row.code] ?? 0) + row.awarded;

  return {
    ok: !issues.some((issue) => issue.severity === 'error'),
    rows,
    totalAwarded,
    maxMarks,
    byCode,
    issues,
    reconciledTotal: totalAwarded,
  };
}

export interface RubricJustificationRow {
  id: string;
  criterion: string;
  code: MarkPointCode;
  maxMarks: number;
  howToEarn: string;
  justification: string;
  justified: boolean;
  missing: string[];
}

export interface RubricJustificationAudit {
  ok: boolean;
  rows: RubricJustificationRow[];
  totalMarks: number;
  declaredMaxMarks: number | null;
  issues: MarkPointIssue[];
}

/**
 * Audits a rubric (not a student response) mark by mark: every point must
 * carry a tariff, a concrete how-to-earn, and a justification, and the point
 * maxima must reconcile exactly to the question total.
 */
export function auditRubricJustifications(
  points: MarkPointInput[],
  options: { questionMax?: number; minimumJustificationChars?: number; minimumHowToEarnChars?: number } = {},
): RubricJustificationAudit {
  const minimumJustification = Math.max(1, options.minimumJustificationChars ?? 20);
  const minimumHowToEarn = Math.max(1, options.minimumHowToEarnChars ?? 12);
  const issues: MarkPointIssue[] = [];
  const rows: RubricJustificationRow[] = [];
  const seen = new Set<string>();
  const validCodes: MarkPointCode[] = ['M', 'A', 'R', 'B', 'C', 'ECF'];

  for (const point of points ?? []) {
    const id = String(point.id ?? '').trim();
    if (!id) {
      issues.push({ severity: 'error', code: 'missing_id', message: 'A rubric point has no id.' });
      continue;
    }
    if (seen.has(id)) {
      issues.push({ severity: 'error', code: 'duplicate_id', pointId: id, message: `Duplicate rubric point "${id}".` });
      continue;
    }
    seen.add(id);
    const maxMarks = Math.max(0, Number(point.maxMarks) || 0);
    const howToEarn = String(point.howToEarn ?? '').trim();
    const justification = String(point.justification ?? point.reason ?? '').trim();
    const missing: string[] = [];
    if (maxMarks <= 0) missing.push('max marks');
    if (!validCodes.includes(point.code)) missing.push('mark code');
    if (howToEarn.length < minimumHowToEarn) missing.push('how to earn');
    if (justification.length < minimumJustification) missing.push('justification');
    if (missing.length > 0) {
      issues.push({
        severity: 'error',
        code: 'incomplete_mark_point',
        pointId: id,
        message: `"${id}" is missing: ${missing.join(', ')}.`,
      });
    }
    rows.push({
      id,
      criterion: String(point.criterion ?? 'General'),
      code: point.code,
      maxMarks,
      howToEarn,
      justification,
      justified: missing.length === 0,
      missing,
    });
  }

  const totalMarks = rows.reduce((sum, row) => sum + row.maxMarks, 0);
  const questionMax = Number(options.questionMax);
  const declaredMaxMarks = Number.isFinite(questionMax) ? questionMax : null;
  if (declaredMaxMarks != null && Math.abs(declaredMaxMarks - totalMarks) > 1e-9) {
    issues.push({
      severity: 'error',
      code: 'rubric_total_mismatch',
      message: `Rubric points total ${totalMarks} but the question is worth ${declaredMaxMarks}.`,
    });
  }

  return {
    ok: !issues.some((issue) => issue.severity === 'error'),
    rows,
    totalMarks,
    declaredMaxMarks,
    issues,
  };
}
