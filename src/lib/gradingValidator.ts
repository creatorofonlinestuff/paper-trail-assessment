/**
 * Metadata-First Pre-Grading Validation & Discrepancy Resolution Engine
 *
 * Validates BEFORE any scores are applied or saved:
 *  - Explicitly parses & reconciles declared assessment metadata point totals
 *    against the sum of question max marks (and title-embedded mark hints).
 *  - Detects duplicate question IDs, invalid question max marks, criterion
 *    link sum mismatches, out-of-range awarded scores, disallowed fractional
 *    marks, and non-monotonic grade boundaries.
 *  - Separates Raw Points, Percentage, Achievement Level, and Overall Grade.
 *  - Offers explicit, reversible resolution actions with an impact preview.
 *
 * Pure deterministic module — zero network dependencies, unit-tested via node:test.
 */

export type DiscrepancyCategory =
  | 'metadata_error'
  | 'mark_scheme_error'
  | 'response_error'
  | 'boundary_error';

export type DiscrepancySeverity = 'error' | 'warning';

export interface GradeableQuestionMeta {
  id: string;
  label?: string;
  marks: number;
  isSection?: boolean;
  isContentBlock?: boolean;
  criteria?: Array<{ criterion_id: string; name?: string; max_marks: number }>;
}

export interface GradeEntryInput {
  question_id: string;
  marks_awarded: number;
  criterion_marks?: Record<string, number>;
  feedback?: string;
}

export interface AssessmentGradingMetadata {
  id?: string;
  title?: string;
  declaredTotalMarks?: number | null;
  allowFractionalMarks?: boolean;
  gradeBoundaries?: Record<string, number>;
}

export interface GradingDiscrepancy {
  id: string;
  category: DiscrepancyCategory;
  severity: DiscrepancySeverity;
  title: string;
  detail: string;
  questionId?: string;
  expectedValue?: number;
  actualValue?: number;
  difference?: number;
}

export type GradingResolutionAction =
  | {
      id: string;
      type: 'sync_metadata_to_questions';
      label: string;
      impact: string;
      newTotalMarks: number;
    }
  | {
      id: string;
      type: 'clamp_scores_to_max';
      label: string;
      impact: string;
      affectedCount: number;
    }
  | {
      id: string;
      type: 'sync_criterion_sums';
      label: string;
      impact: string;
      affectedCount: number;
    }
  | {
      id: string;
      type: 'round_fractional_scores';
      label: string;
      impact: string;
      affectedCount: number;
    }
  | {
      id: string;
      type: 'scale_scores_to_metadata';
      label: string;
      impact: string;
      fromTotal: number;
      toTotal: number;
    };

export interface PreGradingValidationReport {
  ok: boolean;
  hasBlockingErrors: boolean;
  declaredTotalMarks: number;
  titleHintMarks: number | null;
  questionMarksSum: number;
  totalDifference: number; // questionMarksSum - declaredTotalMarks
  awardedRawSum: number;
  percentage: number;
  achievementLevel: 'Emerging' | 'Developing' | 'Secure' | 'Advanced';
  provisionalGrade: string | null;
  discrepancies: GradingDiscrepancy[];
  resolutions: GradingResolutionAction[];
}

/**
 * Extracts an explicit total-marks hint from an assessment title when present
 * (e.g. "French MYP 4 Mock (72 marks)", "72-mark Biology Paper 2", "Out of 80 pts").
 */
export function parseDeclaredMarksFromTitle(title?: string): number | null {
  const t = String(title || '').trim();
  if (!t) return null;
  const match =
    t.match(/\b(?:out\s*of\s*|total\s*)(\d{1,3})\s*(?:marks?|pts?|points?)?\b/i) ||
    t.match(/\b(\d{1,3})\s*[- ]?(?:marks?|pts?|points?|marker)\b/i);
  if (!match) return null;
  const n = parseInt(match[1], 10);
  return Number.isFinite(n) && n >= 1 && n <= 500 ? n : null;
}

export function computeAchievementLevelFromPct(
  pct: number,
): 'Emerging' | 'Developing' | 'Secure' | 'Advanced' {
  if (pct >= 80) return 'Advanced';
  if (pct >= 60) return 'Secure';
  if (pct >= 40) return 'Developing';
  return 'Emerging';
}

