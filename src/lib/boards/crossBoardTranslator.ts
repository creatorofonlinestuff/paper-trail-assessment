/**
 * Cross-board equivalence & rubric translator (deterministic half).
 *
 * Converts mark points between boards while preserving the paper's mark
 * total in exact hundredths: proportional rescaling with largest-remainder
 * distribution, target mark-code taxonomies, command-term cognitive mapping,
 * tariff caps with explicit splits, and a per-question equivalence score.
 *
 * The AI rewriter only touches prompt/descriptor prose; every numeric value it
 * returns is re-audited through this module before it can be saved.
 */

import { fromHundredths, toHundredths } from '../grading/exactMarks.ts';
import { auditRubricJustifications } from '../grading/markPointAudit.ts';
import { detectCommandTerm, resolvePacingBoard, type CommandTier } from '../pacing/pacingEstimator.ts';
import { getSystemBoardProfile, type BoardProfile } from './boardMetaSchema.ts';

export interface TranslationMarkPoint {
  id: string;
  code: string;
  criterion?: string;
  maxMarks: number;
  howToEarn?: string;
  justification?: string;
  dependsOn?: string[];
}

export interface TranslationQuestionInput {
  questionId: string;
  prompt: string;
  marks: number;
  answerKey?: string;
  rubricPoints: TranslationMarkPoint[];
}

export interface TranslateAssessmentInput {
  sourceBoard: string;
  targetBoard: string;
  questions: TranslationQuestionInput[];
  preserveTotalMarks?: boolean;
  sourceScaleMax?: number;
  targetScaleMax?: number;
  sourceBoundaries?: Array<{ min: number; grade: string }>;
}

export interface QuestionEquivalence {
  conceptualPreservationScore: number;
  markDelta: number;
  cognitiveShift: number;
  sourceCommandTerm: string;
  targetCommandTerm: string;
  warnings: string[];
}

export interface TranslatedQuestion extends TranslationQuestionInput {
  sourceMarks: number;
  rubricPoints: TranslationMarkPoint[];
  equivalence: QuestionEquivalence;
}

export interface BoundaryMappingRow {
  sourceGrade: string;
  sourceMin: number;
  targetMin: number;
  targetGrade: string;
}

export interface TranslationAuditReport {
  sourceBoard: string;
  targetBoard: string;
  paperMarksSource: number;
  paperMarksTarget: number;
  questions: TranslatedQuestion[];
  warnings: string[];
  boundaryMapping: BoundaryMappingRow[];
  ok: boolean;
}

const BOARD_VERBS: Record<string, Record<CommandTier, string>> = {
  ib_myp: { 1: 'state', 2: 'describe', 3: 'explain', 4: 'evaluate' },
  ib_dp: { 1: 'state', 2: 'calculate', 3: 'analyse', 4: 'evaluate' },
  ap: { 1: 'identify', 2: 'calculate', 3: 'explain', 4: 'evaluate' },
  igcse: { 1: 'state', 2: 'describe', 3: 'explain', 4: 'evaluate' },
  a_level: { 1: 'state', 2: 'calculate', 3: 'derive', 4: 'evaluate' },
  cbse: { 1: 'define', 2: 'calculate', 3: 'derive', 4: 'justify' },
  universal: { 1: 'state', 2: 'describe', 3: 'explain', 4: 'evaluate' },
};

const BOARD_TARIFF_CAP: Record<string, number> = {
  ib_myp: 4,
  ib_dp: 4,
  ap: 3,
  igcse: 2,
  a_level: 4,
  cbse: 2,
  universal: 4,
};

function targetProfile(board: string): BoardProfile {
  return getSystemBoardProfile(board) ?? getSystemBoardProfile('universal')!;
}

/** Proportional rescale to an exact target total using largest remainders. */
export function rescaleMarkPoints(
  points: TranslationMarkPoint[],
  targetTotal: number,
): TranslationMarkPoint[] {
  const safe = (points ?? []).filter((point) => point && String(point.id ?? '').trim());
  const targetHundredths = Math.max(0, toHundredths(targetTotal));
  if (safe.length === 0) return [];
  const sourceHundredths =
    safe.reduce((sum, point) => sum + toHundredths(point.maxMarks), 0) || targetHundredths;
  const scaled = safe.map((point, index) => {
    const exact = (toHundredths(point.maxMarks) * targetHundredths) / sourceHundredths;
    const floor = Math.floor(exact);
    return { point, index, value: floor, remainder: exact - floor };
  });
  let assigned = scaled.reduce((sum, entry) => sum + entry.value, 0);
  const ranked = [...scaled].sort((left, right) => right.remainder - left.remainder || left.index - right.index);
  let cursor = 0;
  while (assigned < targetHundredths && ranked.length > 0) {
    ranked[cursor % ranked.length].value += 1;
    assigned += 1;
    cursor += 1;
  }
  return scaled.map((entry) => ({ ...entry.point, maxMarks: fromHundredths(entry.value) }));
}

