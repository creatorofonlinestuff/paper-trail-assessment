/**
 * Pedagogical decision making + local exam assembly.
 *
 * POMDP: the teacher's model of a student is a belief over latent mastery
 * states. After an action and an observation,
 *   b'(s') = eta O(o | s', a) sum_s T(s' | s, a) b(s)
 * and the controller picks the action with the best expected information gain
 * per unit cost (probe / scaffolded hint / mastery verification).
 *
 * Knapsack: assembling a time-bounded, blueprint-balanced paper is a 0-1
 * multidimensional knapsack. The DP state is (minutes, per-category counts)
 * encoded as one integer, which is exact and bounded; if a pathological
 * blueprint would explode the state space the solver degrades to a
 * deterministic beam over the same recurrence instead of hanging the client.
 */

/* ---------------------------------- POMDP ---------------------------------- */

export interface PomdpModel {
  states: string[];
  actions: string[];
  /** transition[action][fromState][toState] */
  transition: Record<string, number[][]>;
  /** observation[action][toState][observationIndex] */
  observation: Record<string, number[][]>;
}

export interface PedagogicalScore {
  action: string;
  expectedInformationGain: number;
  expectedCost: number;
  utility: number;
}

export interface PedagogicalChoice {
  action: string;
  beliefEntropy: number;
  scores: PedagogicalScore[];
}

export function normalizeBelief(belief: readonly number[]): number[] {
  const size = belief.length;
  if (!size) return [];
  const cleaned = belief.map((value) => Math.max(0, Number(value) || 0));
  const total = cleaned.reduce((sum, value) => sum + value, 0);
  if (!(total > 0)) return new Array(size).fill(1 / size);
  return cleaned.map((value) => value / total);
}

export function beliefEntropy(belief: readonly number[]): number {
  const sum = normalizeBelief(belief).reduce(
    (total, probability) => (probability > 0 ? total + probability * Math.log2(probability) : total),
    0,
  );
  return sum === 0 ? 0 : -sum;
}

function predict(model: PomdpModel, belief: readonly number[], action: string): number[] {
  const transition = model.transition[action];
  if (!transition) throw new Error(`Unknown POMDP action: ${action}`);
  const normalized = normalizeBelief(belief);
  const predicted = new Array(model.states.length).fill(0);
  for (let from = 0; from < normalized.length; from += 1) {
    for (let to = 0; to < predicted.length; to += 1) {
      predicted[to] += (transition[from]?.[to] ?? 0) * normalized[from];
    }
  }
  return normalizeBelief(predicted);
}

/** Implements b'(s') = eta O(o|s',a) sum_s T(s'|s,a) b(s). */
export function updateBelief(
  model: PomdpModel,
  belief: readonly number[],
  action: string,
  observationIndex: number,
): number[] {
  const predicted = predict(model, belief, action);
  const observation = model.observation[action];
  if (!observation) throw new Error(`Unknown POMDP action: ${action}`);
  const posterior = predicted.map((probability, state) => probability * (observation[state]?.[observationIndex] ?? 0));
  const mass = posterior.reduce((sum, value) => sum + value, 0);
  if (!(mass > 0)) return predicted;
  return posterior.map((value) => value / mass);
}

/**
 * Expected information gain of an action:
 *   H(b) - sum_o P(o) H(b' | o)
 * Utility subtracts a weighted action cost; ties resolve by action name so a
 * given belief always yields the same recommendation.
 */
export function choosePedagogicalAction(
  model: PomdpModel,
  belief: readonly number[],
  options: { costs?: Record<string, number>; costWeight?: number } = {},
): PedagogicalChoice {
  const costWeight = Math.max(0, Number(options.costWeight ?? 0.25));
  const prior = normalizeBelief(belief);
  const priorEntropy = beliefEntropy(prior);
  const scores: PedagogicalScore[] = model.actions.map((action) => {
    const predicted = predict(model, prior, action);
    const observation = model.observation[action] || [];
    const observationCount = Math.max(0, ...observation.map((row) => row.length));
    let expectedPosteriorEntropy = 0;
    for (let index = 0; index < observationCount; index += 1) {
      const probability = predicted.reduce((sum, p, state) => sum + p * (observation[state]?.[index] ?? 0), 0);
      if (!(probability > 0)) continue;
      expectedPosteriorEntropy += probability * beliefEntropy(updateBelief(model, prior, action, index));
    }
    const expectedInformationGain = Math.max(0, priorEntropy - expectedPosteriorEntropy);
    const expectedCost = Math.max(0, Number(options.costs?.[action] ?? 1));
    return {
      action,
      expectedInformationGain: Number(expectedInformationGain.toFixed(6)),
      expectedCost,
      utility: Number((expectedInformationGain - costWeight * expectedCost).toFixed(6)),
    };
  });
  const ranked = [...scores].sort((left, right) => right.utility - left.utility || left.action.localeCompare(right.action));
  return { action: ranked[0]?.action || '', beliefEntropy: Number(priorEntropy.toFixed(6)), scores: ranked };
}

/* --------------------------------- knapsack --------------------------------- */

export interface KnapsackItem {
  id: string;
  /** Information value at the current ability estimate. */
  value: number;
  timeMinutes: number;
  category?: string;
}

export interface KnapsackConstraints {
  maxTimeMinutes: number;
  /** Exact per-category item counts, e.g. { mcq: 10, long: 3 }. */
  categoryTargets?: Record<string, number>;
  /** Hard cap on explored DP states before the deterministic beam kicks in. */
  maxStates?: number;
  beamWidth?: number;
}

