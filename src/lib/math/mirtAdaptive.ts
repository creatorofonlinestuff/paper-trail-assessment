/**
 * Multidimensional adaptive measurement on top of the M-CIRT core.
 *
 * - KL item selection between the current ability vector and a competing one:
 *   KL_i(theta0 || theta1) = sum_x p0(x) log(p0(x) / p1(x)).
 * - Test Characteristic Curve: expected raw score per ability level.
 * - Standard Error of Measurement: SEM(theta) = 1 / sqrt(trace(I(theta))).
 *
 * Pure and deterministic; no item bank state is mutated.
 */

import { mirtGradient, mirtProbability, type MirtItem } from './mirtDiagnosis.ts';

function clampProbability(value: number): number {
  return Math.max(1e-9, Math.min(1 - 1e-9, value));
}

function round(value: number, digits = 4): number {
  return Number(value.toFixed(digits));
}

/** KL divergence between two ability hypotheses under one item's response distribution. */
export function mirtKlInformation(item: MirtItem, theta0: readonly number[], theta1: readonly number[]): number {
  const p0 = clampProbability(mirtProbability(theta0, item));
  const p1 = clampProbability(mirtProbability(theta1, item));
  const q0 = 1 - p0;
  const q1 = 1 - p1;
  return Math.max(0, p0 * Math.log(p0 / p1) + q0 * Math.log(q0 / q1));
}

export interface RankedMirtItem<T extends MirtItem> {
  item: T;
  kl: number;
  information: number;
  probability: number;
}

export interface MirtSelectionOptions {
  seen?: ReadonlySet<string>;
  excludeIds?: ReadonlySet<string>;
  limit?: number;
}

/**
 * Ranks items by KL divergence. Deterministic ordering: KL descending,
 * Fisher information descending, id ascending.
 */
export function selectNextMirtItem<T extends MirtItem>(
  items: readonly T[],
  theta0: readonly number[],
  theta1: readonly number[],
  options: MirtSelectionOptions = {},
): RankedMirtItem<T>[] {
  const seen = options.seen ?? new Set<string>();
  const excluded = options.excludeIds ?? new Set<string>();
  const ranked = items
    .filter((item) => item && !seen.has(item.id) && !excluded.has(item.id))
    .map((item) => {
      const gradient = mirtGradient(theta0, [item], [1]);
      const information = gradient.information.reduce((sum, row, dim) => sum + (row[dim] || 0), 0);
      return {
        item,
        kl: mirtKlInformation(item, theta0, theta1),
        information,
        probability: mirtProbability(theta0, item),
      };
    })
    .sort((left, right) => right.kl - left.kl || right.information - left.information || left.item.id.localeCompare(right.item.id));
  return options.limit ? ranked.slice(0, Math.max(0, options.limit)) : ranked;
}

/** SEM(theta) = 1 / sqrt(sum of item information at theta). */
export function standardErrorOfMeasurement(theta: readonly number[], items: readonly MirtItem[]): number {
  if (!items.length) return Infinity;
  const information = mirtGradient(theta, items, items.map(() => 1)).information;
  const trace = information.reduce((sum, row, dim) => sum + Math.max(0, row[dim] || 0), 0);
  return trace > 0 ? 1 / Math.sqrt(trace) : Infinity;
}

export interface MeasurementCurvePoint {
  theta: number;
  expectedScore: number;
  maxScore: number;
  sem: number;
  /** Marginal reliability against a unit-variance ability prior. */
  reliability: number;
}

/** TCC and SEM across an ability grid, for admin fairness audits. */
export function testCharacteristicCurve(items: readonly MirtItem[], thetas: readonly number[]): MeasurementCurvePoint[] {
  return thetas.map((theta) => {
    const expectedScore = items.reduce((sum, item) => sum + mirtProbability([theta], item), 0);
    const sem = standardErrorOfMeasurement([theta], items);
    const reliability = Number.isFinite(sem) ? Math.max(0, Math.min(1, 1 - sem * sem)) : 0;
    return {
      theta: round(theta, 3),
      expectedScore: round(expectedScore),
      maxScore: items.length,
      sem: Number.isFinite(sem) ? round(sem) : 99,
      reliability: round(reliability),
    };
  });
}