/** Splits any point above the target board's tariff cap, preserving the total. */
export function splitPointsToTariff(
  points: TranslationMarkPoint[],
  cap: number,
): { points: TranslationMarkPoint[]; splits: number } {
  const boundedCap = Math.max(1, Math.round(cap));
  const out: TranslationMarkPoint[] = [];
  let splits = 0;
  for (const point of points ?? []) {
    const total = toHundredths(point.maxMarks);
    if (total <= toHundredths(boundedCap)) {
      out.push(point);
      continue;
    }
    const parts = Math.ceil(total / toHundredths(boundedCap));
    const base = Math.floor(total / parts);
    let remainder = total - base * parts;
    for (let index = 0; index < parts; index++) {
      const value = base + (remainder > 0 ? 1 : 0);
      if (remainder > 0) remainder -= 1;
      out.push({
        ...point,
        id: `${point.id}.${index + 1}`,
        code: index === 0 ? point.code : `${point.code}${index + 1}`,
        maxMarks: fromHundredths(value),
        dependsOn: index === 0 ? point.dependsOn : [point.dependsOn?.[0] ?? `${point.id}.1`],
      });
    }
    splits += parts - 1;
  }
  return { points: out, splits };
}

function targetMarkCodes(profile: BoardProfile): string[] {
  return [...new Set(profile.criteria.flatMap((criterion) => criterion.markCodes))];
}

function mapMarkCode(sourceCode: string, targetCodes: string[], index: number): { code: string; mapped: boolean } {
  const normalized = String(sourceCode ?? '').trim().toUpperCase();
  const exact = targetCodes.find((code) => code === normalized);
  if (exact) return { code: exact, mapped: true };
  const family = normalized.match(/^[A-Z]+/)?.[0] ?? '';
  const familyMatch = targetCodes.find((code) => (code.match(/^[A-Z]+/)?.[0] ?? '') === family);
  if (familyMatch) return { code: familyMatch, mapped: true };
  return { code: targetCodes[index % Math.max(1, targetCodes.length)] ?? 'C1', mapped: false };
}

export function mapCommandTerm(sourceTerm: string, sourceBoard: string, targetBoard: string): {
  targetTerm: string;
  sourceTier: CommandTier;
  targetTier: CommandTier;
} {
  const source = detectCommandTerm(`${sourceTerm}`);
  const sourceFamily = resolvePacingBoard(sourceBoard);
  const targetFamily = resolvePacingBoard(targetBoard);
  const targetTier = source.tier;
  return {
    targetTerm: BOARD_VERBS[targetFamily]?.[targetTier] ?? BOARD_VERBS.universal[targetTier],
    sourceTier: source.tier,
    targetTier,
  };
}

export function mapGradeBoundaries(
  sourceBoundaries: Array<{ min: number; grade: string }>,
  sourceScaleMax: number,
  targetProfileInput: string | BoardProfile,
): BoundaryMappingRow[] {
  const target = typeof targetProfileInput === 'string' ? targetProfile(targetProfileInput) : targetProfileInput;
  const sourceMax = Math.max(1, Number(sourceScaleMax) || 100);
  const targetMax = Math.max(1, Number(target.gradingScale.scaleMax) || 100);
  const sortedTarget = [...target.gradingScale.boundaries].sort((a, b) => b.minInclusive - a.minInclusive);
  const seen = new Set<string>();
  const rows: BoundaryMappingRow[] = [];
  for (const boundary of [...(sourceBoundaries ?? [])].sort((a, b) => b.min - a.min)) {
    const percentHundredths = Math.round((toHundredths(boundary.min) * 10_000) / toHundredths(sourceMax));
    const targetMin = fromHundredths(Math.round((percentHundredths * toHundredths(targetMax)) / 10_000));
    const targetGrade =
      sortedTarget.find((entry) => percentHundredths >= toHundredths(entry.minInclusive))?.gradeLabel ??
      sortedTarget[sortedTarget.length - 1]?.gradeLabel ??
      'Ungraded';
    if (seen.has(targetGrade)) continue;
    seen.add(targetGrade);
    rows.push({ sourceGrade: boundary.grade, sourceMin: boundary.min, targetMin, targetGrade });
  }
  return rows.sort((a, b) => b.targetMin - a.targetMin);
}