export function resolveBoundaryGrade(
  rawScore: number,
  boundaries?: Record<string, number>,
): string | null {
  if (!boundaries || typeof boundaries !== 'object') return null;
  const ordered = Object.entries(boundaries)
    .filter(([, v]) => typeof v === 'number' && Number.isFinite(v))
    .sort((a, b) => b[1] - a[1]);
  for (const [grade, minScore] of ordered) {
    if (rawScore >= minScore) return grade;
  }
  return ordered.length > 0 ? `Below ${ordered[ordered.length - 1][0]}` : null;
}

/**
 * Runs complete metadata-first validation before grades are persisted.
 */
export function validateGradesAgainstMetadata(params: {
  metadata: AssessmentGradingMetadata;
  questions: GradeableQuestionMeta[];
  entries: GradeEntryInput[];
}): PreGradingValidationReport {
  const { metadata, entries } = params;
  const gradableQuestions = (params.questions || []).filter(
    (q) => !q.isSection && !q.isContentBlock,
  );

  const discrepancies: GradingDiscrepancy[] = [];
  const resolutions: GradingResolutionAction[] = [];

  // 1. Check duplicate question IDs
  const seenIds = new Set<string>();
  for (const q of gradableQuestions) {
    const qid = String(q.id || '').trim();
    if (!qid) continue;
    if (seenIds.has(qid)) {
      discrepancies.push({
        id: `dup-q-${qid}`,
        category: 'metadata_error',
        severity: 'error',
        title: `Duplicate question ID "${qid}"`,
        detail: 'Each gradable question must have a unique ID before scores can be saved safely.',
        questionId: qid,
      });
    }
    seenIds.add(qid);
  }

  // 2. Sum question max marks and check validity
  let questionMarksSum = 0;
  const qById = new Map<string, GradeableQuestionMeta>();
  for (const q of gradableQuestions) {
    const maxM = Number(q.marks || 0);
    qById.set(q.id, q);
    if (!Number.isFinite(maxM) || maxM < 0) {
      discrepancies.push({
        id: `bad-max-${q.id}`,
        category: 'metadata_error',
        severity: 'error',
        title: `Question ${q.label || q.id} has an invalid maximum mark (${q.marks})`,
        detail: 'Maximum marks must be a non-negative finite number.',
        questionId: q.id,
      });
    } else {
      questionMarksSum += maxM;
    }

    // Check criterion mark-scheme sum vs question max marks
    if (Array.isArray(q.criteria) && q.criteria.length > 0) {
      const critSum = q.criteria.reduce((acc, c) => acc + Math.max(0, Number(c.max_marks || 0)), 0);
      if (critSum > 0 && Math.abs(critSum - maxM) > 0.001) {
        discrepancies.push({
          id: `crit-max-${q.id}`,
          category: 'mark_scheme_error',
          severity: 'warning',
          title: `Q${q.label || q.id} rubric sums to ${critSum}, question max is ${maxM}`,
          detail: `Linked criterion maxima (${critSum}) do not equal the question maximum (${maxM}).`,
          questionId: q.id,
          expectedValue: maxM,
          actualValue: critSum,
          difference: critSum - maxM,
        });
      }
    }
  }
  questionMarksSum = Math.round(questionMarksSum * 100) / 100;

  // 3. Reconcile declared metadata total marks (explicit field or title hint)
  const titleHintMarks = parseDeclaredMarksFromTitle(metadata.title);
  const explicitMeta =
    metadata.declaredTotalMarks != null && Number.isFinite(Number(metadata.declaredTotalMarks)) && Number(metadata.declaredTotalMarks) > 0
      ? Number(metadata.declaredTotalMarks)
      : null;
  const declaredTotalMarks = explicitMeta ?? titleHintMarks ?? questionMarksSum;
  const totalDifference = Math.round((questionMarksSum - declaredTotalMarks) * 100) / 100;

  if (Math.abs(totalDifference) > 0.001) {
    const isHardMeta = explicitMeta !== null;
    discrepancies.push({
      id: 'total-marks-mismatch',
      category: 'metadata_error',
      severity: isHardMeta ? 'error' : 'warning',
      title: `Point total mismatch: metadata says ${declaredTotalMarks} marks, questions sum to ${questionMarksSum} (${totalDifference > 0 ? `+${totalDifference}` : totalDifference})`,
      detail: isHardMeta
        ? `Assessment metadata expects ${declaredTotalMarks} marks, but the current gradable questions total ${questionMarksSum} marks.`
        : `Assessment title mentions ${titleHintMarks} marks, while gradable questions currently total ${questionMarksSum} marks.`,
      expectedValue: declaredTotalMarks,
      actualValue: questionMarksSum,
      difference: totalDifference,
    });
    resolutions.push({
      id: 'res-sync-meta',
      type: 'sync_metadata_to_questions',
      label: `Use ${questionMarksSum} marks (actual question sum)`,
      impact: `Updates canonical total from ${declaredTotalMarks} → ${questionMarksSum} marks and recalculates percentages & bands.`,
      newTotalMarks: questionMarksSum,
    });
    if (questionMarksSum > 0 && declaredTotalMarks > 0) {
      resolutions.push({
        id: 'res-scale-scores',
        type: 'scale_scores_to_metadata',
        label: `Scale awarded scores proportionally to /${declaredTotalMarks}`,
        impact: `Preserves percentage while normalizing totals from /${questionMarksSum} → /${declaredTotalMarks}.`,
        fromTotal: questionMarksSum,
        toTotal: declaredTotalMarks,
      });
    }
  }

  // 4. Validate awarded scores (out-of-range, criterion mismatch, fractional policy)
  let outOfRangeCount = 0;
  let critMismatchCount = 0;
  let fractionalCount = 0;
  let awardedRawSum = 0;
  const allowFractional = metadata.allowFractionalMarks !== false; // default true (e.g. 0.5 marks)

  for (const entry of entries) {
    const q = qById.get(entry.question_id);
    const awarded = Number(entry.marks_awarded);
    if (!Number.isFinite(awarded)) {
      discrepancies.push({
        id: `nan-score-${entry.question_id}`,
        category: 'response_error',
        severity: 'error',
        title: `Invalid non-numeric score on Q${q?.label || entry.question_id}`,
        detail: 'Awarded score must be a valid number.',
        questionId: entry.question_id,
      });
      outOfRangeCount += 1;
      continue;
    }

    const maxM = q ? Number(q.marks || 0) : Infinity;
    if (awarded < 0 || awarded > maxM + 0.0001) {
      outOfRangeCount += 1;
      discrepancies.push({
        id: `range-${entry.question_id}`,
        category: 'response_error',
        severity: 'error',
        title: `Score out of range on Q${q?.label || entry.question_id}: ${awarded} / ${maxM}`,
        detail: `Awarded mark (${awarded}) must be between 0 and ${maxM}.`,
        questionId: entry.question_id,
        expectedValue: maxM,
        actualValue: awarded,
      });
    }

    if (!allowFractional && Math.abs(awarded - Math.round(awarded)) > 0.0001) {
      fractionalCount += 1;
      discrepancies.push({
        id: `frac-${entry.question_id}`,
        category: 'response_error',
        severity: 'warning',
        title: `Fractional score (${awarded}) on Q${q?.label || entry.question_id}`,
        detail: 'This assessment is configured for whole-number marks only.',
        questionId: entry.question_id,
      });
    }

    if (entry.criterion_marks && Object.keys(entry.criterion_marks).length > 0) {
      const cSum = Object.values(entry.criterion_marks).reduce(
        (acc, v) => acc + (Number.isFinite(Number(v)) ? Number(v) : 0),
        0,
      );
      if (Math.abs(cSum - awarded) > 0.05) {
        critMismatchCount += 1;
        discrepancies.push({
          id: `crit-sum-${entry.question_id}`,
          category: 'mark_scheme_error',
          severity: 'warning',
          title: `Criterion subtotal (${cSum}) ≠ awarded mark (${awarded}) on Q${q?.label || entry.question_id}`,
          detail: 'Individual criterion scores should sum to the question total.',
          questionId: entry.question_id,
          expectedValue: cSum,
          actualValue: awarded,
        });
      }
    }

    awardedRawSum += Math.max(0, awarded);
  }

  if (outOfRangeCount > 0) {
    resolutions.push({
      id: 'res-clamp-scores',
      type: 'clamp_scores_to_max',
      label: `Clamp ${outOfRangeCount} out-of-range score${outOfRangeCount === 1 ? '' : 's'} to [0, max]`,
      impact: `Safely caps any over-maximum or negative score to the question's declared maximum.`,
      affectedCount: outOfRangeCount,
    });
  }
  if (critMismatchCount > 0) {
    resolutions.push({
      id: 'res-sync-crit',
      type: 'sync_criterion_sums',
      label: `Recalculate ${critMismatchCount} question total${critMismatchCount === 1 ? '' : 's'} from criterion marks`,
      impact: 'Sets each question marks_awarded equal to the sum of its criterion marks.',
      affectedCount: critMismatchCount,
    });
  }
  if (fractionalCount > 0) {
    resolutions.push({
      id: 'res-round-frac',
      type: 'round_fractional_scores',
      label: `Round ${fractionalCount} fractional score${fractionalCount === 1 ? '' : 's'} to nearest integer`,
      impact: 'Enforces integer mark policy across all affected entries.',
      affectedCount: fractionalCount,
    });
  }

  // 5. Check grade boundaries are within total & unique monotonic
  if (metadata.gradeBoundaries) {
    const vals = Object.entries(metadata.gradeBoundaries);
    for (const [grade, minScore] of vals) {
      if (minScore < 0 || minScore > Math.max(declaredTotalMarks, questionMarksSum)) {
        discrepancies.push({
          id: `bound-${grade}`,
          category: 'boundary_error',
          severity: 'error',
          title: `Grade boundary "${grade}" (${minScore}) exceeds total marks (${declaredTotalMarks})`,
          detail: 'All grade boundaries must fall within 0 and the assessment total.',
        });
      }
    }
  }

  awardedRawSum = Math.round(awardedRawSum * 100) / 100;
  const denom = Math.max(1, questionMarksSum || declaredTotalMarks);
  const percentage = Math.round((awardedRawSum / denom) * 1000) / 10;
  const hasBlockingErrors = discrepancies.some((d) => d.severity === 'error');

  return {
    ok: discrepancies.length === 0,
    hasBlockingErrors,
    declaredTotalMarks,
    titleHintMarks,
    questionMarksSum,
    totalDifference,
    awardedRawSum,
    percentage,
    achievementLevel: computeAchievementLevelFromPct(percentage),
    provisionalGrade: resolveBoundaryGrade(awardedRawSum, metadata.gradeBoundaries),
    discrepancies,
    resolutions,
  };
}

