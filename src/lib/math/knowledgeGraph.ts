/**
 * Curriculum prerequisite DAG, Bayesian Knowledge Tracing and Shapley-based
 * remediation prescription.
 *
 * The graph is a DAG of concepts with directed prerequisite edges. Tarjan's
 * SCC algorithm is the cycle guard: any component larger than one (or a
 * self-loop) is reported and `assertAcyclic` refuses to plan on it.
 *
 * Mastery per concept is a BKT belief:
 *   correct: P(L|+) = P(L)(1-s) / [P(L)(1-s) + (1-P(L))g]
 *   wrong:   P(L|-) = P(L)s     / [P(L)s     + (1-P(L))(1-g)]
 *   then:    P(L') = P(L|·) + (1 - P(L|·))·pLearn
 *
 * Shapley values fairly split the target-readiness outcome across the topics
 * in the target's prerequisite closure (exact subset enumeration up to a cap,
 * deterministic PCG64 permutations above it). A topic with a large deficit and
 * a large Shapley share is the bottleneck; its micro-quiz is generated from
 * the topic, its prerequisites and an optional teacher item bank.
 */

import { createPcg64 } from './pcg64.ts';

/* ------------------------------ prerequisite DAG ------------------------------ */

export interface KnowledgeNode {
  id: string;
  name: string;
  subject?: string;
  prerequisites?: string[];
  weight?: number;
}

export interface KnowledgeGraph {
  nodes: Map<string, KnowledgeNode>;
  /** Topological order (prerequisites first); deterministic. */
  order: string[];
  roots: string[];
}

export interface GraphBuildResult {
  graph: KnowledgeGraph;
  issues: string[];
  cycles: string[][];
}

/**
 * Iterative Tarjan SCC - no recursion, so a hostile 10k-node chain cannot
 * overflow the stack. Edge direction: node -> its prerequisites.
 */
export function tarjanScc(graph: Pick<KnowledgeGraph, 'nodes' | 'order'>): string[][] {
  const ids = graph.order.length ? graph.order : [...graph.nodes.keys()];
  const index = new Map<string, number>();
  const low = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const components: string[][] = [];
  let counter = 0;

  for (const start of ids) {
    if (index.has(start)) continue;
    const calls: Array<{ node: string; children: string[]; cursor: number }> = [];
    index.set(start, counter);
    low.set(start, counter);
    counter += 1;
    stack.push(start);
    onStack.add(start);
    calls.push({ node: start, children: [...(graph.nodes.get(start)?.prerequisites ?? [])], cursor: 0 });

    while (calls.length) {
      const frame = calls[calls.length - 1];
      if (frame.cursor < frame.children.length) {
        const child = frame.children[frame.cursor];
        frame.cursor += 1;
        if (!graph.nodes.has(child)) continue;
        if (!index.has(child)) {
          index.set(child, counter);
          low.set(child, counter);
          counter += 1;
          stack.push(child);
          onStack.add(child);
          calls.push({ node: child, children: [...(graph.nodes.get(child)?.prerequisites ?? [])], cursor: 0 });
        } else if (onStack.has(child)) {
          low.set(frame.node, Math.min(low.get(frame.node)!, index.get(child)!));
        }
      } else {
        calls.pop();
        if (calls.length) {
          const parent = calls[calls.length - 1];
          low.set(parent.node, Math.min(low.get(parent.node)!, low.get(frame.node)!));
        }
        if (low.get(frame.node) === index.get(frame.node)) {
          const component: string[] = [];
          while (stack.length) {
            const popped = stack.pop()!;
            onStack.delete(popped);
            component.push(popped);
            if (popped === frame.node) break;
          }
          components.push(component.sort());
        }
      }
    }
  }
  return components;
}