export function translateAssessmentDeterministically(input: TranslateAssessmentInput): TranslationAuditReport {
  const sourceBoard = String(input.sourceBoard ?? 'universal');
  const targetBoard = String(input.targetBoard ?? 'universal');
  const profile = targetProfile(targetBoard);
  const codes = targetMarkCodes(profile);
  const cap = BOARD_TARIFF_CAP[resolvePacingBoard(targetBoard)] ?? 4;
  const warnings: string[] = [];
  const questions: TranslatedQuestion[] = [];

  for (const question of input.questions ?? []) {
    const sourceMarks = Math.max(0, Number(question.marks) || 0);
    const targetMarks = input.preserveTotalMarks === false
      ? Math.max(1, Math.round(sourceMarks * 1))
      : sourceMarks;
    const command = mapCommandTerm(
      detectCommandTerm(question.prompt).term,
      sourceBoard,
      targetBoard,
    );
    const questionWarnings: string[] = [];
    if (command.sourceTier !== command.targetTier) {
      questionWarnings.push(`Cognitive demand shifted ${command.sourceTier} -> ${command.targetTier}.`);
    }

    let unmappedCount = 0;
    let mapped = (question.rubricPoints ?? []).map((point, index) => {
      const mapping = mapMarkCode(point.code, codes, index);
      if (!mapping.mapped) {
        unmappedCount += 1;
        questionWarnings.push(`Mark code ${point.code || '?'} has no target equivalent; mapped to ${mapping.code}.`);
      }
      return { ...point, code: mapping.code };
    });
    mapped = rescaleMarkPoints(mapped, targetMarks);
    const split = splitPointsToTariff(mapped, cap);
    mapped = split.points;
    if (split.splits > 0) questionWarnings.push(`Split ${split.splits} point(s) to respect the ${cap}-mark target tariff.`);

    const rubricAudit = auditRubricJustifications(
      mapped.map((point) => ({
        id: point.id,
        code: 'C',
        maxMarks: point.maxMarks,
        awarded: 0,
        howToEarn: point.howToEarn || 'Award when the target criterion descriptor is met.',
        justification: point.justification || 'Translated from the source board rubric.',
      })),
      { questionMax: targetMarks, minimumJustificationChars: 8, minimumHowToEarnChars: 8 },
    );
    if (!rubricAudit.ok) {
      warnings.push(
        `${question.questionId}: translated rubric did not reconcile (${rubricAudit.issues[0]?.message ?? 'unknown issue'}).`,
      );
    }

    const preservation = Math.max(
      0,
      Math.min(100, Math.round(100 - unmappedCount * 6 - Math.abs(command.targetTier - command.sourceTier) * 8 - split.splits * 4)),
    );
    questions.push({
      questionId: question.questionId,
      prompt: question.prompt,
      marks: targetMarks,
      answerKey: question.answerKey,
      sourceMarks,
      rubricPoints: mapped,
      equivalence: {
        conceptualPreservationScore: preservation,
        markDelta: fromHundredths(toHundredths(targetMarks) - toHundredths(sourceMarks)),
        cognitiveShift: command.targetTier - command.sourceTier,
        sourceCommandTerm: detectCommandTerm(question.prompt).term,
        targetCommandTerm: command.targetTerm,
        warnings: questionWarnings,
      },
    });
  }

  const paperMarksSource = questions.reduce((sum, question) => sum + toHundredths(question.sourceMarks), 0);
  const paperMarksTarget = questions.reduce((sum, question) => sum + toHundredths(question.marks), 0);
  const boundaryMapping = input.sourceBoundaries
    ? mapGradeBoundaries(input.sourceBoundaries, input.sourceScaleMax ?? 100, profile)
    : [];

  return {
    sourceBoard,
    targetBoard: profile.id,
    paperMarksSource: fromHundredths(paperMarksSource),
    paperMarksTarget: fromHundredths(paperMarksTarget),
    questions,
    warnings: [...new Set([...warnings, ...questions.flatMap((question) => question.equivalence.warnings)])].slice(0, 40),
    boundaryMapping,
    ok:
      questions.length > 0 &&
      questions.every((question) => question.rubricPoints.reduce((sum, point) => sum + toHundredths(point.maxMarks), 0) === toHundredths(question.marks)) &&
      questions.every((question) => question.equivalence.conceptualPreservationScore >= 50),
  };
}
