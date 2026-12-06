/**
 * Session Interaction Intensity Derivative Analysis Utility
 *
 * Uses numerical calculus (central finite differences, 2nd-order endpoint stencils,
 * second derivative acceleration d²N/dt², third derivative jerk d³N/dt³, and
 * Richardson extrapolation for lim_{Δt -> 0+} ΔN/Δt) to compute the instantaneous
 * rate of change in student interaction intensity throughout an assessment session.
 */

export interface InteractionSample {
  /** Elapsed session time in minutes (non-decreasing). */
  timeMinutes: number;
  /** Cumulative observable interactions (keystrokes, edits, clicks, formula actions). */
  cumulativeInteractions: number;
  /** Optional question block identifier at this timestamp. */
  blockId?: string;
  /** Optional focus integrity weight in [0, 1] during this interval. */
  focusWeight?: number;
}

export type IntensityPhase = 'ramping' | 'steady_flow' | 'fatigue_drop' | 'idle' | 'spike';

export interface InteractionDerivativePoint {
  timeMinutes: number;
  cumulativeInteractions: number;
  /** First derivative dN/dt: instantaneous interactions per minute. */
  intensityRate: number;
  /** Second derivative d²N/dt²: acceleration of interaction intensity (interactions/min²). */
  intensityAcceleration: number;
  /** Third derivative d³N/dt³: jerk / abruptness of pacing changes. */
  jerk: number;
  /** Focus-weighted instantaneous rate: (dN/dt) * focusWeight. */
  focusAdjustedRate: number;
  phase: IntensityPhase;
}

export interface SessionInteractionDerivativeReport {
  points: InteractionDerivativePoint[];
  /** Maximum instantaneous rate dN/dt (interactions/min). */
  peakIntensityRate: number;
  /** Mean instantaneous rate dN/dt across the session (interactions/min). */
  meanIntensityRate: number;
  /** Richardson-extrapolated terminal instantaneous rate lim_{Δt -> 0+} ΔN/Δt. */
  latestInstantaneousRate: number;
  /** Mean second derivative d²N/dt² (positive = accelerating engagement, negative = tapering). */
  meanAcceleration: number;
  /** Standard deviation of dN/dt (lower at healthy rate = steady deliberate flow). */
  volatilityIndex: number;
  /** Fraction [0..1] of sample points in steady thoughtful flow (3.5..16 IPM, calm acceleration). */
  sustainedFlowRatio: number;
  /** Definite integral ∫ (dN/dt) * focus(t) dt of productive interaction work. */
  totalFocusAdjustedWork: number;
  /** Normalized 0..100 score feeding directly into the Teacher Portal Observable Effort index. */
  derivativeEffortScore: number;
  /** Human-readable diagnosis of the student's pacing curve. */
  summaryLabel: string;
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, value));
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

/**
 * Compute first derivative dy/dt on possibly non-uniformly spaced grid t[]
 * using Lagrange 3-point interpolation derivative (exact for quadratics, O(h²)).
 */
function firstDerivativeNonUniform(ts: number[], ys: number[]): number[] {
  const n = ts.length;
  if (n === 0) return [];
  if (n === 1) return [0];
  if (n === 2) {
    const dt = Math.max(1e-4, ts[1] - ts[0]);
    const slope = (ys[1] - ys[0]) / dt;
    return [slope, slope];
  }

  const dy = new Array<number>(n).fill(0);
  for (let i = 0; i < n; i++) {
    if (i === 0) {
      // 3-point forward Lagrange derivative at t0
      const h1 = Math.max(1e-4, ts[1] - ts[0]);
      const h2 = Math.max(1e-4, ts[2] - ts[1]);
      const c0 = -(2 * h1 + h2) / (h1 * (h1 + h2));
      const c1 = (h1 + h2) / (h1 * h2);
      const c2 = -h1 / (h2 * (h1 + h2));
      dy[i] = c0 * ys[0] + c1 * ys[1] + c2 * ys[2];
    } else if (i === n - 1) {
      // 3-point backward Lagrange derivative at t_{n-1}
      const h1 = Math.max(1e-4, ts[n - 2] - ts[n - 3]);
      const h2 = Math.max(1e-4, ts[n - 1] - ts[n - 2]);
      const c0 = h2 / (h1 * (h1 + h2));
      const c1 = -(h1 + h2) / (h1 * h2);
      const c2 = (h1 + 2 * h2) / (h2 * (h1 + h2));
      dy[i] = c0 * ys[n - 3] + c1 * ys[n - 2] + c2 * ys[n - 1];
    } else {
      // Non-uniform central 3-point Lagrange derivative at t_i
      const hm = Math.max(1e-4, ts[i] - ts[i - 1]);
      const hp = Math.max(1e-4, ts[i + 1] - ts[i]);
      const cPrev = -hp / (hm * (hm + hp));
      const cCurr = (hp - hm) / (hm * hp);
      const cNext = hm / (hp * (hm + hp));
      dy[i] = cPrev * ys[i - 1] + cCurr * ys[i] + cNext * ys[i + 1];
    }
  }
  return dy;
}

