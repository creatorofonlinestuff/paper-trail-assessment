import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAdaptiveEffortCsv,
  buildSessionInteractionSeriesFromBlocks,
  computeInteractionIntensityDerivatives,
  escapeCsvCell,
  hasSignificantPaceShift,
} from './aiAnalysis';

test('computeInteractionIntensityDerivatives matches exact analytical derivative for quadratic N(t) = 2t² + 4t', () => {
  // Exact: dN/dt = 4t + 4, d²N/dt² = 4
  const samples = [0, 1, 2, 3, 4].map((t) => ({
    timeMinutes: t,
    cumulativeInteractions: 2 * t * t + 4 * t,
    focusWeight: 1,
  }));

  const report = computeInteractionIntensityDerivatives(samples);
  assert.equal(report.points.length, 5);

  for (const pt of report.points) {
    const expectedRate = 4 * pt.timeMinutes + 4;
    assert.ok(
      Math.abs(pt.intensityRate - expectedRate) < 0.05,
      `At t=${pt.timeMinutes}, expected dN/dt=${expectedRate}, got ${pt.intensityRate}`,
    );
  }
  // Second derivative on quadratic should be ~4
  assert.ok(Math.abs(report.meanAcceleration - 4) < 0.1, `Expected d²N/dt²≈4, got ${report.meanAcceleration}`);
  assert.ok(report.latestInstantaneousRate >= 19.5);
});

test('steady deliberate flow earns a higher derivativeEffortScore than sparse idle activity', () => {
  const steady = computeInteractionIntensityDerivatives([
    { timeMinutes: 0, cumulativeInteractions: 0, focusWeight: 1 },
    { timeMinutes: 5, cumulativeInteractions: 45, focusWeight: 1 },
    { timeMinutes: 10, cumulativeInteractions: 92, focusWeight: 0.98 },
    { timeMinutes: 15, cumulativeInteractions: 138, focusWeight: 1 },
    { timeMinutes: 20, cumulativeInteractions: 184, focusWeight: 1 },
  ]);

  const idle = computeInteractionIntensityDerivatives([
    { timeMinutes: 0, cumulativeInteractions: 0, focusWeight: 0.5 },
    { timeMinutes: 5, cumulativeInteractions: 2, focusWeight: 0.4 },
    { timeMinutes: 10, cumulativeInteractions: 3, focusWeight: 0.5 },
    { timeMinutes: 15, cumulativeInteractions: 4, focusWeight: 0.4 },
  ]);

  assert.ok(steady.derivativeEffortScore >= 85, `Expected high steady score, got ${steady.derivativeEffortScore}`);
  assert.ok(idle.derivativeEffortScore < 40, `Expected low idle score, got ${idle.derivativeEffortScore}`);
  assert.equal(steady.sustainedFlowRatio, 1);
  assert.ok(steady.totalFocusAdjustedWork > 175);
});

test('buildSessionInteractionSeriesFromBlocks produces valid monotonic checkpoints', () => {
  const series = buildSessionInteractionSeriesFromBlocks([
    { label: 'Q1', dwellSeconds: 240, interactions: 36 },
    { label: 'Q2', dwellSeconds: 360, interactions: 54 },
  ]);

  assert.ok(series.length >= 4);
  for (let i = 1; i < series.length; i++) {
    assert.ok(series[i].timeMinutes > series[i - 1].timeMinutes);
    assert.ok(series[i].cumulativeInteractions >= series[i - 1].cumulativeInteractions);
  }
  const report = computeInteractionIntensityDerivatives(series);
  assert.ok(report.meanIntensityRate > 7 && report.meanIntensityRate < 11);
});

test('hasSignificantPaceShift detects strong acceleration/spikes and ignores steady cadence', () => {
  const steady = computeInteractionIntensityDerivatives([
    { timeMinutes: 0, cumulativeInteractions: 0, focusWeight: 1 },
    { timeMinutes: 5, cumulativeInteractions: 40, focusWeight: 1 },
    { timeMinutes: 10, cumulativeInteractions: 80, focusWeight: 1 },
    { timeMinutes: 15, cumulativeInteractions: 120, focusWeight: 1 },
  ]);
  assert.equal(hasSignificantPaceShift(steady), false);

  const shifting = computeInteractionIntensityDerivatives([
    { timeMinutes: 0, cumulativeInteractions: 0, focusWeight: 1 },
    { timeMinutes: 2, cumulativeInteractions: 4, focusWeight: 1 },
    { timeMinutes: 4, cumulativeInteractions: 58, focusWeight: 1 },
    { timeMinutes: 8, cumulativeInteractions: 62, focusWeight: 0.7 },
  ]);
  assert.equal(hasSignificantPaceShift(shifting), true);
});

test('escapeCsvCell handles RFC 4180 quoting and neutralizes spreadsheet formulas while keeping signed numbers', () => {
  assert.equal(escapeCsvCell('=CMD()'), "'=CMD()");
  assert.equal(escapeCsvCell('@SUM(A1:A2)'), "'@SUM(A1:A2)");
  assert.equal(escapeCsvCell('+SUM(A1)'), "'+SUM(A1)");
  assert.equal(escapeCsvCell('-12.5'), '-12.5');
  assert.equal(escapeCsvCell('Alpha, "Beta"'), '"Alpha, ""Beta"""');
});

test('buildAdaptiveEffortCsv includes all 5 teacher review sections', () => {
  const csv = buildAdaptiveEffortCsv({
    exportedAtIso: '2026-12-05T10:00:00.000Z',
    role: 'teacher',
    cohortSource: 'live',
    summary: {
      ewmaMastery: 78.4,
      observableEffort: 82.1,
      derivativeEffortFeed: 85,
      compositeReadiness: 80.2,
      thetaAbility: 0.6,
      nextTargetDifficultyB: -0.1,
      recommendedTier: 'Rigorous',
      quadrantLabel: 'Breakthrough Mastery',
      meanIntensityRate: 9.2,
      peakIntensityRate: 14.1,
      meanAcceleration: 0.3,
      volatilityIndex: 2.1,
      sustainedFlowRatio: 0.8,
      totalFocusAdjustedWork: 192.4,
    },
    attempts: [],
    derivativePoints: [],
    questionWeights: [],
    flaggedTopics: [],
  });
  assert.ok(csv.includes('SUMMARY_METRICS'));
  assert.ok(csv.includes('ATTEMPT_EVALUATIONS'));
  assert.ok(csv.includes('INTERACTION_INTENSITY_DERIVATIVES'));
  assert.ok(csv.includes('ADAPTIVE_QUESTION_WEIGHTS'));
  assert.ok(csv.includes('FLAGGED_HIGH_EFFORT_LOW_SCORE_TOPICS'));
  assert.ok(csv.includes('78.4'));
});

