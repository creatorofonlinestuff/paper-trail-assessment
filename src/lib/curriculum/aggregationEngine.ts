import type {
  AggregationRules,
  CompetencyNodeDefinition,
  FrameworkVersionDefinition,
  ScaleBand,
  TelemetryPoint,
} from './types.ts';
import { mapScoreToBand } from './frameworkDefinition.ts';

export interface ProficiencyResult {
  /** 0-1, or null for narrative-only frameworks / no evidence. */
  proficiency: number | null;
  passedHurdle: boolean;
  band: ScaleBand | null;
  diagnostic: string;
  evidenceCount: number;
  nodeScores: Record<string, number>;
}

interface CleanPoint {
  nodeId: string;
  score: number;
  timestampMs: number;
  weight: number;
}

function cleanPoints(events: TelemetryPoint[]): CleanPoint[] {
  return (Array.isArray(events) ? events : [])
    .filter((event) => event && !event.voided && Number.isFinite(Number(event.normalizedScore)))
    .map((event) => ({
      nodeId: String(event.nodeId || 'unmapped'),
      score: Math.max(0, Math.min(1, Number(event.normalizedScore))),
      timestampMs: Number.isFinite(Number(event.timestampMs)) ? Number(event.timestampMs) : 0,
      weight: Math.max(0.0001, Number(event.weight) > 0 ? Number(event.weight) : 1),
    }))
    .sort((a, b) => a.timestampMs - b.timestampMs);
}

function weightedMean(points: CleanPoint[]): number {
  const total = points.reduce((sum, point) => sum + point.weight, 0);
  if (total <= 0) return 0;
  return points.reduce((sum, point) => sum + point.score * point.weight, 0) / total;
}