export function buildKnowledgeGraph(nodes: readonly KnowledgeNode[]): GraphBuildResult {
  const issues: string[] = [];
  const map = new Map<string, KnowledgeNode>();
  for (const raw of nodes || []) {
    const id = String(raw?.id || '').trim();
    if (!id) {
      issues.push('A knowledge node is missing its id.');
      continue;
    }
    if (map.has(id)) {
      issues.push(`Duplicate knowledge node ${id}; the first definition is kept.`);
      continue;
    }
    map.set(id, {
      id,
      name: String(raw.name || id),
      subject: raw.subject ? String(raw.subject) : undefined,
      weight: Math.max(0.0001, Number(raw.weight) || 1),
      prerequisites: [],
    });
  }
  for (const raw of nodes || []) {
    const id = String(raw?.id || '').trim();
    const node = map.get(id);
    if (!node) continue;
    const prerequisites: string[] = [];
    for (const prerequisite of raw.prerequisites ?? []) {
      const clean = String(prerequisite || '').trim();
      if (!clean) continue;
      if (!map.has(clean)) {
        issues.push(`${id} lists unknown prerequisite ${clean}; the edge is ignored.`);
        continue;
      }
      if (!prerequisites.includes(clean)) prerequisites.push(clean);
    }
    node.prerequisites = prerequisites;
  }

  const provisional: KnowledgeGraph = { nodes: map, order: [...map.keys()].sort(), roots: [] };
  const components = tarjanScc(provisional);
  const cycles = components.filter(
    (component) => component.length > 1 || (component.length === 1 && map.get(component[0])?.prerequisites?.includes(component[0])),
  );

  // Kahn's algorithm for the DAG portion; nodes trapped in a cycle come last.
  const indegree = new Map([...map.keys()].map((id) => [id, map.get(id)!.prerequisites!.length]));
  const dependents = new Map<string, string[]>();
  for (const id of map.keys()) dependents.set(id, []);
  for (const [id, node] of map) for (const prerequisite of node.prerequisites ?? []) dependents.get(prerequisite)!.push(id);
  const queue = [...map.keys()].filter((id) => (indegree.get(id) ?? 0) === 0).sort();
  const order: string[] = [];
  while (queue.length) {
    const id = queue.shift()!;
    order.push(id);
    for (const dependent of (dependents.get(id) ?? []).sort()) {
      indegree.set(dependent, (indegree.get(dependent) ?? 1) - 1);
      if (indegree.get(dependent) === 0) queue.push(dependent);
    }
  }
  const trapped = [...map.keys()].filter((id) => !order.includes(id)).sort();
  const graph: KnowledgeGraph = {
    nodes: map,
    order: [...order, ...trapped],
    roots: [...map.keys()].filter((id) => !(map.get(id)!.prerequisites ?? []).length).sort(),
  };
  return { graph, issues, cycles };
}

export function assertAcyclic(result: GraphBuildResult): KnowledgeGraph {
  if (result.cycles.length) {
    throw new Error(`The prerequisite graph has a cycle: ${result.cycles.map((component) => component.join(' -> ')).join(' | ')}`);
  }
  return result.graph;
}

/** Every ancestor of `id`, nearest first, excluding the node itself. */
export function prerequisiteClosure(graph: KnowledgeGraph, id: string): string[] {
  const root = String(id);
  if (!graph.nodes.has(root)) return [];
  const seen = new Set<string>();
  const queue = [...(graph.nodes.get(root)?.prerequisites ?? [])];
  const out: string[] = [];
  while (queue.length) {
    const next = queue.shift()!;
    if (seen.has(next)) continue;
    seen.add(next);
    out.push(next);
    queue.push(...(graph.nodes.get(next)?.prerequisites ?? []));
  }
  return out;
}

/** All descendants (nodes that depend on `id`), nearest first. */
export function dependentClosure(graph: KnowledgeGraph, id: string): string[] {
  const reverse = new Map<string, string[]>();
  for (const [nodeId, node] of graph.nodes) {
    for (const prerequisite of node.prerequisites ?? []) {
      const list = reverse.get(prerequisite) ?? [];
      list.push(nodeId);
      reverse.set(prerequisite, list);
    }
  }
  const seen = new Set<string>();
  const queue = [...(reverse.get(String(id)) ?? [])];
  const out: string[] = [];
  while (queue.length) {
    const next = queue.shift()!;
    if (seen.has(next)) continue;
    seen.add(next);
    out.push(next);
    queue.push(...(reverse.get(next) ?? []));
  }
  return out;
}

/* ---------------------------------- BKT ---------------------------------- */

export interface BktParams {
  pInit: number;
  pLearn: number;
  pGuess: number;
  pSlip: number;
}

