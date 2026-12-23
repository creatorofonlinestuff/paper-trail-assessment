/**
 * Pairwise comparative judgment for MYP criterion moderation (Schema v17).
 *
 * Teachers compare two anonymized responses at a time. A Bradley-Terry-Luce
 * model turns those wins into one latent scale per cohort, which is projected
 * onto MYP levels 1-8. Intransitive cycles (A > B > C > A) are surfaced instead
 * of silently averaged away.
 */

export interface PairwiseComparison {
  winnerId: string;
  loserId: string;
  judgeId?: string;
  atMs?: number;
}

export interface BradleyTerryScore {
  submissionId: string;
  theta: number;
  wins: number;
  losses: number;
  comparisons: number;
}

export interface BradleyTerryResult {
  scores: BradleyTerryScore[];
  iterations: number;
  converged: boolean;
  logLikelihood: number;
}

export interface MypProjection {
  submissionId: string;
  theta: number;
  level: number;
  percentile: number;
}

export interface PairwiseModerationSummary {
  scale: BradleyTerryResult;
  levels: MypProjection[];
  cycles: string[][];
  totalComparisons: number;
  uniqueSubmissions: number;
}

const EPSILON = 1e-9;

function softmax(theta: readonly number[]): number[] {
  const max = Math.max(...theta, 0);
  const exps = theta.map((value) => Math.exp(value - max));
  const total = exps.reduce((sum, value) => sum + value, 0) || 1;
  return exps.map((value) => value / total);
}

function logistic(value: number): number {
  return 1 / (1 + Math.exp(-value));
}

/** MM-algorithm maximum likelihood fit with a small prior for undefeated players. */
export function fitBradleyTerryLuce(
  submissionIds: readonly string[],
  comparisons: readonly PairwiseComparison[],
  options: { maxIterations?: number; tolerance?: number; regularization?: number } = {},
): BradleyTerryResult {
  const ids = [...new Set(submissionIds.map(String))];
  const index = new Map(ids.map((id, position) => [id, position]));
  const valid = comparisons.filter(
    (entry) =>
      entry.winnerId !== entry.loserId &&
      index.has(String(entry.winnerId)) &&
      index.has(String(entry.loserId)),
  );

  const wins = new Array(ids.length).fill(0);
  const losses = new Array(ids.length).fill(0);
  const played = new Array(ids.length).fill(0);
  const pairCounts = new Map<string, number>();
  for (const entry of valid) {
    const winner = index.get(String(entry.winnerId))!;
    const loser = index.get(String(entry.loserId))!;
    wins[winner] += 1;
    losses[loser] += 1;
    played[winner] += 1;
    played[loser] += 1;
    const key = `${winner}:${loser}`;
    pairCounts.set(key, (pairCounts.get(key) ?? 0) + 1);
  }

  if (ids.length === 0) {
    return { scores: [], iterations: 0, converged: true, logLikelihood: 0 };
  }

  const maxIterations = Math.min(500, Math.max(1, options.maxIterations ?? 200));
  const tolerance = Math.max(1e-10, options.tolerance ?? 1e-7);
  const regularization = Math.max(1e-6, options.regularization ?? 0.25);

  let theta = new Array(ids.length).fill(0);
  let iterations = 0;
  let converged = false;

  for (; iterations < maxIterations; iterations += 1) {
    const probabilities = softmax(theta);
    const next = theta.map((_, i) => {
      let denominator = 0;
      for (const [key, count] of pairCounts) {
        const [winner, loser] = key.split(':').map(Number);
        if (winner !== i && loser !== i) continue;
        denominator += count / Math.max(EPSILON, probabilities[winner] + probabilities[loser]);
      }
      return Math.log(wins[i] + regularization) - Math.log(denominator + regularization);
    });
    const mean = next.reduce((sum, value) => sum + value, 0) / next.length;
    const centered = next.map((value) => value - mean);
    const delta = Math.max(...centered.map((value, i) => Math.abs(value - theta[i])));
    theta = centered;
    if (delta < tolerance) {
      converged = true;
      iterations += 1;
      break;
    }
  }

  const probabilities = softmax(theta);
  let logLikelihood = 0;
  for (const entry of valid) {
    const winner = index.get(String(entry.winnerId))!;
    const loser = index.get(String(entry.loserId))!;
    logLikelihood += Math.log(
      Math.max(EPSILON, probabilities[winner] / (probabilities[winner] + probabilities[loser])),
    );
  }

  return {
    scores: ids.map((submissionId, i) => ({
      submissionId,
      theta: Math.round(theta[i] * 1e6) / 1e6,
      wins: wins[i],
      losses: losses[i],
      comparisons: played[i],
    })),
    iterations,
    converged,
    logLikelihood: Math.round(logLikelihood * 1e6) / 1e6,
  };
}

