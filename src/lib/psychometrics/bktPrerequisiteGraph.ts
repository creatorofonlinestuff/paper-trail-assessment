/**
 * Coupled BKT prerequisite graph (Schema v17).
 *
 * Each curriculum topic is a Bayesian Knowledge Tracing node. A response updates
 * the answered node, then a noisy-AND belief message can only lower its
 * prerequisite ancestors: mastering a child is never evidence that a foundation
 * is strong, but missing a child is evidence that a foundation may be weak.
 * The DAG is cycle-guarded so hostile or hand-edited data cannot loop.
 */

export interface PrerequisiteTopicNode {
  topicId: string;
  title: string;
  prerequisiteTopicIds: readonly string[];
  mastery: number;
  slip?: number;
  guess?: number;
  learnRate?: number;
}

export interface PrerequisiteGraph {
  order: string[];
  parents: Map<string, string[]>;
  children: Map<string, string[]>;
  cycles: string[][];
  missingPrerequisiteIds: string[];
}

export interface CoupledMasteryPosterior {
  topicId: string;
  title: string;
  priorMastery: number;
  posteriorMastery: number;
  evidenceFrom: string | null;
}

export interface RootCauseFinding {
  topicId: string;
  title: string;
  mastery: number;
  path: string[];
}

const clamp01 = (value: number) => Math.min(0.999, Math.max(0.001, Number.isFinite(value) ? value : 0.5));

export function buildPrerequisiteGraph(nodes: readonly PrerequisiteTopicNode[]): PrerequisiteGraph {
  const byId = new Map<string, PrerequisiteTopicNode>();
  for (const node of nodes) {
    const id = String(node.topicId ?? '').trim();
    if (id && !byId.has(id)) byId.set(id, node);
  }

  const parents = new Map<string, string[]>();
  const children = new Map<string, string[]>();
  const missing = new Set<string>();
  for (const id of byId.keys()) {
    parents.set(id, []);
    children.set(id, []);
  }
  for (const [id, node] of byId) {
    for (const raw of node.prerequisiteTopicIds ?? []) {
      const prerequisite = String(raw ?? '').trim();
      if (!prerequisite) continue;
      if (!byId.has(prerequisite)) {
        missing.add(prerequisite);
        continue;
      }
      if (prerequisite === id || parents.get(id)!.includes(prerequisite)) continue;
      parents.get(id)!.push(prerequisite);
      children.get(prerequisite)!.push(id);
    }
  }

  const cycles: string[][] = [];
  const color = new Map<string, 0 | 1 | 2>();
  const stack: string[] = [];
  const visit = (id: string) => {
    color.set(id, 1);
    stack.push(id);
    for (const parent of parents.get(id) ?? []) {
      const state = color.get(parent) ?? 0;
      if (state === 0) visit(parent);
      else if (state === 1) {
        const start = stack.indexOf(parent);
        if (start >= 0 && cycles.length < 25) cycles.push([...stack.slice(start), parent]);
      }
    }
    stack.pop();
    color.set(id, 2);
  };
  for (const id of [...byId.keys()].sort()) if ((color.get(id) ?? 0) === 0) visit(id);

  const indegree = new Map<string, number>();
  for (const id of byId.keys()) indegree.set(id, parents.get(id)!.length);
  const queue = [...byId.keys()].filter((id) => indegree.get(id) === 0).sort();
  const order: string[] = [];
  while (queue.length > 0) {
    const id = queue.shift()!;
    order.push(id);
    for (const child of [...(children.get(id) ?? [])].sort()) {
      indegree.set(child, indegree.get(child)! - 1);
      if (indegree.get(child) === 0) queue.push(child);
    }
  }
  for (const id of [...byId.keys()].sort()) if (!order.includes(id)) order.push(id);

  return { order, parents, children, cycles, missingPrerequisiteIds: [...missing].sort() };
}

/** One standard BKT evidence update followed by the learning transition. */
export function updateBktMastery(
  mastery: number,
  correct: boolean,
  options: { slip?: number; guess?: number; learnRate?: number } = {},
): number {
  const prior = clamp01(mastery);
  const slip = Math.min(0.45, Math.max(0.001, options.slip ?? 0.1));
  const guess = Math.min(0.45, Math.max(0.001, options.guess ?? 0.2));
  const learnRate = Math.min(0.95, Math.max(0, options.learnRate ?? 0.15));
  const numerator = correct ? prior * (1 - slip) : prior * slip;
  const denominator = correct
    ? prior * (1 - slip) + (1 - prior) * guess
    : prior * slip + (1 - prior) * (1 - guess);
  const posterior = denominator > 1e-9 ? numerator / denominator : prior;
  return clamp01(posterior + (1 - posterior) * learnRate);
}

