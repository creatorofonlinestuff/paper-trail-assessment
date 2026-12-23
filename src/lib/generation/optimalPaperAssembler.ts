/**
 * Exact combinatorial paper assembly.
 *
 * Given a pool of candidate questions, pick exactly N questions totalling
 * exactly M marks while maximizing the paper's measurement information at a
 * target ability, respecting assessment-objective quotas, topic bounds and a
 * no-near-duplicates rule.
 *
 * The solver is a depth-first branch and bound:
 * - a fractional-knapsack relaxation over density order gives an admissible
 *   information bound,
 * - mark reachability bounds the totals still achievable,
 * - unmet quota shortfalls bound the remaining slots.
 *
 * Marks are accumulated as integer hundredths (see exactMarks.ts), so the
 * exact mark constraint is integer equality, never a float comparison. The
 * search is deterministic: the same pool and constraints always return the
 * same paper.
 */

import { fromHundredths, toHundredths } from '../grading/exactMarks.ts';

export interface CandidateItem {
  id: string;
  marks: number;
  /** Item information at the target ability. */
  information: number;
  topic?: string;
  /** Assessment objective code, e.g. AO1 / AO2 / AO3. */
  objective?: string;
  /** Stem or summary used for near-duplicate detection. */
  text?: string;
  tokens?: string[];
  label?: string;
}

export interface BoundConstraint {
  key: string;
  min?: number;
  max?: number;
}

export interface AssemblerConstraints {
  targetMarks: number;
  targetCount: number;
  objectiveQuotas?: BoundConstraint[];
  topicBounds?: BoundConstraint[];
  /** Cosine similarity at or above this is treated as a near-duplicate. */
  similarityThreshold?: number;
  mustInclude?: string[];
  exclude?: string[];
  maxPerTopic?: number;
}

export interface ConstraintStatus {
  marks: boolean;
  count: boolean;
  objectives: Array<{ objective: string; count: number; min: number; max: number; ok: boolean }>;
  topics: Array<{ topic: string; count: number; min: number; max: number; ok: boolean }>;
  required: boolean;
}

export interface AssemblyResult {
  feasible: boolean;
  optimal: boolean;
  selected: CandidateItem[];
  totalInformation: number;
  totalMarks: number;
  count: number;
  exploredNodes: number;
  reason?: string;
  status: ConstraintStatus;
}

export interface AssemblerOptions {
  /** Safety valve for very large pools; exactness holds while not hit. */
  maxNodes?: number;
}

const STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'into', 'your', 'you', 'are', 'was', 'were',
  'will', 'would', 'can', 'could', 'should', 'must', 'have', 'has', 'had', 'not', 'but', 'its', 'it',
  'they', 'them', 'their', 'there', 'then', 'than', 'when', 'where', 'which', 'while', 'who', 'what',
  'why', 'how', 'all', 'any', 'each', 'every', 'both', 'few', 'more', 'most', 'other', 'some', 'such',
  'only', 'own', 'same', 'too', 'very', 'just', 'also', 'about', 'above', 'after', 'again', 'against',
  'below', 'between', 'during', 'before', 'under', 'over', 'out', 'off', 'up', 'down', 'is', 'a', 'an',
  'of', 'in', 'on', 'at', 'by', 'to', 'as', 'or', 'if', 'be', 'do', 'does', 'student', 'answer',
  'question', 'marks', 'mark', 'explain', 'describe', 'calculate', 'evaluate', 'state',
]);

function stem(token: string): string {
  if (token.length <= 4) return token;
  for (const suffix of ['ingly', 'edly', 'ing', 'ied', 'ies', 'ed', 'es', 's']) {
    if (token.endsWith(suffix) && token.length - suffix.length >= 3) {
      return token.slice(0, token.length - suffix.length);
    }
  }
  return token;
}

/** Normalized term-frequency map used for similarity. */
export function termFrequency(text: string): Map<string, number> {
  const counts = new Map<string, number>();
  for (const raw of String(text || '').toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/)) {
    if (raw.length <= 2 || STOPWORDS.has(raw)) continue;
    const token = stem(raw);
    counts.set(token, (counts.get(token) ?? 0) + 1);
  }
  return counts;
}

