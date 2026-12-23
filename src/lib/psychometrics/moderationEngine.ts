/**
 * Hierarchical marker moderation.
 *
 * A grading matrix is a sparse bipartite graph between scripts and raters.
 * This module:
 *
 * 1. splits that graph into connected components (Tarjan-equivalent BFS), so
 *    each island of markers is identified separately;
 * 2. fits an empirical-Bayes rater model per component
 *        z_ir = mu_i + beta_r (mu_i - muBar) + delta_r + e_ir,
 *    with delta_r an additive severity offset and beta_r a multiplicative
 *    scale stretch, both shrunk toward (0, 1) by a ridge prior whose strength
 *    is the rater's own error variance over its sample size;
 * 3. projects de-biased latent scores by precision-weighted GLS and rounds them
 *    to half marks with minimum total distortion;
 * 4. triages scripts whose marker spread is too wide for a single mark.
 *
 * Identifiability is enforced inside every component: severities sum to zero
 * and scales multiply to one. The output is deterministic and the summaries are
 * written in plain teacher language.
 */

import { krippendorffAlpha, type AgreementLevel } from './raterAgreement.ts';
import { fromHundredths, toHundredths } from '../grading/exactMarks.ts';

export interface ModerationRating {
  scriptId: string;
  raterId: string;
  score: number;
  maxMarks: number;
}

export interface ModerationOptions {
  /** Fraction of the item's marks that triggers third-marker arbitration. */
  arbitrationSpread?: number;
  /** Overall agreement below this also triggers arbitration. */
  alphaThreshold?: number;
  maxIterations?: number;
  tolerance?: number;
  severityPriorSd?: number;
  scalePriorSd?: number;
  roundingStep?: number;
}

export interface ModerationComponent {
  id: string;
  scriptIds: string[];
  raterIds: string[];
  ratings: number;
}

export interface RaterParameter {
  raterId: string;
  componentId: string;
  /** Positive means harsher than the group (the model's additive sign is flipped for display). */
  severity: number;
  /** Multiplicative spread. Above 1 spreads marks wider, below 1 compresses toward the middle. */
  scale: number;
  variance: number;
  ratings: number;
  /** Severity translated into marks on this component's average item. */
  markBias: number;
  /** True when the empirical Bayes prior pulled the estimate noticeably. */
  shrunk: boolean;
}

export interface ScriptModeration {
  scriptId: string;
  componentId: string;
  maxMarks: number;
  rawMarks: Array<{ raterId: string; marks: number }>;
  continuousMark: number;
  roundedMark: number;
  rangeMarks: number;
  rangeRatio: number;
  residualZ: Array<{ raterId: string; residual: number }>;
  needsArbitration: boolean;
  reasons: string[];
}