/** Updates one node, then propagates downward-only belief to its ancestors. */
export function observeCoupledResponse(input: {
  nodes: readonly PrerequisiteTopicNode[];
  topicId: string;
  correct: boolean;
  coupling?: number;
}): CoupledMasteryPosterior[] {
  const graph = buildPrerequisiteGraph(input.nodes);
  const byId = new Map(input.nodes.map((node) => [node.topicId, node]));
  const answered = byId.get(input.topicId);
  if (!answered) return [];

  const coupling = Math.min(0.95, Math.max(0.05, input.coupling ?? 0.6));
  const priors = new Map<string, number>();
  for (const node of input.nodes) priors.set(node.topicId, clamp01(node.mastery));
  const posteriors = new Map(priors);
  const evidence = new Map<string, string | null>();

  const updated = updateBktMastery(answered.mastery, input.correct, answered);
  posteriors.set(input.topicId, updated);
  evidence.set(input.topicId, null);
  const changed = new Set<string>([input.topicId]);

  const reversed = [...graph.order].reverse();
  for (const id of reversed) {
    if (!changed.has(id)) continue;
    const current = posteriors.get(id)!;
    for (const parent of graph.parents.get(id) ?? []) {
      const parentPrior = posteriors.get(parent)!;
      if (current >= parentPrior) continue;
      const blended = (1 - coupling) * parentPrior + coupling * current;
      if (blended < parentPrior) {
        posteriors.set(parent, clamp01(blended));
        evidence.set(parent, id);
        changed.add(parent);
      }
    }
  }

  return [...graph.order]
    .filter((id) => priors.get(id) !== undefined)
    .map((id) => ({
      topicId: id,
      title: String(byId.get(id)?.title ?? ''),
      priorMastery: Math.round(priors.get(id)! * 1000) / 1000,
      posteriorMastery: Math.round(posteriors.get(id)! * 1000) / 1000,
      evidenceFrom: evidence.get(id) ?? null,
    }));
}

function ancestorsOf(graph: PrerequisiteGraph, topicId: string): Map<string, number> {
  const depths = new Map<string, number>();
  const queue: Array<{ id: string; depth: number }> = [{ id: topicId, depth: 0 }];
  while (queue.length > 0) {
    const current = queue.shift()!;
    for (const parent of graph.parents.get(current.id) ?? []) {
      if (depths.has(parent) || parent === topicId) continue;
      const nextDepth = current.depth + 1;
      depths.set(parent, nextDepth);
      queue.push({ id: parent, depth: nextDepth });
    }
  }
  return depths;
}

function pathBetween(graph: PrerequisiteGraph, from: string, to: string): string[] {
  const queue: string[][] = [[from]];
  const seen = new Set<string>([from]);
  while (queue.length > 0) {
    const path = queue.shift()!;
    const last = path[path.length - 1];
    if (last === to) return path;
    for (const child of [...(graph.children.get(last) ?? [])].sort()) {
      if (seen.has(child)) continue;
      seen.add(child);
      queue.push([...path, child]);
    }
  }
  return [from];
}

/** Lowest-mastery prerequisite ancestor under the threshold, deepest on ties. */
export function findRootCause(input: {
  nodes: readonly PrerequisiteTopicNode[];
  topicId: string;
  threshold?: number;
}): RootCauseFinding | null {
  const graph = buildPrerequisiteGraph(input.nodes);
  const byId = new Map(input.nodes.map((node) => [node.topicId, node]));
  if (!byId.has(input.topicId)) return null;
  const threshold = Math.min(1, Math.max(0, input.threshold ?? 0.65));
  const ancestors = ancestorsOf(graph, input.topicId);

  const candidates = [...ancestors.entries()]
    .filter(([id]) => clamp01(byId.get(id)?.mastery ?? 0.5) < threshold)
    .sort((a, b) => {
      const masteryA = byId.get(a[0])!.mastery;
      const masteryB = byId.get(b[0])!.mastery;
      if (masteryA !== masteryB) return masteryA - masteryB;
      if (a[1] !== b[1]) return b[1] - a[1];
      return a[0].localeCompare(b[0]);
    });
  if (candidates.length === 0) return null;
  const [topicId, depth] = candidates[0];
  return {
    topicId,
    title: String(byId.get(topicId)?.title ?? ''),
    mastery: Math.round(clamp01(byId.get(topicId)!.mastery) * 1000) / 1000,
    path: pathBetween(graph, topicId, input.topicId),
  };
}