/**
 * Computes instantaneous rate of change in student interaction intensity (dN/dt),
 * acceleration (d²N/dt²), jerk (d³N/dt³), and a normalized derivativeEffortScore (0..100).
 */
export function computeInteractionIntensityDerivatives(
  rawSamples: InteractionSample[],
): SessionInteractionDerivativeReport {
  if (!rawSamples || rawSamples.length === 0) {
    return {
      points: [],
      peakIntensityRate: 0,
      meanIntensityRate: 0,
      latestInstantaneousRate: 0,
      meanAcceleration: 0,
      volatilityIndex: 0,
      sustainedFlowRatio: 0,
      totalFocusAdjustedWork: 0,
      derivativeEffortScore: 0,
      summaryLabel: 'No interaction samples',
    };
  }

  // Sort chronologically and merge/enforce strictly increasing timestamps & monotonic cumulative count
  const sorted = [...rawSamples]
    .filter((s) => Number.isFinite(s.timeMinutes) && Number.isFinite(s.cumulativeInteractions))
    .sort((a, b) => a.timeMinutes - b.timeMinutes);

  if (sorted.length === 0) {
    return {
      points: [],
      peakIntensityRate: 0,
      meanIntensityRate: 0,
      latestInstantaneousRate: 0,
      meanAcceleration: 0,
      volatilityIndex: 0,
      sustainedFlowRatio: 0,
      totalFocusAdjustedWork: 0,
      derivativeEffortScore: 0,
      summaryLabel: 'No valid interaction samples',
    };
  }

  const deduped: Array<{ t: number; n: number; focus: number }> = [];
  let runningMaxN = 0;
  for (const s of sorted) {
    const t = Math.max(0, s.timeMinutes);
    runningMaxN = Math.max(runningMaxN, Math.max(0, s.cumulativeInteractions));
    const focus = clamp(s.focusWeight ?? 1, 0, 1);
    const prev = deduped[deduped.length - 1];
    if (prev && Math.abs(t - prev.t) < 1e-4) {
      prev.n = runningMaxN;
      prev.focus = (prev.focus + focus) / 2;
    } else {
      deduped.push({ t, n: runningMaxN, focus });
    }
  }

  if (deduped.length === 1) {
    const only = deduped[0];
    return {
      points: [
        {
          timeMinutes: round2(only.t),
          cumulativeInteractions: round1(only.n),
          intensityRate: 0,
          intensityAcceleration: 0,
          jerk: 0,
          focusAdjustedRate: 0,
          phase: 'idle',
        },
      ],
      peakIntensityRate: 0,
      meanIntensityRate: 0,
      latestInstantaneousRate: 0,
      meanAcceleration: 0,
      volatilityIndex: 0,
      sustainedFlowRatio: 0,
      totalFocusAdjustedWork: 0,
      derivativeEffortScore: only.n > 0 ? 20 : 0,
      summaryLabel: 'Single checkpoint',
    };
  }

  const ts = deduped.map((d) => d.t);
  const ns = deduped.map((d) => d.n);

  // First derivative dN/dt (clamped non-negative since cumulative interactions are monotonic)
  const rawRates = firstDerivativeNonUniform(ts, ns).map((r) => clamp(r, 0, 80));
  // Second derivative d²N/dt² (acceleration of interaction intensity)
  const rawAccel = firstDerivativeNonUniform(ts, rawRates);
  // Third derivative d³N/dt³ (jerk)
  const rawJerk = deduped.length >= 3 ? firstDerivativeNonUniform(ts, rawAccel) : new Array<number>(deduped.length).fill(0);

  let flowCount = 0;
  const points: InteractionDerivativePoint[] = deduped.map((d, i) => {
    const rate = rawRates[i];
    const accel = rawAccel[i];
    const jerk = rawJerk[i];
    const focusAdj = rate * d.focus;

    let phase: IntensityPhase;
    if (rate < 1.2) {
      phase = 'idle';
    } else if (rate > 24 || accel > 4.5) {
      phase = 'spike';
    } else if (accel > 0.65) {
      phase = 'ramping';
    } else if (accel < -0.75) {
      phase = 'fatigue_drop';
    } else {
      phase = 'steady_flow';
    }

    if (rate >= 3.5 && rate <= 16.5 && Math.abs(accel) <= 2.4) {
      flowCount += 1;
    }

    return {
      timeMinutes: round2(d.t),
      cumulativeInteractions: round1(d.n),
      intensityRate: round2(rate),
      intensityAcceleration: round2(accel),
      jerk: round2(jerk),
      focusAdjustedRate: round2(focusAdj),
      phase,
    };
  });

  const n = points.length;
  const peakIntensityRate = round2(Math.max(...rawRates));
  const meanIntensityRate = round2(rawRates.reduce((s, v) => s + v, 0) / n);
  const meanAcceleration = round2(rawAccel.reduce((s, v) => s + v, 0) / n);

  // Variance & std dev (volatility of dN/dt)
  const variance = rawRates.reduce((s, v) => s + (v - meanIntensityRate) ** 2, 0) / n;
  const volatilityIndex = round2(Math.sqrt(variance));

  // Richardson extrapolation for instantaneous terminal limit lim_{Δt -> 0+} ΔN/Δt
  let latestInstantaneousRate = rawRates[n - 1];
  if (n >= 3) {
    const dt1 = Math.max(1e-4, ts[n - 1] - ts[n - 2]);
    const dt2 = Math.max(1e-4, ts[n - 1] - ts[n - 3]);
    const sec1 = (ns[n - 1] - ns[n - 2]) / dt1;
    const sec2 = (ns[n - 1] - ns[n - 3]) / dt2;
    const ratio = dt2 / dt1;
    if (ratio > 1.05) {
      const extrap = (ratio * sec1 - sec2) / (ratio - 1);
      latestInstantaneousRate = clamp(extrap, 0, 80);
    }
  }
  latestInstantaneousRate = round2(latestInstantaneousRate);

  // Trapezoidal integral of focus-adjusted instantaneous interaction rate: ∫ (dN/dt) * focus(t) dt
  let totalFocusAdjustedWork = 0;
  for (let i = 0; i < n - 1; i++) {
    const dt = ts[i + 1] - ts[i];
    totalFocusAdjustedWork += 0.5 * dt * (points[i].focusAdjustedRate + points[i + 1].focusAdjustedRate);
  }
  totalFocusAdjustedWork = round1(totalFocusAdjustedWork);

  const sustainedFlowRatio = round2(flowCount / n);

  // Map calculus diagnostics to a 0..100 observable effort contribution:
  // 1. Optimal mean intensity band ~5..14 interactions/min (45% weight)
  let cadenceScore: number;
  if (meanIntensityRate <= 0.1) cadenceScore = 0;
  else if (meanIntensityRate < 5) cadenceScore = (meanIntensityRate / 5) * 80;
  else if (meanIntensityRate <= 14) cadenceScore = 80 + (1 - Math.abs(meanIntensityRate - 9.2) / 4.8) * 20;
  else if (meanIntensityRate <= 26) cadenceScore = 92 - ((meanIntensityRate - 14) / 12) * 22;
  else cadenceScore = Math.max(40, 70 - (meanIntensityRate - 26) * 1.4);

  // 2. Sustained flow ratio (30% weight)
  const flowScore = sustainedFlowRatio * 100;

  // 3. Pacing stability (penalizes erratic idle-then-spam volatility) (15% weight)
  const stabilityScore = clamp(100 - Math.max(0, volatilityIndex - 1.6) * 9.5, 25, 100);

  // 4. Positive/non-collapsing acceleration bonus (10% weight)
  const accelScore = clamp(72 + meanAcceleration * 14, 25, 100);

  const derivativeEffortScore = clamp(
    round1(cadenceScore * 0.45 + flowScore * 0.3 + stabilityScore * 0.15 + accelScore * 0.1),
    0,
    100,
  );

  let summaryLabel = 'Steady deliberate flow';
  if (meanIntensityRate < 2.2) summaryLabel = 'Sparse / low-activity cadence';
  else if (meanIntensityRate > 22 || volatilityIndex > 8.5) summaryLabel = 'Erratic burst-and-pause spikes';
  else if (meanAcceleration < -0.55) summaryLabel = 'Late-session fatigue tapering';
  else if (meanAcceleration > 0.55) summaryLabel = 'Accelerating engagement momentum';

  return {
    points,
    peakIntensityRate,
    meanIntensityRate,
    latestInstantaneousRate,
    meanAcceleration,
    volatilityIndex,
    sustainedFlowRatio,
    totalFocusAdjustedWork,
    derivativeEffortScore,
    summaryLabel,
  };
}