export interface ModerationReport {
  ok: boolean;
  components: ModerationComponent[];
  disconnected: boolean;
  raterParameters: RaterParameter[];
  scripts: ScriptModeration[];
  arbitrationQueue: string[];
  alpha: number;
  alphaMetric: AgreementLevel;
  alphaDefined: boolean;
  totalRawMarks: number;
  totalModeratedMarks: number;
  totalRoundedMarks: number;
  roundingDelta: number;
  iterations: number;
  converged: boolean;
  warnings: string[];
  summary: string;
  insights: string[];
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

function mean(values: number[]): number {
  return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0;
}

function variance(values: number[]): number {
  if (values.length < 2) return 0;
  const centre = mean(values);
  return values.reduce((sum, value) => sum + (value - centre) ** 2, 0) / (values.length - 1);
}

function geometricMean(values: number[]): number {
  if (!values.length) return 1;
  const logSum = values.reduce((sum, value) => sum + Math.log(Math.max(1e-9, value)), 0);
  return Math.exp(logSum / values.length);
}

/** Cleans ratings: finite numbers, positive maxima, one row per script/rater pair. */
export function normalizeRatings(ratings: ModerationRating[]): ModerationRating[] {
  const seen = new Set<string>();
  const result: ModerationRating[] = [];
  for (const entry of ratings ?? []) {
    if (!entry || !entry.scriptId || !entry.raterId) continue;
    const maxMarks = Number(entry.maxMarks);
    const score = Number(entry.score);
    if (!Number.isFinite(maxMarks) || maxMarks <= 0 || !Number.isFinite(score)) continue;
    const key = `${entry.scriptId}\u0000${entry.raterId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push({
      scriptId: String(entry.scriptId),
      raterId: String(entry.raterId),
      score: clamp(score, 0, maxMarks),
      maxMarks,
    });
  }
  return result.sort((left, right) =>
    left.scriptId.localeCompare(right.scriptId) || left.raterId.localeCompare(right.raterId));
}

export interface RatingGraph {
  components: ModerationComponent[];
  scriptComponent: Map<string, string>;
  raterComponent: Map<string, string>;
}

/**
 * Connected components of the script-rater graph. A component is an island of
 * markers who have at least one script in common, directly or transitively.
 */
export function connectedRatingComponents(ratings: ModerationRating[]): RatingGraph {
  const adjacency = new Map<string, Set<string>>();
  const link = (left: string, right: string) => {
    if (!adjacency.has(left)) adjacency.set(left, new Set());
    if (!adjacency.has(right)) adjacency.set(right, new Set());
    adjacency.get(left)!.add(right);
    adjacency.get(right)!.add(left);
  };
  for (const entry of ratings) link(`s:${entry.scriptId}`, `r:${entry.raterId}`);

  const scriptComponent = new Map<string, string>();
  const raterComponent = new Map<string, string>();
  const components: ModerationComponent[] = [];
  const visited = new Set<string>();
  const nodes = [...adjacency.keys()].sort();
  for (const start of nodes) {
    if (visited.has(start)) continue;
    const id = `island-${components.length + 1}`;
    const queue = [start];
    visited.add(start);
    const scriptIds: string[] = [];
    const raterIds: string[] = [];
    let count = 0;
    while (queue.length) {
      const node = queue.shift()!;
      if (node.startsWith('s:')) scriptIds.push(node.slice(2));
      else raterIds.push(node.slice(2));
      for (const neighbour of [...(adjacency.get(node) ?? [])].sort()) {
        if (visited.has(neighbour)) continue;
        visited.add(neighbour);
        queue.push(neighbour);
      }
    }
    for (const scriptId of scriptIds) scriptComponent.set(scriptId, id);
    for (const raterId of raterIds) raterComponent.set(raterId, id);
    count = ratings.filter((entry) => scriptComponent.get(entry.scriptId) === id).length;
    components.push({ id, scriptIds: scriptIds.sort(), raterIds: raterIds.sort(), ratings: count });
  }
  return { components, scriptComponent, raterComponent };
}

interface ComponentFit {
  componentId: string;
  parameters: RaterParameter[];
  mu: Map<string, number>;
  alpha: number;
  iterations: number;
  converged: boolean;
}

interface ComponentInternals {
  /** Additive offset in the equation, positive = lenient. */
  severityModel: number;
  scale: number;
  variance: number;
  ratings: number;
}

/**
 * Fits one connected island.
 *
 * The working model is
 *     z_ir = alpha + mu_i (1 + beta_r) + delta_r + error,
 * with mu centered (sum mu_i = 0), severities zero-sum and scales
 * unit-product. alpha carries the overall level, which removes the
 * shift/scale ambiguity between the script abilities and the rater terms.
 */
function fitComponent(
  component: ModerationComponent,
  ratings: ModerationRating[],
  options: Required<Pick<ModerationOptions, 'maxIterations' | 'tolerance' | 'severityPriorSd' | 'scalePriorSd'>>,
): ComponentFit {
  const rows = ratings.filter((entry) => component.scriptIds.includes(entry.scriptId));
  const scriptIds = component.scriptIds;
  const raterIds = component.raterIds;
  const scriptIndex = new Map(scriptIds.map((id, index) => [id, index]));
  const raterIndex = new Map(raterIds.map((id, index) => [id, index]));

  const observations = rows.map((entry) => ({
    script: scriptIndex.get(entry.scriptId)!,
    rater: raterIndex.get(entry.raterId)!,
    z: clamp(entry.score / entry.maxMarks, 0, 1),
    maxMarks: entry.maxMarks,
  }));

  const byRater: number[][] = raterIds.map(() => []);
  for (const entry of observations) byRater[entry.rater].push(entry.z);

  let alpha = mean(observations.map((entry) => entry.z));
  const mu = scriptIds.map((_id, index) => {
    const values = observations.filter((entry) => entry.script === index).map((entry) => entry.z);
    return mean(values) - alpha;
  });
  const centreMu = () => {
    const offset = mean(mu);
    for (let index = 0; index < mu.length; index += 1) mu[index] -= offset;
    alpha += offset;
  };
  centreMu();

  const internals: ComponentInternals[] = raterIds.map((_id, index) => ({
    severityModel: 0,
    scale: 1,
    variance: Math.max(1e-4, variance(byRater[index]) || variance(observations.map((entry) => entry.z)) || 0.04),
    ratings: byRater[index].length,
  }));

  // Moment priors for the ridge: how much real spread exists between raters.
  const rawOffsets = raterIds.map((_id, index) => {
    const entries = observations.filter((entry) => entry.rater === index);
    return mean(entries.map((entry) => entry.z - alpha - mu[entry.script]));
  });
  const tauDelta = Math.max(1e-4, (options.severityPriorSd ** 2 + variance(rawOffsets)) / 2);
  const tauBeta = Math.max(1e-4, options.scalePriorSd ** 2);

  let iterations = 0;
  let maxChange = Number.POSITIVE_INFINITY;
  for (; iterations < options.maxIterations; iterations += 1) {
    const previous = internals.map((entry) => ({ ...entry }));

    // Script abilities: weighted least squares given the current rater fit.
    for (let script = 0; script < scriptIds.length; script += 1) {
      let numerator = 0;
      let denominator = 0;
      for (const entry of observations) {
        if (entry.script !== script) continue;
        const fit = internals[entry.rater];
        const slope = 1 + fit.scale;
        const weight = 1 / Math.max(1e-6, fit.variance);
        numerator += weight * slope * (entry.z - alpha - fit.severityModel);
        denominator += weight * slope * slope;
      }
      mu[script] = denominator > 0 ? numerator / denominator : 0;
    }
    centreMu();

    // Rater offsets and scales: two-parameter weighted ridge regression.
    for (let rater = 0; rater < raterIds.length; rater += 1) {
      const fit = internals[rater];
      const entries = observations.filter((entry) => entry.rater === rater);
      if (!entries.length) continue;
      let n = 0;
      let sx = 0;
      let sxx = 0;
      let sy = 0;
      let sxy = 0;
      for (const entry of entries) {
        const x = mu[entry.script];
        const y = entry.z - alpha - mu[entry.script];
        n += 1;
        sx += x;
        sxx += x * x;
        sy += y;
        sxy += x * y;
      }
      const varianceR = Math.max(1e-6, fit.variance);
      const a11 = n + varianceR / tauDelta;
      const a12 = sx;
      const a22 = sxx + varianceR / tauBeta;
      const det = a11 * a22 - a12 * a12;
      const delta = det !== 0 ? (sy * a22 - sxy * a12) / det : 0;
      const betaPrime = det !== 0 ? (a11 * sxy - a12 * sy) / det : 0;
      fit.severityModel = delta;
      fit.scale = clamp(1 + betaPrime, 0.25, 4);

      let residualSum = 0;
      for (const entry of entries) {
        const predicted = delta + betaPrime * mu[entry.script];
        residualSum += (entry.z - alpha - mu[entry.script] - predicted) ** 2;
      }
      fit.variance = Math.max(1e-4, residualSum / Math.max(1, n - 2));
    }

    // Identifiability inside this island: severities sum to zero, scales multiply to one.
    const severityMean = mean(internals.map((entry) => entry.severityModel));
    const scaleGeo = geometricMean(internals.map((entry) => entry.scale));
    for (const entry of internals) {
      entry.severityModel -= severityMean;
      entry.scale /= scaleGeo;
    }
    alpha += severityMean;

    maxChange = Math.max(
      ...internals.map((entry, index) =>
        Math.max(Math.abs(entry.severityModel - previous[index].severityModel), Math.abs(entry.scale - previous[index].scale))),
      0,
    );
    if (maxChange < options.tolerance) {
      iterations += 1;
      break;
    }
  }

  const averageMax = mean(rows.map((entry) => entry.maxMarks)) || 1;
  const parameters: RaterParameter[] = raterIds.map((raterId, index) => {
    const fit = internals[index];
    const severity = -fit.severityModel;
    const rawSeverity = -mean(
      observations.filter((entry) => entry.rater === index).map((entry) => entry.z - alpha - mu[entry.script]),
    );
    return {
      raterId,
      componentId: component.id,
      severity,
      scale: fit.scale,
      variance: fit.variance,
      ratings: fit.ratings,
      markBias: severity * averageMax,
      shrunk: Math.abs(severity) + 1e-9 < Math.abs(rawSeverity),
    };
  });

  return {
    componentId: component.id,
    parameters,
    mu: new Map(scriptIds.map((id, index) => [id, mu[index]])),
    alpha,
    iterations,
    converged: maxChange < options.tolerance,
  };
}

export interface RaterFitResult {
  graph: RatingGraph;
  parameters: RaterParameter[];
  mu: Map<string, number>;
  alphaByComponent: Map<string, number>;
  iterations: number;
  converged: boolean;
}

export function fitRaterParameters(ratings: ModerationRating[], options: ModerationOptions = {}): RaterFitResult {
  const clean = normalizeRatings(ratings);
  const graph = connectedRatingComponents(clean);
  const settings = {
    maxIterations: Math.max(5, Math.floor(Number(options.maxIterations) || 60)),
    tolerance: Number(options.tolerance) || 1e-9,
    severityPriorSd: Number(options.severityPriorSd) || 0.5,
    scalePriorSd: Number(options.scalePriorSd) || 0.35,
  };
  const parameters: RaterParameter[] = [];
  const mu = new Map<string, number>();
  const alphaByComponent = new Map<string, number>();
  let iterations = 0;
  let converged = true;
  for (const component of graph.components) {
    const fit = fitComponent(component, clean, settings);
    parameters.push(...fit.parameters);
    for (const [key, value] of fit.mu) mu.set(key, value);
    alphaByComponent.set(component.id, fit.alpha);
    iterations = Math.max(iterations, fit.iterations);
    converged = converged && fit.converged;
  }
  parameters.sort((left, right) => left.componentId.localeCompare(right.componentId) || left.raterId.localeCompare(right.raterId));
  return { graph, parameters, mu, alphaByComponent, iterations, converged };
}

/**
 * Minimum-distortion rounding onto a fixed mark step while keeping the paper
 * total within half a step of the continuous total.
 */
export function roundMarksPreservingTotal(
  entries: Array<{ scriptId: string; marks: number; maxMarks: number }>,
  step = 0.5,
): Array<{ scriptId: string; mark: number; distortion: number }> {
  const safeStep = step > 0 ? step : 0.5;
  const exact = entries.map((entry) => clamp(entry.marks / safeStep, 0, entry.maxMarks / safeStep));
  const target = Math.round(exact.reduce((sum, value) => sum + value, 0));
  const rounded = exact.map((value) => Math.round(value));
  let difference = target - rounded.reduce((sum, value) => sum + value, 0);

  const order = entries.map((_entry, index) => index).sort((left, right) => {
    const distortionUp = Math.abs(rounded[left] + 1 - exact[left]) ** 2 - Math.abs(rounded[left] - exact[left]) ** 2;
    const distortionUpRight = Math.abs(rounded[right] + 1 - exact[right]) ** 2 - Math.abs(rounded[right] - exact[right]) ** 2;
    return distortionUp - distortionUpRight || entries[left].scriptId.localeCompare(entries[right].scriptId);
  });
  if (difference > 0) {
    for (const index of order) {
      if (difference <= 0) break;
      if (rounded[index] + 1 > entries[index].maxMarks / safeStep) continue;
      rounded[index] += 1;
      difference -= 1;
    }
  } else if (difference < 0) {
    for (const index of order) {
      if (difference >= 0) break;
      if (rounded[index] - 1 < 0) continue;
      rounded[index] -= 1;
      difference += 1;
    }
  }

  return entries.map((entry, index) => {
    const mark = clamp(fromHundredths(toHundredths(rounded[index] * safeStep)), 0, entry.maxMarks);
    return { scriptId: entry.scriptId, mark, distortion: Math.abs(mark - entry.marks) };
  });
}

function plainSeverity(parameter: RaterParameter): string {
  const amount = Math.abs(parameter.markBias).toFixed(1);
  if (parameter.markBias >= 0.1) return `${parameter.raterId} scores about ${amount} mark${amount === '1.0' ? '' : 's'} stricter on average.`;
  if (parameter.markBias <= -0.1) return `${parameter.raterId} scores about ${amount} mark${amount === '1.0' ? '' : 's'} more generously on average.`;
  return `${parameter.raterId} scores in line with the group.`;
}

function plainScale(parameter: RaterParameter): string {
  if (parameter.scale >= 1.08) return `${parameter.raterId} spreads marks wider than peers, using the top and bottom of the scale more often.`;
  if (parameter.scale <= 0.92) return `${parameter.raterId} pulls marks toward the middle more than peers.`;
  return '';
}

/**
 * Full moderation report: fit, de-biased marks, half-mark projection,
 * agreement and the arbitration queue.
 */
export function moderateScores(ratings: ModerationRating[], options: ModerationOptions = {}): ModerationReport {
  const clean = normalizeRatings(ratings);
  const fit = fitRaterParameters(clean, options);
  const parameterByRater = new Map(fit.parameters.map((entry) => [entry.raterId, entry]));
  const raterComponent = fit.graph.raterComponent;
  const parameterFor = (raterId: string) => parameterByRater.get(raterId);

  const scriptIds = [...new Set(clean.map((entry) => entry.scriptId))].sort();
  const scripts: ScriptModeration[] = scriptIds.map((scriptId) => {
    const rows = clean.filter((entry) => entry.scriptId === scriptId);
    const maxMarks = Math.max(...rows.map((entry) => entry.maxMarks));
    let numerator = 0;
    let denominator = 0;
    const residualZ: ScriptModeration['residualZ'] = [];
    for (const entry of rows) {
      const parameter = parameterFor(entry.raterId);
      if (!parameter) continue;
      const alpha = fit.alphaByComponent.get(parameter.componentId) ?? 0;
      const z = clamp(entry.score / entry.maxMarks, 0, 1);
      const slope = 1 + parameter.scale;
      const corrected = (z - alpha + parameter.severity) / slope;
      const weight = (slope * slope) / Math.max(1e-6, parameter.variance);
      numerator += weight * corrected;
      denominator += weight;
      const mu = fit.mu.get(scriptId) ?? z;
      const predicted = alpha + mu * slope - parameter.severity;
      residualZ.push({ raterId: entry.raterId, residual: (z - predicted) / Math.sqrt(Math.max(1e-6, parameter.variance)) });
    }
    const latent = denominator > 0
      ? (fit.alphaByComponent.get(rows.length ? raterComponent.get(rows[0].raterId) ?? 'island-1' : 'island-1') ?? 0) +
        numerator / denominator
      : mean(rows.map((entry) => entry.score / entry.maxMarks));
    const continuousMark = clamp(latent * maxMarks, 0, maxMarks);
    const marks = rows.map((entry) => entry.score);
    const rangeMarks = marks.length > 1 ? Math.max(...marks) - Math.min(...marks) : 0;
    return {
      scriptId,
      componentId: raterComponent.get(rows[0].raterId) ?? 'island-1',
      maxMarks,
      rawMarks: rows.map((entry) => ({ raterId: entry.raterId, marks: entry.score })),
      continuousMark,
      roundedMark: continuousMark,
      rangeMarks,
      rangeRatio: maxMarks > 0 ? rangeMarks / maxMarks : 0,
      residualZ,
      needsArbitration: false,
      reasons: [],
    };
  });

  const rounded = roundMarksPreservingTotal(
    scripts.map((entry) => ({ scriptId: entry.scriptId, marks: entry.continuousMark, maxMarks: entry.maxMarks })),
    options.roundingStep ?? 0.5,
  );
  const roundedByScript = new Map(rounded.map((entry) => [entry.scriptId, entry.mark]));
  for (const script of scripts) script.roundedMark = roundedByScript.get(script.scriptId) ?? script.continuousMark;

  // Agreement across all scripts with at least two markers.
  const units = scriptIds.map((scriptId) => {
    const rows = clean.filter((entry) => entry.scriptId === scriptId);
    const maxMarks = Math.max(...rows.map((entry) => entry.maxMarks));
    return {
      unitId: scriptId,
      ratings: Object.fromEntries(rows.map((entry) => [entry.raterId, Math.round((entry.score / maxMarks) * 100)])),
    };
  });
  const agreement = krippendorffAlpha(units, 'ordinal');

  const spreadThreshold = Number.isFinite(Number(options.arbitrationSpread)) ? Number(options.arbitrationSpread) : 0.2;
  const alphaThreshold = Number.isFinite(Number(options.alphaThreshold)) ? Number(options.alphaThreshold) : 0.67;
  const lowAgreement = agreement.defined && alphaThreshold > 0 && agreement.alpha < alphaThreshold;
  for (const script of scripts) {
    if (script.rangeRatio > spreadThreshold) script.reasons.push(`Markers differ by ${Math.round(script.rangeRatio * 100)}% of the marks.`);
    if (lowAgreement) script.reasons.push('Overall marker agreement is low, so a third look is worthwhile.');
    const enoughEvidence = script.rawMarks.length >= 3 && fit.graph.components.length >= 1;
    const extreme = enoughEvidence ? script.residualZ.find((entry) => Math.abs(entry.residual) >= 2.5) : undefined;
    if (extreme) script.reasons.push(`${extreme.raterId} is far from the expected mark on this script.`);
    script.needsArbitration = script.reasons.length > 0 && script.rawMarks.length > 1;
  }

  const arbitrationQueue = scripts.filter((entry) => entry.needsArbitration).map((entry) => entry.scriptId);
  const totalRawMarks = fromHundredths(scripts.reduce((sum, entry) => sum + toHundredths(entry.rawMarks.length ? mean(entry.rawMarks.map((row) => row.marks)) : 0), 0));
  const totalModeratedMarks = fromHundredths(scripts.reduce((sum, entry) => sum + toHundredths(entry.continuousMark), 0));
  const totalRoundedMarks = fromHundredths(scripts.reduce((sum, entry) => sum + toHundredths(entry.roundedMark), 0));
  const disconnected = fit.graph.components.length > 1;

  const warnings: string[] = [];
  if (disconnected) warnings.push('Some markers never shared a script, so each group is compared only within itself.');
  if (!agreement.defined) warnings.push('Add a second marker to at least one script before reading agreement.');
  if (fit.parameters.some((entry) => entry.ratings < 3)) warnings.push('A marker has fewer than three scripts; their offset is shrunk toward the group on purpose.');

  const insights: string[] = [];
  if (agreement.defined) {
    insights.push(
      agreement.alpha >= 0.8
        ? 'Markers agree closely across all criteria.'
        : agreement.alpha >= alphaThreshold
          ? 'Markers mostly agree, with a few scripts worth a second look.'
          : 'Markers disagree enough that moderation is worth it before releasing marks.',
    );
  }
  for (const parameter of fit.parameters) {
    insights.push(plainSeverity(parameter));
    const scaleLine = plainScale(parameter);
    if (scaleLine) insights.push(scaleLine);
  }
  if (arbitrationQueue.length) insights.push(`${arbitrationQueue.length} script${arbitrationQueue.length === 1 ? '' : 's'} exceed the spread threshold and are queued for a third marker.`);

  return {
    ok: scripts.length > 0,
    components: fit.graph.components,
    disconnected,
    raterParameters: fit.parameters,
    scripts,
    arbitrationQueue,
    alpha: agreement.alpha,
    alphaMetric: agreement.level,
    alphaDefined: agreement.defined,
    totalRawMarks,
    totalModeratedMarks,
    totalRoundedMarks,
    roundingDelta: fromHundredths(toHundredths(totalRoundedMarks) - toHundredths(totalModeratedMarks)),
    iterations: fit.iterations,
    converged: fit.converged,
    warnings,
    summary: insights.slice(0, 3).join(' ') || 'Add two markers on the same script to see agreement.',
    insights,
  };
}