export interface KnapsackSolution {
  selectedIds: string[];
  totalValue: number;
  totalTime: number;
  categoryCounts: Record<string, number>;
  feasible: boolean;
  exact: boolean;
  shortfall: Record<string, number>;
}

const MAX_MINUTES = 1440;

function encodeCounts(counts: readonly number[], radices: readonly number[]): number {
  let code = 0;
  for (let index = 0; index < counts.length; index += 1) code = code * radices[index] + counts[index];
  return code;
}

function decodeCounts(code: number, radices: readonly number[]): number[] {
  const counts = new Array(radices.length).fill(0);
  for (let index = radices.length - 1; index >= 0; index -= 1) {
    counts[index] = code % radices[index];
    code = Math.floor(code / radices[index]);
  }
  return counts;
}

/**
 * Exact 0-1 DP over (integer minutes x blueprint counts). Each layer keeps a
 * value table plus a take/leave decision table for backtracking.
 */
export function solveKnapsack(items: readonly KnapsackItem[], constraints: KnapsackConstraints): KnapsackSolution {
  const capacity = Math.max(0, Math.min(MAX_MINUTES, Math.trunc(Number(constraints.maxTimeMinutes) || 0)));
  const targets = constraints.categoryTargets || {};
  const categories = Object.keys(targets).sort();
  const radices = categories.map((category) => Math.max(1, Math.trunc(Number(targets[category]) || 0) + 1));
  const countSpace = radices.reduce((product, radix) => product * radix, 1);
  const stateCount = (capacity + 1) * countSpace;
  const maxStates = Math.max(1000, Math.trunc(Number(constraints.maxStates) || 250_000));
  const beamWidth = Math.max(8, Math.trunc(Number(constraints.beamWidth) || 512));
  const exact = stateCount <= maxStates;

  const clean = items.map((item) => ({
    id: String(item.id),
    value: Number(item.value) || 0,
    time: Math.max(0, Math.min(capacity, Math.round(Number(item.timeMinutes) || 0))),
    category: item.category && categories.includes(item.category) ? item.category : '',
  }));

  let values = new Map<number, number>([[0, 0]]);
  const decisions: Array<Map<number, number>> = [];

  for (const item of clean) {
    const next = new Map(values);
    const decision = new Map<number, number>();
    const categoryIndex = item.category ? categories.indexOf(item.category) : -1;
    const stride = categoryIndex >= 0 ? radices.slice(categoryIndex + 1).reduce((product, radix) => product * radix, 1) : 0;
    for (const [state, value] of values) {
      const minutes = Math.floor(state / countSpace);
      const rest = state % countSpace;
      const count = categoryIndex >= 0 ? Math.floor(rest / stride) % radices[categoryIndex] : 0;
      if (minutes + item.time > capacity) continue;
      if (categoryIndex >= 0 && count + 1 >= radices[categoryIndex]) continue;
      const nextState = (minutes + item.time) * countSpace + rest + (categoryIndex >= 0 ? stride : 0);
      const candidate = value + item.value;
      const current = next.get(nextState);
      if (current === undefined || candidate > current + 1e-12) {
        next.set(nextState, candidate);
        decision.set(nextState, state);
      }
    }
    decisions.push(decision);
    values = next;
    if (!exact && values.size > beamWidth) {
      const kept = [...values.entries()]
        .sort((left, right) => right[1] - left[1] || left[0] - right[0])
        .slice(0, beamWidth);
      values = new Map(kept);
    }
  }

  const targetCode = encodeCounts(categories.map((category) => Math.trunc(Number(targets[category]) || 0)), radices);
  let bestState = -1;
  let bestValue = -Infinity;
  for (const [state, value] of values) {
    const counts = decodeCounts(state % countSpace, radices);
    const meetsTargets = categories.every((_, index) => counts[index] === Math.trunc(Number(targets[categories[index]]) || 0));
    if (categories.length && !meetsTargets) continue;
    if (value > bestValue + 1e-12) {
      bestValue = value;
      bestState = state;
    }
  }
  const feasible = bestState >= 0;
  if (!feasible) {
    for (const [state, value] of values) {
      if (value > bestValue + 1e-12) {
        bestValue = value;
        bestState = state;
      }
    }
  }

  const selected: number[] = [];
  let state = bestState;
  for (let index = decisions.length - 1; index >= 0 && state >= 0; index -= 1) {
    const previous = decisions[index].get(state);
    if (previous !== undefined) {
      selected.push(index);
      state = previous;
    }
  }
  selected.reverse();

  const categoryCounts: Record<string, number> = Object.fromEntries(categories.map((category) => [category, 0]));
  let totalTime = 0;
  let totalValue = 0;
  for (const index of selected) {
    totalTime += clean[index].time;
    totalValue += clean[index].value;
    if (clean[index].category) categoryCounts[clean[index].category] += 1;
  }
  const shortfall: Record<string, number> = {};
  for (const category of categories) {
    const gap = Math.trunc(Number(targets[category]) || 0) - categoryCounts[category];
    if (gap !== 0) shortfall[category] = gap;
  }
  return {
    selectedIds: selected.map((index) => clean[index].id),
    totalValue: Number(totalValue.toFixed(6)),
    totalTime,
    categoryCounts,
    feasible,
    exact,
    shortfall,
  };
}