/**
 * Helper to synthesize chronological cumulative interaction checkpoints from
 * question-block dwell telemetry (or session totals when block traces aren't stored yet).
 */
export function buildSessionInteractionSeriesFromBlocks(
  blocks: Array<{
    questionId?: string;
    label?: string;
    dwellSeconds: number;
    interactions?: number;
    focusWeight?: number;
  }>,
  fallbackFocusIntegrity = 90,
): InteractionSample[] {
  const focusDefault = clamp(fallbackFocusIntegrity / 100, 0.2, 1);
  if (!blocks || blocks.length === 0) return [];

  const samples: InteractionSample[] = [
    { timeMinutes: 0, cumulativeInteractions: 0, blockId: 'start', focusWeight: focusDefault },
  ];

  let elapsedMin = 0;
  let cumN = 0;

  for (const blk of blocks) {
    const durMin = Math.max(0.25, (Number(blk.dwellSeconds) || 0) / 60);
    const count = Math.max(0, Number(blk.interactions) || 0);
    const fw = clamp(blk.focusWeight ?? focusDefault, 0.2, 1);

    // Midpoint checkpoint for smooth curvature estimation inside longer blocks
    if (durMin >= 3) {
      samples.push({
        timeMinutes: round2(elapsedMin + durMin * 0.5),
        cumulativeInteractions: round1(cumN + count * 0.48),
        blockId: blk.label || blk.questionId,
        focusWeight: fw,
      });
    }

    elapsedMin += durMin;
    cumN += count;
    samples.push({
      timeMinutes: round2(elapsedMin),
      cumulativeInteractions: round1(cumN),
      blockId: blk.label || blk.questionId,
      focusWeight: fw,
    });
  }

  return samples;
}