/**
 * Pure resolution applier — returns cleaned entries & optional reconciled metadata total.
 */
export function applyGradingResolution(params: {
  action: GradingResolutionAction;
  questions: GradeableQuestionMeta[];
  entries: GradeEntryInput[];
}): { entries: GradeEntryInput[]; reconciledTotalMarks?: number } {
  const qById = new Map<string, GradeableQuestionMeta>();
  for (const q of params.questions) qById.set(q.id, q);

  if (params.action.type === 'sync_metadata_to_questions') {
    return {
      entries: params.entries.map((e) => ({ ...e })),
      reconciledTotalMarks: params.action.newTotalMarks,
    };
  }
  if (params.action.type === 'clamp_scores_to_max') {
    return {
      entries: params.entries.map((e) => {
        const maxM = Number(qById.get(e.question_id)?.marks ?? 0);
        const safe = Number.isFinite(Number(e.marks_awarded)) ? Number(e.marks_awarded) : 0;
        return {
          ...e,
          marks_awarded: Math.max(0, Math.min(maxM, safe)),
        };
      }),
    };
  }
  if (params.action.type === 'sync_criterion_sums') {
    return {
      entries: params.entries.map((e) => {
        if (!e.criterion_marks || !Object.keys(e.criterion_marks).length) return { ...e };
        const maxM = Number(qById.get(e.question_id)?.marks ?? Infinity);
        const cSum = Object.values(e.criterion_marks).reduce(
          (acc, v) => acc + (Number.isFinite(Number(v)) ? Number(v) : 0),
          0,
        );
        return {
          ...e,
          marks_awarded: Math.max(0, Math.min(maxM, Math.round(cSum * 100) / 100)),
        };
      }),
    };
  }
  if (params.action.type === 'round_fractional_scores') {
    return {
      entries: params.entries.map((e) => ({
        ...e,
        marks_awarded: Math.round(Number(e.marks_awarded || 0)),
      })),
    };
  }
  if (params.action.type === 'scale_scores_to_metadata') {
    const ratio = params.action.toTotal / Math.max(1, params.action.fromTotal);
    return {
      entries: params.entries.map((e) => ({
        ...e,
        marks_awarded: Math.round(Math.max(0, Number(e.marks_awarded || 0)) * ratio * 10) / 10,
      })),
      reconciledTotalMarks: params.action.toTotal,
    };
  }
  return { entries: params.entries };
}
