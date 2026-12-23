/**
 * Inter-rater agreement and marker severity.
 *
 * Two complementary diagnostics:
 *
 * 1. Krippendorff's alpha, which corrects raw agreement for chance and
 *    tolerates missing ratings. The coincidence matrix o_ck counts every
 *    ordered pair of values inside a unit divided by (m_u - 1); disagreement
 *    is alpha = 1 - D_o / D_e with metric delta^2 for nominal, ordinal,
 *    interval or ratio data.
 *
 * 2. A multi-facet severity model fitted by alternating conditional fitting.
 *    For a rating y of submission s by rater r on a 0..K scale,
 *        logit(y / K) = theta_s - delta_r,
 *    so delta_r > 0 means the rater awards less than the script deserves. The
 *    deltas are constrained to sum to zero, which makes "harsher than the
 *    group" well defined. Everything is plain arithmetic, no gradients, no
 *    randomness.
 *
 * Teacher-facing text is deliberately everyday language: "markers agree
 * closely", "one reviewer is marking about a mark harsher".
 */

export type AgreementLevel = 'nominal' | 'ordinal' | 'interval' | 'ratio';

export interface RatingUnit {
  unitId: string;
  /** raterId -> awarded score; null/undefined/NaN mean "did not rate". */
  ratings: Record<string, number | null | undefined>;
}

export interface AgreementResult {
  defined: boolean;
  alpha: number;
  level: AgreementLevel;
  units: number;
  raters: number;
  pairableRatings: number;
  observedDisagreement: number;
  expectedDisagreement: number;
  values: number[];
  coincidence: number[][];
  interpretation: string;
}

function presentRatings(unit: RatingUnit): number[] {
  return Object.values(unit.ratings ?? {})
    .filter((value) => value !== null && value !== undefined)
    .map((value) => Number(value))
    .filter((value) => Number.isFinite(value));
}

/** Squared disagreement between two values under a level of measurement. */
export function disagreementMetric(
  level: AgreementLevel,
  left: number,
  right: number,
  marginals?: { values: number[]; counts: number[] },
): number {
  if (left === right) return 0;
  switch (level) {
    case 'nominal':
      return 1;
    case 'ordinal': {
      if (!marginals) return (left - right) ** 2;
      const { values, counts } = marginals;
      const indexLeft = values.indexOf(left);
      const indexRight = values.indexOf(right);
      if (indexLeft < 0 || indexRight < 0) return (left - right) ** 2;
      const low = Math.min(indexLeft, indexRight);
      const high = Math.max(indexLeft, indexRight);
      let cumulative = 0;
      for (let index = low; index <= high; index += 1) cumulative += counts[index];
      const rank = cumulative - (counts[low] + counts[high]) / 2;
      return rank * rank;
    }
    case 'ratio': {
      if (left + right === 0) return 1;
      return ((left - right) / (left + right)) ** 2;
    }
    case 'interval':
    default:
      return (left - right) ** 2;
  }
}

/**
 * Krippendorff's alpha over units x raters with missing values allowed.
 */
export function krippendorffAlpha(units: RatingUnit[], level: AgreementLevel = 'interval'): AgreementResult {
  const list = Array.isArray(units) ? units : [];
  const raterIds = new Set<string>();
  for (const unit of list) {
    for (const [rater, value] of Object.entries(unit.ratings ?? {})) {
      if (value !== null && value !== undefined && Number.isFinite(Number(value))) raterIds.add(rater);
    }
  }

  const values = [...new Set(list.flatMap(presentRatings))].sort((left, right) => left - right);
  const index = new Map(values.map((value, position) => [value, position]));
  const coincidence = values.map(() => values.map(() => 0));
  let pairable = 0;
  let usableUnits = 0;

  for (const unit of list) {
    const ratings = presentRatings(unit);
    if (ratings.length < 2) continue;
    usableUnits += 1;
    pairable += ratings.length;
    const counts = new Map<number, number>();
    for (const rating of ratings) counts.set(rating, (counts.get(rating) ?? 0) + 1);
    const denominator = ratings.length - 1;
    for (const [left, leftCount] of counts) {
      for (const [right, rightCount] of counts) {
        const positionLeft = index.get(left)!;
        const positionRight = index.get(right)!;
        coincidence[positionLeft][positionRight] +=
          (leftCount * (left === right ? rightCount - 1 : rightCount)) / denominator;
      }
    }
  }

  const marginals = coincidence.map((row) => row.reduce((sum, value) => sum + value, 0));
  const total = marginals.reduce((sum, value) => sum + value, 0);

  let observed = 0;
  let expected = 0;
  for (let left = 0; left < values.length; left += 1) {
    for (let right = 0; right < values.length; right += 1) {
      const metric = disagreementMetric(level, values[left], values[right], { values, counts: marginals });
      observed += coincidence[left][right] * metric;
      expected += (marginals[left] * marginals[right] * metric) / Math.max(1e-12, total - 1);
    }
  }

  const defined = usableUnits > 0 && total >= 2;
  const alpha = !defined
    ? Number.NaN
    : expected <= 1e-12
      ? 1
      : 1 - observed / expected;

  const interpretation = !defined
    ? 'Not enough ratings yet to judge agreement.'
    : alpha >= 0.8
      ? 'Markers agree closely across all criteria.'
      : alpha >= 0.667
        ? 'Markers mostly agree, with a few scripts worth a second look.'
        : 'Markers disagree enough that a moderation pass is worth it.';

  return {
    defined,
    alpha,
    level,
    units: usableUnits,
    raters: raterIds.size,
    pairableRatings: pairable,
    observedDisagreement: observed,
    expectedDisagreement: expected,
    values,
    coincidence,
    interpretation,
  };
}