/**
 * Returns true when the student's interaction intensity curve (dN/dt) exhibits a
 * meaningful pacing shift (strong acceleration/deceleration, volatility, spike, or fatigue drop).
 * Used to drive a subtle, reduced-motion-safe pulse on the Teacher Portal dN/dt readout.
 */
export function hasSignificantPaceShift(report: SessionInteractionDerivativeReport | null | undefined): boolean {
  if (!report || !report.points || report.points.length < 2) return false;
  if (Math.abs(report.meanAcceleration) >= 0.45) return true;
  if (report.volatilityIndex >= 3.0) return true;
  const minRate = Math.min(...report.points.map((p) => p.intensityRate));
  if (report.peakIntensityRate - minRate >= 5.5) return true;
  return report.points.some((p) => p.phase === 'spike' || p.phase === 'fatigue_drop');
}

/**
 * RFC 4180 CSV cell escaping with spreadsheet formula-injection protection.
 * Prefixes dangerous leading characters (=, @, tab, CR, or non-numeric +/-) with a single quote.
 */
export function escapeCsvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  let str = String(value);
  const isSignedNumber = /^[+-]\d+(?:\.\d+)?$/.test(str.trim());
  if (/^[=@\t\r]/.test(str) || (/^[+-]/.test(str) && !isSignedNumber)) {
    str = `'${str}`;
  }
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function csvRow(cells: unknown[]): string {
  return cells.map(escapeCsvCell).join(',');
}