function mean(values: number[]): number {
  if (!values.length) return 0;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function median(values: number[]): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function groupByNode(points: CleanPoint[]): Record<string, number> {
  const groups: Record<string, CleanPoint[]> = {};
  for (const point of points) {
    (groups[point.nodeId] ||= []).push(point);
  }
  return Object.fromEntries(Object.entries(groups).map(([nodeId, group]) => [nodeId, weightedMean(group)]));
}

/**
 * Deterministic aggregation of one student's evidence.
 *
 * Unlike a naive implementation, conjunctive hurdles are evaluated per
 * competency node (a second weak question on the same node cannot hide a
 * different node), and best-fit uses the rubric band that most recent evidence
 * consistently supports rather than a plain average.
 */
export function aggregateProficiency(
  events: TelemetryPoint[],
  rules: AggregationRules,
  scale?: FrameworkVersionDefinition['scaleConfig'],
): ProficiencyResult {
  const points = cleanPoints(events);
  const empty: ProficiencyResult = {
    proficiency: null,
    passedHurdle: false,
    band: null,
    diagnostic: 'No telemetry recorded',
    evidenceCount: 0,
    nodeScores: {},
  };
  if (!points.length) return empty;

  const method = rules?.method || 'weighted_mean';
  const nodeScores = groupByNode(points);

  if (method === 'narrative_only') {
    return {
      ...empty,
      evidenceCount: points.length,
      nodeScores,
      diagnostic: 'Narrative-only framework: qualitative descriptors only, no numeric proficiency is surfaced.',
    };
  }

  if (method === 'conjunctive_hurdle') {
    const threshold = Math.max(0.01, Math.min(1, Number(rules.minimumThresholdPerNode ?? 0.75)));
    const nodeIds = Object.keys(nodeScores);
    const failing = nodeIds.filter((nodeId) => nodeScores[nodeId] < threshold);
    const passed = failing.length === 0;
    const average = mean(nodeIds.map((nodeId) => nodeScores[nodeId]));
    const lowest = Math.min(...nodeIds.map((nodeId) => nodeScores[nodeId]));
    const proficiency = passed ? average : lowest;
    return {
      proficiency,
      passedHurdle: passed,
      band: scale ? mapScoreToBand(proficiency, scale) : null,
      diagnostic: passed
        ? `All ${nodeIds.length} competency hurdle${nodeIds.length === 1 ? '' : 's'} cleared (≥ ${Math.round(threshold * 100)}%).`
        : `Blocked by hurdle: ${failing.join(', ')} below ${Math.round(threshold * 100)}%.`,
      evidenceCount: points.length,
      nodeScores,
    };
  }

  if (method === 'decaying_avg') {
    const alpha = Math.max(0.05, Math.min(1, Number(rules.recencyBias ?? 0.65)));
    let weightedSum = 0;
    let totalWeight = 0;
    points.forEach((point, index) => {
      const recency = Math.pow(alpha, points.length - 1 - index);
      const weight = point.weight * recency;
      weightedSum += point.score * weight;
      totalWeight += weight;
    });
    const proficiency = totalWeight > 0 ? weightedSum / totalWeight : 0;
    return {
      proficiency,
      passedHurdle: true,
      band: scale ? mapScoreToBand(proficiency, scale) : null,
      diagnostic: `Decaying average across ${points.length} evidence point${points.length === 1 ? '' : 's'} (recency ${alpha}).`,
      evidenceCount: points.length,
      nodeScores,
    };
  }

  if (method === 'best_fit_mode') {
    const window = Math.max(1, Math.round(Number(rules.bestFitWindow) || 3));
    const recent = points.slice(-window);
    const minEvidence = Math.max(1, Math.round(Number(rules.minEvidence) || 1));
    const consistency = Math.max(0.01, Math.min(1, Number(rules.consistencyRatio ?? 0.6)));
    const scores = recent.map((point) => point.score);

    if (scale && recent.length >= minEvidence) {
      const bandByScore = scores.map((score) => mapScoreToBand(score, scale));
      const counts = new Map<string, { band: ScaleBand; count: number }>();
      bandByScore.forEach((band) => {
        if (!band) return;
        const entry = counts.get(band.id) || { band, count: 0 };
        entry.count += 1;
        counts.set(band.id, entry);
      });
      const ordered = [...counts.values()].sort((a, b) => b.band.minPct - a.band.minPct);
      const needed = Math.max(1, Math.ceil(recent.length * consistency));
      const supported = ordered.find((entry) => entry.count >= needed) || ordered[0];
      if (supported) {
        const midpoint = (supported.band.minPct + supported.band.maxPct) / 200;
        return {
          proficiency: midpoint,
          passedHurdle: true,
          band: supported.band,
          diagnostic: `Best-fit band "${supported.band.label}" supported by ${supported.count}/${recent.length} recent evidence points.`,
          evidenceCount: points.length,
          nodeScores,
        };
      }
    }

    const proficiency = median(scores);
    return {
      proficiency,
      passedHurdle: true,
      band: scale ? mapScoreToBand(proficiency, scale) : null,
      diagnostic:
        recent.length < minEvidence
          ? `Best-fit uses a median of ${recent.length} evidence point${recent.length === 1 ? '' : 's'} (insufficient evidence for a stable band).`
          : `Best-fit median across the most recent ${recent.length} evidence points.`,
      evidenceCount: points.length,
      nodeScores,
    };
  }

  const proficiency = weightedMean(points);
  return {
    proficiency,
    passedHurdle: true,
    band: scale ? mapScoreToBand(proficiency, scale) : null,
    diagnostic: `Weighted mean across ${points.length} evidence point${points.length === 1 ? '' : 's'}.`,
    evidenceCount: points.length,
    nodeScores,
  };
}

export interface FrameworkProjection {
  frameworkId: string;
  frameworkName: string;
  proficiency: number | null;
  band: ScaleBand | null;
  passedHurdle: boolean;
  missingNodes: string[];
  diagnostic: string;
}

/**
 * Applies a framework to a student's full evidence set, weighting competency
 * nodes by their configured multipliers. Used by the gradebook and the
 * "what-if" board simulator.
 */
export function projectFrameworkResult(
  events: TelemetryPoint[],
  definition: FrameworkVersionDefinition,
  nodes: CompetencyNodeDefinition[],
): FrameworkProjection {
  const aggregate = aggregateProficiency(events, definition.aggregationRules, definition.scaleConfig);
  const nodeWeights = new Map<string, number>();
  for (const node of nodes || []) {
    nodeWeights.set(String(node.code), Math.max(0.0001, Number(node.weightMultiplier ?? 1)));
  }
  const mappedNodes = Object.keys(aggregate.nodeScores);
  const missingNodes = [...nodeWeights.keys()].filter((code) => aggregate.nodeScores[code] == null);

  if (aggregate.proficiency == null) {
    return {
      frameworkId: String(definition.id || definition.name),
      frameworkName: definition.name,
      proficiency: null,
      band: null,
      passedHurdle: aggregate.passedHurdle,
      missingNodes,
      diagnostic: aggregate.diagnostic,
    };
  }

  if (definition.aggregationRules.method === 'conjunctive_hurdle') {
    return {
      frameworkId: String(definition.id || definition.name),
      frameworkName: definition.name,
      proficiency: aggregate.proficiency,
      band: aggregate.band,
      passedHurdle: aggregate.passedHurdle,
      missingNodes,
      diagnostic: aggregate.diagnostic,
    };
  }

  let weighted = 0;
  let totalWeight = 0;
  for (const nodeId of mappedNodes) {
    const weight = nodeWeights.get(nodeId) ?? 1;
    weighted += aggregate.nodeScores[nodeId] * weight;
    totalWeight += weight;
  }
  const proficiency = totalWeight > 0 ? weighted / totalWeight : aggregate.proficiency;
  const requireAll = Boolean(definition.aggregationRules.requireAllNodes);
  const complete = !requireAll || missingNodes.length === 0;
  return {
    frameworkId: String(definition.id || definition.name),
    frameworkName: definition.name,
    proficiency: complete ? proficiency : null,
    band: complete ? mapScoreToBand(proficiency, definition.scaleConfig) : null,
    passedHurdle: complete,
    missingNodes,
    diagnostic: complete
      ? aggregate.diagnostic
      : `Waiting on evidence for: ${missingNodes.join(', ')}.`,
  };
}

/** What-if simulator: compares one evidence set across several boards. */
export function simulateFrameworkComparison(
  events: TelemetryPoint[],
  boards: Array<{ definition: FrameworkVersionDefinition; nodes: CompetencyNodeDefinition[] }>,
): FrameworkProjection[] {
  return boards.map((board) => projectFrameworkResult(events, board.definition, board.nodes));
}