/* ------------------------------------------------------------------------- */
/* Marker severity                                                           */
/* ------------------------------------------------------------------------- */

export interface RaterObservation {
  submissionId: string;
  raterId: string;
  score: number;
  maxScore?: number;
}

export interface RaterSeverity {
  raterId: string;
  /** Positive means harsher than the group, negative means more generous. */
  severity: number;
  ratings: number;
  meanScoreRatio: number;
  /** Rough mark difference versus peers on shared scripts. */
  markDelta: number;
}

export interface SeverityResult {
  severities: RaterSeverity[];
  iterations: number;
  converged: boolean;
  maxChange: number;
  spread: number;
  zeroSum: number;
  interpretation: string;
}

export interface SeverityOptions {
  maxIterations?: number;
  tolerance?: number;
  damping?: number;
}

const logit = (proportion: number): number => {
  const clamped = Math.min(1 - 1e-6, Math.max(1e-6, proportion));
  return Math.log(clamped / (1 - clamped));
};

/**
 * Fits the rater severity offsets by alternating conditional fitting on the
 * logit scale. Submission difficulties and rater hard/soft offsets are
 * updated in turn until the largest offset change drops below tolerance.
 */
export function estimateRaterSeverity(
  observations: RaterObservation[],
  options: SeverityOptions = {},
): SeverityResult {
  const rows = (observations ?? []).filter((entry) =>
    entry
    && Number.isFinite(Number(entry.score))
    && Number.isFinite(Number(entry.maxScore ?? 1))
    && Number(entry.maxScore ?? 1) > 0);
  const maxIterations = Math.max(1, Math.floor(Number(options.maxIterations) || 60));
  const tolerance = Number(options.tolerance) || 1e-10;
  const damping = Math.min(1, Math.max(0.1, Number(options.damping) || 0.7));

  const submissions = [...new Set(rows.map((entry) => entry.submissionId))];
  const raters = [...new Set(rows.map((entry) => entry.raterId))].sort();
  const theta = new Map(submissions.map((id) => [id, 0]));
  const severity = new Map(raters.map((id) => [id, 0]));
  const bySubmission = new Map<string, Array<{ raterId: string; logit: number }>>();
  const byRater = new Map<string, Array<{ submissionId: string; logit: number; maxScore: number; score: number }>>();

  for (const entry of rows) {
    const maxScore = Math.max(1, Number(entry.maxScore ?? 1));
    const logitScore = logit(Number(entry.score) / maxScore);
    if (!bySubmission.has(entry.submissionId)) bySubmission.set(entry.submissionId, []);
    bySubmission.get(entry.submissionId)!.push({ raterId: entry.raterId, logit: logitScore });
    if (!byRater.has(entry.raterId)) byRater.set(entry.raterId, []);
    byRater.get(entry.raterId)!.push({ submissionId: entry.submissionId, logit: logitScore, maxScore, score: Number(entry.score) });
  }

  let iterations = 0;
  let maxChange = Number.POSITIVE_INFINITY;
  for (; iterations < maxIterations; iterations += 1) {
    // Submission ability: average of (observed logit + rater severity).
    for (const [submissionId, entries] of bySubmission) {
      const target = entries.reduce((sum, entry) => sum + entry.logit + (severity.get(entry.raterId) ?? 0), 0) / entries.length;
      theta.set(submissionId, (theta.get(submissionId) ?? 0) + damping * (target - (theta.get(submissionId) ?? 0)));
    }
    // Rater severity: average of (ability - observed logit).
    maxChange = 0;
    for (const raterId of raters) {
      const entries = byRater.get(raterId)!;
      const target = entries.reduce((sum, entry) => sum + ((theta.get(entry.submissionId) ?? 0) - entry.logit), 0) / entries.length;
      const previous = severity.get(raterId) ?? 0;
      const next = previous + damping * (target - previous);
      severity.set(raterId, next);
      maxChange = Math.max(maxChange, Math.abs(next - previous));
    }
    // Identify: offsets sum to zero, the shared shift moves into ability.
    const meanOffset = raters.reduce((sum, raterId) => sum + (severity.get(raterId) ?? 0), 0) / Math.max(1, raters.length);
    if (Math.abs(meanOffset) > 0) {
      for (const raterId of raters) severity.set(raterId, (severity.get(raterId) ?? 0) - meanOffset);
      for (const submissionId of submissions) theta.set(submissionId, (theta.get(submissionId) ?? 0) + meanOffset);
    }
    if (maxChange < tolerance) {
      iterations += 1;
      break;
    }
  }

  const meanMax = rows.length
    ? rows.reduce((sum, entry) => sum + Math.max(1, Number(entry.maxScore ?? 1)), 0) / rows.length
    : 1;
  const severities: RaterSeverity[] = raters.map((raterId) => {
    const entries = byRater.get(raterId)!;
    const ratio = entries.reduce((sum, entry) => sum + entry.score / entry.maxScore, 0) / entries.length;
    const peerRatio = entries.reduce((sum, entry) => {
      const peers = (bySubmission.get(entry.submissionId) ?? []).filter((peer) => peer.raterId !== raterId);
      if (!peers.length) return sum + entry.score / entry.maxScore;
      return sum + peers.reduce((peerSum, peer) => peerSum + Math.exp(peer.logit) / (1 + Math.exp(peer.logit)), 0) / peers.length;
    }, 0) / entries.length;
    return {
      raterId,
      severity: severity.get(raterId) ?? 0,
      ratings: entries.length,
      meanScoreRatio: ratio,
      markDelta: (peerRatio - ratio) * meanMax,
    };
  });

  const offsets = severities.map((entry) => entry.severity);
  const spread = offsets.length ? Math.max(...offsets) - Math.min(...offsets) : 0;
  const zeroSum = offsets.reduce((sum, value) => sum + value, 0);
  const interpretation = severities.length < 2
    ? 'Add a second marker to compare consistency.'
    : spread >= 0.6
      ? `Markers differ noticeably: the harshest and most generous are roughly ${Math.max(1, Math.round(spread * meanMax * 0.8))} marks apart on the same script.`
      : spread >= 0.25
        ? 'A small difference between markers, worth a quick calibration chat.'
        : 'Markers agree closely across all criteria.';

  return {
    severities,
    iterations,
    converged: maxChange < tolerance,
    maxChange,
    spread,
    zeroSum,
    interpretation,
  };
}