export interface AdaptiveEffortCsvPayload {
  exportedAtIso: string;
  role: 'teacher' | 'student';
  cohortSource: 'live' | 'calibration_sample';
  summary: {
    ewmaMastery: number;
    observableEffort: number;
    derivativeEffortFeed: number;
    compositeReadiness: number;
    thetaAbility: number;
    nextTargetDifficultyB: number;
    recommendedTier: string;
    quadrantLabel: string;
    meanIntensityRate: number;
    peakIntensityRate: number;
    meanAcceleration: number;
    volatilityIndex: number;
    sustainedFlowRatio: number;
    totalFocusAdjustedWork: number;
  };
  attempts: Array<{
    label: string;
    subject: string;
    scorePercent: number;
    effortIndex: number;
    interactionsPerMin: number;
    timeEfficiency: number;
    blockDwell: number;
    revisionDepth: number;
    evidenceDensity: number;
    focusIntegrity: number;
    persistence: number;
    compositeScore: number;
    stakesWeight: number;
    bloomWeight: number;
    quadrantLabel: string;
    recommendedTier: string;
    rapidGuessFlag: boolean;
  }>;
  derivativePoints: InteractionDerivativePoint[];
  questionWeights: Array<{
    label: string;
    topic: string;
    subject: string;
    baseMarks: number;
    adjustedWeightMarks: number;
    weightDeltaPercent: number;
    dwellSeconds: number;
    targetSeconds: number;
    interactionsPerMin: number;
    blockEffortScore: number;
    rawScorePercent: number;
    pacingStatus: string;
    rationale: string;
  }>;
  flaggedTopics: Array<{
    topic: string;
    subject: string;
    severity: string;
    attemptCount: number;
    avgEffort: number;
    avgScore: number;
    effortScoreGap: number;
    formativeFeedback: string;
  }>;
}

/**
 * Generates a clean multi-section CSV file for offline teacher review of
 * Adaptive Effort Analytics, derivative pacing curves (dN/dt), adaptive weights, and flagged topics.
 */