export const BKT_DEFAULTS: BktParams = { pInit: 0.2, pLearn: 0.3, pGuess: 0.2, pSlip: 0.1 };

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, Number(value) || 0));
}

export function bktPosterior(prior: number, correct: boolean, params: Partial<BktParams> = {}): number {
  const merged = { ...BKT_DEFAULTS, ...params };
  const p = Math.max(1e-6, Math.min(1 - 1e-6, Number(prior)));
  const guess = Math.max(1e-6, Math.min(0.99, merged.pGuess));
  const slip = Math.max(1e-6, Math.min(0.99, merged.pSlip));
  return correct
    ? (p * (1 - slip)) / (p * (1 - slip) + (1 - p) * guess)
    : (p * slip) / (p * slip + (1 - p) * (1 - guess));
}

/** Posterior after the response, then the BKT learning transition. */
export function bktUpdate(prior: number, correct: boolean, params: Partial<BktParams> = {}): number {
  const merged = { ...BKT_DEFAULTS, ...params };
  const posterior = bktPosterior(prior, correct, merged);
  return clamp01(posterior + (1 - posterior) * merged.pLearn);
}

export interface BktSequenceResult {
  mastery: number;
  trajectory: number[];
  lastCorrectAt: number | null;
}

export function bktSequence(
  responses: readonly boolean[],
  params: Partial<BktParams> = {},
  initial = BKT_DEFAULTS.pInit,
): BktSequenceResult {
  const merged = { ...BKT_DEFAULTS, ...params };
  let mastery = clamp01(initial);
  const trajectory: number[] = [mastery];
  let lastCorrectAt: number | null = null;
  responses.forEach((correct, index) => {
    mastery = bktUpdate(mastery, Boolean(correct), merged);
    trajectory.push(mastery);
    if (correct) lastCorrectAt = index;
  });
  return { mastery: Number(mastery.toFixed(6)), trajectory, lastCorrectAt };
}

/* -------------------------------- Shapley -------------------------------- */

function popcount32(value: number): number {
  let v = value >>> 0;
  v -= (v >>> 1) & 0x55555555;
  v = (v & 0x33333333) + ((v >>> 2) & 0x33333333);
  v = (v + (v >>> 4)) & 0x0f0f0f0f;
  return Math.imul(v, 0x01010101) >>> 24;
}

/**
 * Exact Shapley values by subset enumeration (O(2^n)) up to `maxExact`, then a
 * deterministic PCG64 permutation sample. Sum equals v(N) - v(∅) in both modes.
 */
export function shapleyValues(
  players: readonly string[],
  value: (subset: readonly string[]) => number,
  options: { maxExact?: number; permutations?: number; seed?: string | number } = {},
): Record<string, number> {
  const names = [...players].map(String);
  const n = names.length;
  if (!n) return {};
  const maxExact = Math.max(1, Math.min(20, Math.trunc(Number(options.maxExact) || 10)));
  const result: Record<string, number> = {};

  if (n <= maxExact) {
    const subsets = 1 << n;
    const values = new Array<number>(subsets);
    for (let mask = 0; mask < subsets; mask += 1) {
      values[mask] = Number(value(names.filter((_, index) => mask & (1 << index)))) || 0;
    }
    const factorial = [1];
    for (let index = 1; index <= n; index += 1) factorial.push(factorial[index - 1] * index);
    for (const name of names) result[name] = 0;
    for (let mask = 0; mask < subsets; mask += 1) {
      const size = popcount32(mask);
      for (let index = 0; index < n; index += 1) {
        if (mask & (1 << index)) continue;
        const weight = (factorial[size] * factorial[n - size - 1]) / factorial[n];
        result[names[index]] += weight * (values[mask | (1 << index)] - values[mask]);
      }
    }
    for (const name of names) result[name] = Number(result[name].toFixed(6));
    return result;
  }

  const permutations = Math.max(8, Math.min(20_000, Math.trunc(Number(options.permutations) || 256)));
  const generator = createPcg64(options.seed ?? 'shapley');
  for (const name of names) result[name] = 0;
  const cache = new Map<string, number>();
  for (let round = 0; round < permutations; round += 1) {
    const order = generator.shuffle(names);
    const prefix: string[] = [];
    let previous = Number(value([])) || 0;
    for (const name of order) {
      prefix.push(name);
      const key = [...prefix].sort().join('|');
      let current = cache.get(key);
      if (current === undefined) {
        current = Number(value(prefix)) || 0;
        cache.set(key, current);
      }
      result[name] += current - previous;
      previous = current;
    }
  }
  for (const name of names) result[name] = Number((result[name] / permutations).toFixed(6));
  return result;
}