/** Cosine similarity in [0, 1] between two texts (1 = identical vocabulary). */
export function textSimilarity(left: string, right: string): number {
  const a = termFrequency(left);
  const b = termFrequency(right);
  if (a.size === 0 || b.size === 0) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (const [token, count] of a) {
    normA += count * count;
    const other = b.get(token);
    if (other) dot += count * other;
  }
  for (const count of b.values()) normB += count * count;
  if (normA === 0 || normB === 0) return 0;
  return dot / Math.sqrt(normA * normB);
}

export function itemSimilarity(left: CandidateItem, right: CandidateItem): number {
  const textA = left.tokens?.join(' ') ?? left.text ?? left.label ?? '';
  const textB = right.tokens?.join(' ') ?? right.text ?? right.label ?? '';
  return textSimilarity(textA, textB);
}

function boundsMap(constraints: BoundConstraint[] | undefined): Map<string, { key: string; min: number; max: number }> {
  const map = new Map<string, { key: string; min: number; max: number }>();
  for (const entry of constraints ?? []) {
    if (!entry || !entry.key) continue;
    const min = Math.max(0, Math.floor(Number(entry.min) || 0));
    const max = Number.isFinite(Number(entry.max))
      ? Math.max(min, Math.floor(Number(entry.max)))
      : Number.POSITIVE_INFINITY;
    map.set(entry.key, { key: entry.key, min, max });
  }
  return map;
}

export function emptyConstraintStatus(): ConstraintStatus {
  return { marks: false, count: false, objectives: [], topics: [], required: false };
}

/**
 * Exact assembler. Returns the globally optimal selection, or the best found
 * selection with `optimal: false` if the node budget is exhausted.
 */