export function buildAdaptiveEffortCsv(payload: AdaptiveEffortCsvPayload): string {
  const lines: string[] = [];

  lines.push(csvRow(['SECTION', 'SUMMARY_METRICS']));
  lines.push(csvRow(['Metric', 'Value']));
  lines.push(csvRow(['Exported At (ISO)', payload.exportedAtIso]));
  lines.push(csvRow(['Portal Role', payload.role]));
  lines.push(csvRow(['Cohort Source', payload.cohortSource]));
  lines.push(csvRow(['Weighted Mastery EWMA (%)', payload.summary.ewmaMastery]));
  lines.push(csvRow(['Observable Effort Index (/100)', payload.summary.observableEffort]));
  lines.push(csvRow(['Derivative Effort Feed (/100)', payload.summary.derivativeEffortFeed]));
  lines.push(csvRow(['Composite Readiness (/100)', payload.summary.compositeReadiness]));
  lines.push(csvRow(['IRT Ability (theta)', payload.summary.thetaAbility]));
  lines.push(csvRow(['Target Difficulty (b)', payload.summary.nextTargetDifficultyB]));
  lines.push(csvRow(['Recommended Tier', payload.summary.recommendedTier]));
  lines.push(csvRow(['Effort-Mastery Quadrant', payload.summary.quadrantLabel]));
  lines.push(csvRow(['Mean Instantaneous Rate dN/dt (IPM)', payload.summary.meanIntensityRate]));
  lines.push(csvRow(['Peak Instantaneous Rate dN/dt (IPM)', payload.summary.peakIntensityRate]));
  lines.push(csvRow(['Mean Acceleration d2N/dt2 (IPM/min)', payload.summary.meanAcceleration]));
  lines.push(csvRow(['Volatility Index (std dN/dt)', payload.summary.volatilityIndex]));
  lines.push(csvRow(['Sustained Flow Ratio (%)', Math.round(payload.summary.sustainedFlowRatio * 100)]));
  lines.push(csvRow(['Focus-Adjusted Work Integral', payload.summary.totalFocusAdjustedWork]));
  lines.push('');

  lines.push(csvRow(['SECTION', 'ATTEMPT_EVALUATIONS']));
  lines.push(
    csvRow([
      'Assessment',
      'Subject',
      'Raw Score (%)',
      'Observable Effort (/100)',
      'IPM',
      'Time Efficiency',
      'Block Dwell',
      'Revision Depth',
      'Evidence Density',
      'Focus Integrity',
      'Persistence',
      'Composite Score',
      'Stakes Weight',
      'Bloom Weight',
      'Quadrant',
      'Next Tier',
      'Rapid Guess Flag',
    ]),
  );
  for (const att of payload.attempts) {
    lines.push(
      csvRow([
        att.label,
        att.subject,
        att.scorePercent,
        att.effortIndex,
        att.interactionsPerMin,
        att.timeEfficiency,
        att.blockDwell,
        att.revisionDepth,
        att.evidenceDensity,
        att.focusIntegrity,
        att.persistence,
        att.compositeScore,
        att.stakesWeight,
        att.bloomWeight,
        att.quadrantLabel,
        att.recommendedTier,
        att.rapidGuessFlag ? 'YES' : 'NO',
      ]),
    );
  }
  lines.push('');

  lines.push(csvRow(['SECTION', 'INTERACTION_INTENSITY_DERIVATIVES']));
  lines.push(
    csvRow([
      'Elapsed Time (min)',
      'Cumulative Interactions (N)',
      'dN/dt (IPM)',
      'd2N/dt2 (Acceleration)',
      'd3N/dt3 (Jerk)',
      'Focus-Adjusted dN/dt',
      'Pacing Phase',
    ]),
  );
  for (const pt of payload.derivativePoints) {
    lines.push(
      csvRow([
        pt.timeMinutes,
        pt.cumulativeInteractions,
        pt.intensityRate,
        pt.intensityAcceleration,
        pt.jerk,
        pt.focusAdjustedRate,
        pt.phase,
      ]),
    );
  }
  lines.push('');

  lines.push(csvRow(['SECTION', 'ADAPTIVE_QUESTION_WEIGHTS']));
  lines.push(
    csvRow([
      'Question Label',
      'Topic',
      'Subject',
      'Base Marks',
      'Adjusted Marks',
      'Weight Shift (%)',
      'Dwell Time (s)',
      'Target Time (s)',
      'IPM',
      'Block Effort (/100)',
      'Raw Score (%)',
      'Pacing Status',
      'Rationale',
    ]),
  );
  for (const qw of payload.questionWeights) {
    lines.push(
      csvRow([
        qw.label,
        qw.topic,
        qw.subject,
        qw.baseMarks,
        qw.adjustedWeightMarks,
        qw.weightDeltaPercent,
        qw.dwellSeconds,
        qw.targetSeconds,
        qw.interactionsPerMin,
        qw.blockEffortScore,
        qw.rawScorePercent,
        qw.pacingStatus,
        qw.rationale,
      ]),
    );
  }
  lines.push('');

  lines.push(csvRow(['SECTION', 'FLAGGED_HIGH_EFFORT_LOW_SCORE_TOPICS']));
  lines.push(
    csvRow([
      'Topic',
      'Subject',
      'Severity',
      'Attempts',
      'Avg Effort (/100)',
      'Avg Score (%)',
      'Effort-Score Gap',
      'Formative Feedback',
    ]),
  );
  for (const ft of payload.flaggedTopics) {
    lines.push(
      csvRow([
        ft.topic,
        ft.subject,
        ft.severity,
        ft.attemptCount,
        ft.avgEffort,
        ft.avgScore,
        ft.effortScoreGap,
        ft.formativeFeedback,
      ]),
    );
  }

  return lines.join('\r\n');
}

