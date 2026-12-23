/**
 * Deterministic grade aggregation for any BoardProfile.
 *
 * Every intermediate value is an integer in hundredths: criterion percentage,
 * weighted contribution, composite and boundary lookup. No float addition ever
 * decides a grade.
 */

import { fromHundredths, toHundredths } from '../grading/exactMarks.ts';
import type { BoardBoundary, BoardProfile } from './boardMetaSchema.ts';

export interface BoardCriterionScore {
  criterionCode: string;
  level: number;
}

export interface CriterionBreakdown {
  criterionCode: string;
  label: string;
  level: number;
  maxLevel: number;
  percent: number;
  weightPct: number;
  weightedContribution: number;
  missing: boolean;
}

export interface BoardGradeOutcome {
  boardId: string;
  boardName: string;
  aggregationMode: BoardProfile['gradingScale']['aggregationMode'];
  criteria: CriterionBreakdown[];
  rawPoints: number;
  maxPoints: number;
  compositePercent: number;
  basisValue: number;
  boundary: BoardBoundary | null;
  gradeLabel: string;
  gpaEquivalent?: number;
  pointsToNextGrade: number | null;
  floorTriggered: boolean;
  cappedFrom?: string;
  warnings: string[];
}

function sortedBoundaries(profile: BoardProfile): BoardBoundary[] {
  return [...(profile.gradingScale.boundaries ?? [])].sort(
    (left, right) => left.minInclusive - right.minInclusive,
  );
}

function findBoundary(boundaries: BoardBoundary[], basisHundredths: number): BoardBoundary | null {
  let match: BoardBoundary | null = null;
  for (const boundary of boundaries) {
    if (basisHundredths >= toHundredths(boundary.minInclusive)) match = boundary;
  }
  return match ?? boundaries[0] ?? null;
}

export function aggregateBoardProfile(
  profile: BoardProfile,
  scores: BoardCriterionScore[],
): BoardGradeOutcome {
  const warnings: string[] = [];
  const byCode = new Map<string, number>();
  for (const score of scores ?? []) {
    const code = String(score?.criterionCode ?? '').trim().toUpperCase();
    if (!code) continue;
    byCode.set(code, (byCode.get(code) ?? 0) + (Number(score?.level) || 0));
  }
  for (const code of byCode.keys()) {
    if (!profile.criteria.some((criterion) => criterion.code === code)) {
      warnings.push(`Unknown criterion "${code}" was ignored for weighting.`);
    }
  }

  let rawHundredths = 0;
  let maxHundredths = 0;
  let weightedHundredths = 0;
  let weightTotalHundredths = 0;
  const criteria: CriterionBreakdown[] = profile.criteria.map((criterion) => {
    const maxLevelHundredths = Math.max(1, toHundredths(criterion.maxLevel));
    const provided = byCode.has(criterion.code);
    const levelHundredths = Math.min(
      maxLevelHundredths,
      Math.max(0, toHundredths(byCode.get(criterion.code) ?? 0)),
    );
    if (!provided) warnings.push(`No score recorded for criterion ${criterion.code}.`);
    const percentHundredths = Math.round((levelHundredths * 10_000) / maxLevelHundredths);
    const weightHundredths = Math.max(0, toHundredths(criterion.weightPct));
    const contributionHundredths = Math.round((percentHundredths * weightHundredths) / 10_000);
    rawHundredths += levelHundredths;
    maxHundredths += maxLevelHundredths;
    weightedHundredths += contributionHundredths;
    weightTotalHundredths += weightHundredths;
    return {
      criterionCode: criterion.code,
      label: criterion.label,
      level: fromHundredths(levelHundredths),
      maxLevel: criterion.maxLevel,
      percent: fromHundredths(percentHundredths),
      weightPct: criterion.weightPct,
      weightedContribution: fromHundredths(contributionHundredths),
      missing: !provided,
    };
  });

  const percentHundredths =
    profile.gradingScale.aggregationMode === 'weighted_component'
      ? weightTotalHundredths > 0
        ? Math.round((weightedHundredths * 10_000) / weightTotalHundredths)
        : 0
      : maxHundredths > 0
        ? Math.round((rawHundredths * 10_000) / maxHundredths)
        : 0;

  const boundaries = sortedBoundaries(profile);
  const basisHundredths =
    profile.gradingScale.boundaryBasis === 'points' ? rawHundredths : percentHundredths;
  let boundary = findBoundary(boundaries, basisHundredths);
  let gradeLabel = boundary?.gradeLabel ?? 'Ungraded';
  let gpaEquivalent = boundary?.gpaEquivalent;
  let cappedFrom: string | undefined;
  let floorTriggered = false;

  for (const floor of profile.gradingScale.compensatoryFloors ?? []) {
    const criterion = profile.criteria.find((entry) => entry.code === floor.criterionCode);
    if (!criterion) continue;
    const level = byCode.get(floor.criterionCode) ?? 0;
    if (level >= floor.minLevel) continue;
    floorTriggered = true;
    const capBoundary = boundaries.find((entry) => entry.gradeLabel === floor.capsGradeAt);
    if (capBoundary && boundary && toHundredths(boundary.minInclusive) > toHundredths(capBoundary.minInclusive)) {
      cappedFrom = gradeLabel;
      boundary = capBoundary;
      gradeLabel = capBoundary.gradeLabel;
      gpaEquivalent = capBoundary.gpaEquivalent;
      warnings.push(
        `Compensatory floor: ${floor.criterionCode} is ${level}/${floor.minLevel}, so the grade is capped at ${capBoundary.gradeLabel}.`,
      );
    }
  }

  const nextBoundary = boundaries.find((entry) => toHundredths(entry.minInclusive) > basisHundredths);
  const pointsToNextGrade = nextBoundary
    ? fromHundredths(toHundredths(nextBoundary.minInclusive) - basisHundredths)
    : null;

  return {
    boardId: profile.id,
    boardName: profile.name,
    aggregationMode: profile.gradingScale.aggregationMode,
    criteria,
    rawPoints: fromHundredths(rawHundredths),
    maxPoints: fromHundredths(maxHundredths),
    compositePercent: fromHundredths(percentHundredths),
    basisValue: fromHundredths(basisHundredths),
    boundary,
    gradeLabel,
    gpaEquivalent,
    pointsToNextGrade,
    floorTriggered,
    cappedFrom,
    warnings: [...new Set(warnings)].slice(0, 12),
  };
}

export interface BoundaryDistributionBucket {
  gradeLabel: string;
  minInclusive: number;
  count: number;
  pct: number;
}

/** Live boundary preview against a cohort of criterion-score sets. */
export function simulateBoundaryDistribution(
  profile: BoardProfile,
  scoreSets: BoardCriterionScore[][],
): BoundaryDistributionBucket[] {
  const buckets = new Map<string, BoundaryDistributionBucket>();
  for (const boundary of sortedBoundaries(profile)) {
    buckets.set(boundary.gradeLabel, {
      gradeLabel: boundary.gradeLabel,
      minInclusive: boundary.minInclusive,
      count: 0,
      pct: 0,
    });
  }
  let total = 0;
  for (const scores of scoreSets ?? []) {
    const outcome = aggregateBoardProfile(profile, scores);
    const bucket = buckets.get(outcome.gradeLabel);
    if (bucket) bucket.count += 1;
    total += 1;
  }
  return [...buckets.values()]
    .map((bucket) => ({ ...bucket, pct: total ? Math.round((bucket.count / total) * 1000) / 10 : 0 }))
    .sort((left, right) => right.minInclusive - left.minInclusive);
}