/** Maps the latent scale onto MYP 1-8 through a standardized logistic curve. */
export function projectToMypLevels(
  scores: readonly BradleyTerryScore[],
  options: { minLevel?: number; maxLevel?: number } = {},
): MypProjection[] {
  if (scores.length === 0) return [];
  const minLevel = Math.max(0, Math.trunc(options.minLevel ?? 1));
  const maxLevel = Math.min(8, Math.trunc(options.maxLevel ?? 8));
  const span = Math.max(0, maxLevel - minLevel);
  const mean = scores.reduce((sum, entry) => sum + entry.theta, 0) / scores.length;
  const variance = scores.reduce((sum, entry) => sum + (entry.theta - mean) ** 2, 0) / scores.length;
  const sd = Math.sqrt(variance);

  return scores.map((entry) => {
    const z = sd > EPSILON ? (entry.theta - mean) / sd : 0;
    const percentile = logistic(z);
    // Ties resolve to the lower band, matching the board boundary convention.
    const level = Math.min(maxLevel, Math.max(minLevel, Math.round(minLevel + span * percentile - 1e-9)));
    return {
      submissionId: entry.submissionId,
      theta: entry.theta,
      level,
      percentile: Math.round(percentile * 1000) / 1000,
    };
  });
}

function canonicalCycle(cycle: readonly string[]): string {
  const nodes = cycle.slice(0, -1);
  if (nodes.length === 0) return '';
  const rotations = nodes.map((_, i) => [...nodes.slice(i), ...nodes.slice(0, i)].join('>'));
  return rotations.sort()[0];
}

/** Directed win graph cycles, including split-decision 2-cycles. */
export function detectTransitivityCycles(
  comparisons: readonly PairwiseComparison[],
  maxCycles = 25,
): string[][] {
  const adjacency = new Map<string, Set<string>>();
  for (const entry of comparisons) {
    if (entry.winnerId === entry.loserId) continue;
    const set = adjacency.get(entry.winnerId) ?? new Set<string>();
    set.add(entry.loserId);
    adjacency.set(entry.winnerId, set);
    if (!adjacency.has(entry.loserId)) adjacency.set(entry.loserId, new Set());
  }

  const cycles = new Map<string, string[]>();
  const color = new Map<string, 0 | 1 | 2>();
  const stack: string[] = [];
  const visit = (id: string) => {
    color.set(id, 1);
    stack.push(id);
    for (const next of [...(adjacency.get(id) ?? [])].sort()) {
      const state = color.get(next) ?? 0;
      if (state === 0) visit(next);
      else if (state === 1) {
        const start = stack.indexOf(next);
        if (start >= 0) {
          const cycle = [...stack.slice(start), next];
          const key = canonicalCycle(cycle);
          if (key && !cycles.has(key) && cycles.size < maxCycles) cycles.set(key, cycle);
        }
      }
    }
    stack.pop();
    color.set(id, 2);
  };
  for (const id of [...adjacency.keys()].sort()) if ((color.get(id) ?? 0) === 0) visit(id);
  return [...cycles.values()];
}

/** Least-compared pairs first, never a self-pair. */
export function buildPairwiseQueue(
  submissionIds: readonly string[],
  comparisons: readonly PairwiseComparison[],
  limit = 12,
): Array<{ leftId: string; rightId: string }> {
  const ids = [...new Set(submissionIds.map(String))].sort();
  const pairCounts = new Map<string, number>();
  const exposure = new Map<string, number>(ids.map((id) => [id, 0]));
  for (const entry of comparisons) {
    if (entry.winnerId === entry.loserId) continue;
    const key = [entry.winnerId, entry.loserId].sort().join('|');
    pairCounts.set(key, (pairCounts.get(key) ?? 0) + 1);
    if (exposure.has(entry.winnerId)) exposure.set(entry.winnerId, exposure.get(entry.winnerId)! + 1);
    if (exposure.has(entry.loserId)) exposure.set(entry.loserId, exposure.get(entry.loserId)! + 1);
  }

  const pairs: Array<{ leftId: string; rightId: string; pairCount: number; total: number }> = [];
  for (let i = 0; i < ids.length; i += 1) {
    for (let j = i + 1; j < ids.length; j += 1) {
      const key = [ids[i], ids[j]].sort().join('|');
      pairs.push({
        leftId: ids[i],
        rightId: ids[j],
        pairCount: pairCounts.get(key) ?? 0,
        total: exposure.get(ids[i])! + exposure.get(ids[j])!,
      });
    }
  }
  pairs.sort(
    (a, b) =>
      a.pairCount - b.pairCount ||
      a.total - b.total ||
      a.leftId.localeCompare(b.leftId) ||
      a.rightId.localeCompare(b.rightId),
  );
  return pairs.slice(0, Math.max(0, Math.trunc(limit))).map(({ leftId, rightId }) => ({ leftId, rightId }));
}

export function summarizePairwiseModeration(
  submissionIds: readonly string[],
  comparisons: readonly PairwiseComparison[],
): PairwiseModerationSummary {
  const scale = fitBradleyTerryLuce(submissionIds, comparisons);
  return {
    scale,
    levels: projectToMypLevels(scale.scores),
    cycles: detectTransitivityCycles(comparisons),
    totalComparisons: comparisons.length,
    uniqueSubmissions: new Set(submissionIds).size,
  };
}