export function assembleOptimalPaper(
  candidates: CandidateItem[],
  constraints: AssemblerConstraints,
  options: AssemblerOptions = {},
): AssemblyResult {
  const targetMarks = Math.max(0, toHundredths(constraints.targetMarks));
  const targetCount = Math.max(0, Math.floor(Number(constraints.targetCount) || 0));
  const objectiveBounds = boundsMap(constraints.objectiveQuotas);
  const topicBounds = boundsMap(constraints.topicBounds);
  const maxPerTopic = Number.isFinite(Number(constraints.maxPerTopic))
    ? Math.max(0, Math.floor(Number(constraints.maxPerTopic)))
    : Number.POSITIVE_INFINITY;
  const required = new Set(constraints.mustInclude ?? []);
  const threshold = Number.isFinite(Number(constraints.similarityThreshold))
    ? Number(constraints.similarityThreshold)
    : 0.82;
  const maxNodes = Math.max(1, Math.floor(Number(options.maxNodes) || 500_000));

  const infeasible = (reason: string, exploredNodes = 0, optimal = true): AssemblyResult => ({
    feasible: false,
    optimal,
    selected: [],
    totalInformation: 0,
    totalMarks: 0,
    count: 0,
    exploredNodes,
    reason,
    status: emptyConstraintStatus(),
  });

  const excluded = new Set(constraints.exclude ?? []);
  const seen = new Set<string>();
  const pool: CandidateItem[] = [];
  for (const item of candidates ?? []) {
    if (!item || !item.id || excluded.has(item.id) || seen.has(item.id)) continue;
    seen.add(item.id);
    pool.push(item);
  }

  if (targetCount === 0 && targetMarks === 0) {
    return {
      feasible: true,
      optimal: true,
      selected: [],
      totalInformation: 0,
      totalMarks: 0,
      count: 0,
      exploredNodes: 0,
      status: { ...emptyConstraintStatus(), marks: true, count: true, required: required.size === 0 },
    };
  }
  if (pool.length < targetCount) return infeasible('The pool has fewer questions than the requested count.');
  for (const id of required) {
    if (!pool.some((item) => item.id === id)) return infeasible(`A required question (${id}) is missing from the pool.`);
  }

  // Search order: information density first, then id for determinism.
  const density = (item: CandidateItem) => (toHundredths(item.marks) > 0
    ? (Number(item.information) || 0) / toHundredths(item.marks)
    : Number.POSITIVE_INFINITY);
  const order = pool.slice().sort((left, right) =>
    density(right) - density(left)
    || (Number(right.information) || 0) - (Number(left.information) || 0)
    || left.id.localeCompare(right.id));

  const n = order.length;
  const marks = order.map((item) => Math.max(0, toHundredths(item.marks)));
  const info = order.map((item) => (Number.isFinite(Number(item.information)) ? Math.max(0, Number(item.information)) : 0));
  const topics = order.map((item) => String(item.topic ?? ''));
  const objectives = order.map((item) => String(item.objective ?? ''));
  const similarity = order.map((item) => order.map((other) => (item.id === other.id ? 1 : itemSimilarity(item, other))));
  const conflicts = similarity.map((row) => row.map((value) => (value >= threshold ? 1 : 0)));

  const suffixMinMarks = new Array<number>(n + 1).fill(Number.POSITIVE_INFINITY);
  const suffixMaxMarks = new Array<number>(n + 1).fill(0);
  for (let i = n - 1; i >= 0; i -= 1) {
    suffixMinMarks[i] = Math.min(suffixMinMarks[i + 1], marks[i]);
    suffixMaxMarks[i] = Math.max(suffixMaxMarks[i + 1], marks[i]);
  }
  const globalMinMarks = n > 0 ? suffixMinMarks[0] : 0;
  const globalMaxMarks = suffixMaxMarks[0];

  // Density order restricted to a suffix drives the fractional bound.
  const densityOrder = Array.from({ length: n }, (_value, index) => index)
    .sort((left, right) => {
      const leftDensity = marks[left] > 0 ? info[left] / marks[left] : Number.POSITIVE_INFINITY;
      const rightDensity = marks[right] > 0 ? info[right] / marks[right] : Number.POSITIVE_INFINITY;
      return rightDensity - leftDensity || left - right;
    });

  // suffixTopInformation[i][k] = the k most informative items at or after i.
  const suffixTopInformation: number[][] = Array.from(
    { length: n + 1 },
    () => new Array(targetCount + 1).fill(0),
  );
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let k = 1; k <= targetCount; k += 1) {
      suffixTopInformation[i][k] = Math.max(
        suffixTopInformation[i + 1][k],
        info[i] + suffixTopInformation[i + 1][k - 1],
      );
    }
  }

  const informationBound = (start: number, markBudget: number, slots: number): number => {
    if (slots <= 0 || markBudget <= 0) return 0;
    // Mark relaxation: fractional knapsack ignoring the slot limit.
    let markBound = 0;
    let remainingMarks = markBudget;
    for (const index of densityOrder) {
      if (index < start) continue;
      if (marks[index] <= 0) {
        markBound += info[index];
        continue;
      }
      if (marks[index] <= remainingMarks) {
        markBound += info[index];
        remainingMarks -= marks[index];
      } else {
        markBound += (info[index] * remainingMarks) / marks[index];
        break;
      }
    }
    // Slot relaxation: the most informative `slots` items still available.
    const slotBound = suffixTopInformation[start]?.[Math.min(slots, targetCount)] ?? 0;
    return Math.min(markBound, slotBound);
  };

  const requiredList = [...required];  const requiredBit = new Map(requiredList.map((id, bit) => [id, bit]));
  const suffixRequiredMask = new Array<number>(n + 1).fill(0);
  for (let i = n - 1; i >= 0; i -= 1) {
    const bit = requiredBit.get(order[i].id);
    suffixRequiredMask[i] = suffixRequiredMask[i + 1] | (bit != null ? 1 << bit : 0);
  }
  const allRequiredMask = (1 << requiredList.length) - 1;

  const chosen: number[] = [];
  const topicCounts = new Map<string, number>();
  const objectiveCounts = new Map<string, number>();
  let chosenRequiredMask = 0;
  let infoSum = 0;
  let bestInfo = -1;
  let bestPositions: number[] | null = null;
  let explored = 0;
  let exhausted = false;

  const quotaShortfall = (counts: Map<string, number>, bounds: Map<string, { min: number; max: number }>): number => {
    let shortfall = 0;
    for (const [key, bound] of bounds) shortfall += Math.max(0, bound.min - (counts.get(key) ?? 0));
    return shortfall;
  };

  const quotasMet = (): boolean => {
    for (const [key, bound] of objectiveBounds) {
      if ((objectiveCounts.get(key) ?? 0) < bound.min) return false;
    }
    for (const [key, bound] of topicBounds) {
      if ((topicCounts.get(key) ?? 0) < bound.min) return false;
    }
    return true;
  };

  const dfs = (index: number, slotsLeft: number, marksLeft: number): void => {
    explored += 1;
    if (explored > maxNodes) {
      exhausted = true;
      return;
    }
    if (slotsLeft === 0) {
      if (
        marksLeft === 0
        && (chosenRequiredMask & allRequiredMask) === allRequiredMask
        && quotasMet()
        && infoSum > bestInfo + 1e-12
      ) {
        bestInfo = infoSum;
        bestPositions = chosen.slice();
      }
      return;
    }
    if (index >= n) return;
    if (marksLeft < slotsLeft * globalMinMarks || marksLeft > slotsLeft * globalMaxMarks) return;
    if (((suffixRequiredMask[index] | chosenRequiredMask) & allRequiredMask) !== allRequiredMask) return;
    if (quotaShortfall(objectiveCounts, objectiveBounds) + quotaShortfall(topicCounts, topicBounds) > slotsLeft) return;
    if (infoSum + informationBound(index, marksLeft, slotsLeft) <= bestInfo + 1e-12) return;

    const item = order[index];
    const objectiveCount = objectiveCounts.get(objectives[index]) ?? 0;
    const topicCount = topicCounts.get(topics[index]) ?? 0;
    const objectiveBound = objectiveBounds.get(objectives[index]);
    const topicBound = topicBounds.get(topics[index]);
    const fitsMarks = marks[index] <= marksLeft;
    const allowedByObjective = !objectiveBound || objectiveCount < objectiveBound.max;
    const allowedByTopic = topics[index] === ''
      || ((!topicBound || topicCount < topicBound.max) && topicCount < maxPerTopic);
    const duplicate = chosen.some((position) => conflicts[index][position] === 1);

    if (fitsMarks && allowedByObjective && allowedByTopic && !duplicate) {
      chosen.push(index);
      infoSum += info[index];
      topicCounts.set(topics[index], topicCount + 1);
      objectiveCounts.set(objectives[index], objectiveCount + 1);
      const bit = requiredBit.get(item.id);
      if (bit != null) chosenRequiredMask |= 1 << bit;
      dfs(index + 1, slotsLeft - 1, marksLeft - marks[index]);
      if (bit != null) chosenRequiredMask &= ~(1 << bit);
      objectiveCounts.set(objectives[index], objectiveCount);
      topicCounts.set(topics[index], topicCount);
      infoSum -= info[index];
      chosen.pop();
      if (exhausted) return;
    }
    dfs(index + 1, slotsLeft, marksLeft);
  };

  dfs(0, targetCount, targetMarks);

  if (bestPositions === null) {
    return infeasible(
      'No combination of questions satisfies the requested marks, count and quotas.',
      explored,
      !exhausted,
    );
  }

  const best = bestPositions as number[];
  const selected = best.map((position) => order[position]);
  const topicTally = new Map<string, number>();
  const objectiveTally = new Map<string, number>();
  for (const item of selected) {
    topicTally.set(String(item.topic ?? ''), (topicTally.get(String(item.topic ?? '')) ?? 0) + 1);
    objectiveTally.set(String(item.objective ?? ''), (objectiveTally.get(String(item.objective ?? '')) ?? 0) + 1);
  }
  const status: ConstraintStatus = {
    marks: best.reduce((sum, position) => sum + marks[position], 0) === targetMarks,
    count: selected.length === targetCount,
    objectives: [...objectiveBounds.values()].map((bound) => {
      const count = objectiveTally.get(bound.key) ?? 0;
      return { objective: bound.key, count, min: bound.min, max: bound.max, ok: count >= bound.min && count <= bound.max };
    }),
    topics: [...topicBounds.values()].map((bound) => {
      const count = topicTally.get(bound.key) ?? 0;
      return { topic: bound.key, count, min: bound.min, max: bound.max, ok: count >= bound.min && count <= bound.max };
    }),
    required: requiredList.every((id) => selected.some((item) => item.id === id)),
  };

  return {
    feasible: true,
    optimal: !exhausted,
    selected,
    totalInformation: bestInfo,
    totalMarks: fromHundredths(selected.reduce((sum, item) => sum + Math.max(0, toHundredths(item.marks)), 0)),
    count: selected.length,
    exploredNodes: explored,
    status,
  };
}

/** Convenience: measurement information of an explicit selection. */
export function selectionInformation(items: CandidateItem[]): number {
  return (items ?? []).reduce((sum, item) => sum + (Number(item.information) || 0), 0);
}