/* ---------------------------- remediation plan ---------------------------- */

export type MicroCommandTerm = 'recall' | 'explain' | 'connect' | 'apply';

export interface MicroQuizQuestion {
  id: string;
  topicId: string;
  commandTerm: MicroCommandTerm;
  prompt: string;
  marks: number;
  scaffold?: string;
}

export interface RemediationItem {
  topicId: string;
  name: string;
  mastery: number;
  shapley: number;
  deficit: number;
  priority: number;
  depth: number;
  prerequisites: string[];
  blockedBy: string[];
  reason: string;
  microQuiz: MicroQuizQuestion[];
}

export interface RemediationPlan {
  targetId: string;
  targetName: string;
  readiness: number;
  assigned: RemediationItem[];
  skipped: Array<{ topicId: string; reason: string }>;
  estimatedMinutes: number;
  generatedAtMs: number;
}

export interface RemediationInput {
  graph: KnowledgeGraph;
  mastery: Record<string, number>;
  targetId: string;
  itemBank?: Record<string, Array<Omit<MicroQuizQuestion, 'id' | 'topicId'>>>;
  questionsPerTopic?: number;
  masteryThreshold?: number;
  maxTopics?: number;
  seed?: string | number;
  nowMs?: number;
}

function masteryOf(mastery: Record<string, number>, id: string): number {
  const value = Number(mastery?.[id]);
  return Number.isFinite(value) ? clamp01(value) : 0.25;
}

/**
 * Weakest-link readiness: if the topics in `remediated` were mastered, what
 * floor would the target's prerequisite set reach? This is the Shapley value
 * function - credit goes to the topic that actually lifts the floor.
 */
function readinessFloor(
  remediated: ReadonlySet<string>,
  mastery: Record<string, number>,
  players: readonly string[],
): number {
  if (!players.length) return 1;
  return Math.min(...players.map((id) => (remediated.has(id) ? 1 : masteryOf(mastery, id))));
}

function buildMicroQuiz(
  topic: KnowledgeNode,
  mastery: Record<string, number>,
  count: number,
  seed: string,
  bank?: Array<Omit<MicroQuizQuestion, 'id' | 'topicId'>>,
): MicroQuizQuestion[] {
  const generator = createPcg64(seed);
  const total = Math.max(1, Math.min(8, Math.trunc(count) || 3));
  const chosen = bank?.length ? generator.shuffle(bank).slice(0, total) : [];
  const questions: MicroQuizQuestion[] = chosen.map((item, index) => ({
    ...item,
    id: `${topic.id}-bank-${index + 1}`,
    topicId: topic.id,
  }));
  const prerequisites = topic.prerequisites ?? [];
  const templates: Array<Omit<MicroQuizQuestion, 'id' | 'topicId'>> = [
    {
      commandTerm: 'recall',
      prompt: `State the key idea behind ${topic.name} in one sentence.`,
      marks: 1,
      scaffold: 'Name the concept, then its defining condition.',
    },
    {
      commandTerm: 'explain',
      prompt: `Explain ${topic.name} as if a classmate missed the lesson.`,
      marks: 2,
      scaffold: 'Cause → mechanism → result.',
    },
    {
      commandTerm: 'connect',
      prompt: prerequisites.length
        ? `Connect ${topic.name} to ${prerequisites[generator.nextInt(prerequisites.length)]} with a cause-and-effect example.`
        : `Give one real-world example of ${topic.name} and say why it fits.`,
      marks: 3,
    },
    {
      commandTerm: 'apply',
      prompt: `Apply ${topic.name} to a new problem and justify each step.`,
      marks: 3,
      scaffold: `Current mastery is ${Math.round(masteryOf(mastery, topic.id) * 100)}%; aim for a complete justification.`,
    },
  ];
  const remaining = generator.shuffle(templates).filter((template) => !questions.some((item) => item.commandTerm === template.commandTerm));
  for (const template of remaining) {
    if (questions.length >= total) break;
    questions.push({ ...template, id: `${topic.id}-q${questions.length + 1}`, topicId: topic.id });
  }
  return questions;
}

