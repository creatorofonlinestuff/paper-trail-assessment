/**
 * Achievement-band gating for MYP criteria.
 *
 * A response can only be placed in a band when that band and every lower band
 * are genuinely satisfied, each with evidence from the student's work. This
 * stops a strong opening paragraph from jumping straight to 7-8 while the
 * lower-band descriptors are still unmet.
 */

export interface BandDescriptor {
  band: string;
  minMarks: number;
  maxMarks: number;
  descriptor: string;
  satisfied: boolean;
  evidence?: string;
}

export interface BandGateOptions {
  requireEvidence?: boolean;
}

export interface BandGateResult {
  awardedMarks: number;
  candidateMarks: number;
  achievedBand: string | null;
  highestSatisfiedBand: string | null;
  blockedBand: string | null;
  blockedBy: string[];
  gated: boolean;
  issues: string[];
  ordered: Array<BandDescriptor & { earned: boolean }>;
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

export function gateAchievementBands(
  bands: BandDescriptor[],
  candidateMarks: number,
  options: BandGateOptions = {},
): BandGateResult {
  const requireEvidence = options.requireEvidence !== false;
  const issues: string[] = [];
  const candidate = Math.max(0, Number(candidateMarks) || 0);
  const ordered = (bands ?? [])
    .map((band) => ({
      ...band,
      minMarks: Math.max(0, Number(band.minMarks) || 0),
      maxMarks: Math.max(0, Number(band.maxMarks) || 0),
      descriptor: String(band.descriptor ?? ''),
      evidence: String(band.evidence ?? '').trim(),
    }))
    .sort((left, right) => left.minMarks - right.minMarks || left.maxMarks - right.maxMarks);

  for (let index = 1; index < ordered.length; index += 1) {
    if (ordered[index].minMarks <= ordered[index - 1].maxMarks) {
      issues.push(`Bands "${ordered[index - 1].band}" and "${ordered[index].band}" overlap or are not ascending.`);
    }
  }

  const withEarned: Array<BandDescriptor & { earned: boolean }> = [];
  for (const band of ordered) {
    let satisfied = band.satisfied;
    if (satisfied && requireEvidence && !band.evidence) {
      satisfied = false;
      issues.push(`Band "${band.band}" was marked satisfied without evidence; it is treated as unmet.`);
    }
    if (satisfied && band.maxMarks < band.minMarks) {
      satisfied = false;
      issues.push(`Band "${band.band}" has an inverted mark range.`);
    }
    const lowerAllEarned = withEarned.every((lower) => lower.earned);
    withEarned.push({ ...band, satisfied, earned: satisfied && lowerAllEarned });
  }

  const earned = withEarned.filter((band) => band.earned);
  const highest = earned.length ? earned[earned.length - 1] : null;
  const satisfiedButBlocked = withEarned.find((band) => band.satisfied && !band.earned) ?? null;
  const blockedBy = satisfiedButBlocked
    ? withEarned
        .filter((band) => band.minMarks < satisfiedButBlocked.minMarks && !band.earned)
        .map((band) => band.band)
    : [];

  const awardedMarks = highest ? clamp(candidate, 0, highest.maxMarks) : 0;
  const containingBand = withEarned.find(
    (band) => awardedMarks >= band.minMarks && awardedMarks <= band.maxMarks,
  );
  const achievedBand = containingBand?.earned
    ? containingBand.band
    : highest?.band ?? null;
  const gated = Boolean(satisfiedButBlocked);

  if (gated && satisfiedButBlocked) {
    issues.push(
      `Band "${satisfiedButBlocked.band}" is blocked because ${blockedBy.length ? blockedBy.join(', ') : 'a lower band'} is not yet satisfied.`,
    );
  }

  return {
    awardedMarks,
    candidateMarks: candidate,
    achievedBand,
    highestSatisfiedBand: highest?.band ?? null,
    blockedBand: satisfiedButBlocked?.band ?? null,
    blockedBy,
    gated,
    issues,
    ordered: withEarned,
  };
}

export function mypCriterionBands(descriptors: string[]): BandDescriptor[] {
  const ranges: Array<[number, number]> = [
    [1, 2],
    [3, 4],
    [5, 6],
    [7, 8],
  ];
  return ranges.slice(0, Math.max(0, Math.min(4, descriptors.length))).map(([min, max], index) => ({
    band: index === 3 ? '7-8' : `${min}-${max}`,
    minMarks: min,
    maxMarks: max,
    descriptor: String(descriptors[index] ?? ''),
    satisfied: false,
  }));
}