export interface ModerationAlert {
  raterId: string;
  direction: 'harsher' | 'more generous';
  severity: number;
  markDelta: number;
  message: string;
}

/** Plain-English alerts for markers who sit far from the group. */
export function moderationAlerts(result: SeverityResult, options: { severityThreshold?: number; minRatings?: number } = {}): ModerationAlert[] {
  const severityThreshold = Number(options.severityThreshold) || 0.25;
  const minRatings = Math.max(1, Math.floor(Number(options.minRatings) || 3));
  return (result.severities ?? [])
    .filter((entry) => Math.abs(entry.severity) >= severityThreshold && entry.ratings >= minRatings)
    .sort((left, right) => Math.abs(right.severity) - Math.abs(left.severity))
    .map((entry) => {
      const direction = entry.severity > 0 ? 'harsher' : 'more generous';
      const marks = Math.abs(entry.markDelta);
      const amount = marks >= 0.1 ? `about ${marks.toFixed(1)} mark${marks.toFixed(1) === '1.0' ? '' : 's'}` : 'a little';
      return {
        raterId: entry.raterId,
        direction,
        severity: entry.severity,
        markDelta: entry.markDelta,
        message: `${entry.raterId} is marking ${amount} ${direction} than peers across ${entry.ratings} shared script${entry.ratings === 1 ? '' : 's'}. A short calibration pass would even this out.`,
      };
    });
}