export function prescribeRemediation(input: RemediationInput): RemediationPlan {
  const { graph } = input;
  const targetId = String(input.targetId || '');
  if (!graph.nodes.has(targetId)) throw new Error(`Unknown target topic ${targetId}.`);
  const threshold = Math.max(0.05, Math.min(0.95, Number(input.masteryThreshold) || 0.7));
  const maxTopics = Math.max(1, Math.min(20, Math.trunc(Number(input.maxTopics) || 6)));
  const questionsPerTopic = Math.max(1, Math.min(8, Math.trunc(Number(input.questionsPerTopic) || 3)));
  const seed = String(input.seed ?? 'remediation');
  const nowMs = Number(input.nowMs) || 0;

  const closure = [targetId, ...prerequisiteClosure(graph, targetId)];
  const players = closure.filter((id) => id !== targetId);
  const shapley = shapleyValues(players, (subset) => readinessFloor(new Set(subset), input.mastery, players), {
    seed: `${seed}:shapley`,
  });
  const readiness = readinessFloor(new Set(), input.mastery, players);
  const orderIndex = new Map(graph.order.map((id, index) => [id, index]));

  const candidates = closure
    .filter((id) => id !== targetId)
    .map((id) => {
      const mastery = masteryOf(input.mastery, id);
      const share = Math.max(0, Number(shapley[id]) || 0);
      const deficit = 1 - mastery;
      return {
        node: graph.nodes.get(id)!,
        mastery,
        shapley: share,
        deficit,
        priority: Number((deficit * (0.25 + share * 4)).toFixed(6)),
        depth: orderIndex.get(id) ?? 0,
      };
    })
    .filter((entry) => entry.mastery < threshold);

  const selectedIds = new Set(
    [...candidates]
      .sort((left, right) => right.priority - left.priority || left.depth - right.depth)
      .slice(0, maxTopics)
      .map((entry) => entry.node.id),
  );

  // Prerequisite-first: filter the topological order to the selected set.
  const assigned: RemediationItem[] = graph.order
    .filter((id) => selectedIds.has(id))
    .map((id) => {
      const entry = candidates.find((candidate) => candidate.node.id === id)!;
      const prerequisites = entry.node.prerequisites ?? [];
      const blockedBy = prerequisites.filter((prerequisite) => masteryOf(input.mastery, prerequisite) < threshold);
      return {
        topicId: id,
        name: entry.node.name,
        mastery: Number(entry.mastery.toFixed(4)),
        shapley: entry.shapley,
        deficit: Number(entry.deficit.toFixed(4)),
        priority: entry.priority,
        depth: entry.depth,
        prerequisites,
        blockedBy,
        reason:
          blockedBy.length > 0
            ? `Weak prerequisite (${Math.round(entry.mastery * 100)}% mastery) blocking ${blockedBy.length} dependent topic${blockedBy.length === 1 ? '' : 's'}.`
            : `Bottleneck in the target's prerequisite closure: ${Math.round(entry.mastery * 100)}% mastery, Shapley ${entry.shapley.toFixed(3)}.`,
        microQuiz: buildMicroQuiz(entry.node, input.mastery, questionsPerTopic, `${seed}:${id}`, input.itemBank?.[id]),
      };
    });

  const skipped = closure
    .filter((id) => id !== targetId && !selectedIds.has(id))
    .map((id) => ({
      topicId: id,
      reason: masteryOf(input.mastery, id) >= threshold ? 'Already at or above the mastery threshold.' : 'Beyond the topic cap for this plan.',
    }));

  const estimatedMinutes = assigned.reduce(
    (sum, item) => sum + item.microQuiz.reduce((marks, question) => marks + question.marks, 0) * 3 + 4,
    0,
  );

  return {
    targetId,
    targetName: graph.nodes.get(targetId)!.name,
    readiness: Number(readiness.toFixed(4)),
    assigned,
    skipped,
    estimatedMinutes,
    generatedAtMs: nowMs,
  };
}
