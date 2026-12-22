/**
 * Strict marks-awareness engine.
 *
 * One tree describes the paper (section -> question -> sub-part). Every node
 * carries an exact integer mark tariff; the engine tracks the live budget,
 * validates that a parent's tariff equals its children, maps each mark to a
 * markscheme step (M1/A1/R1/AG/B1) and estimates working time from the board's
 * pacing profile.
 */

export interface MarkNode {
  id: string;
  label?: string;
  marks: number;
  children?: MarkNode[];
  bloom?: string;
  criterion?: string;
}

export interface FlatMarkNode {
  id: string;
  label: string;
  marks: number;
  depth: number;
  path: string[];
  parentId: string | null;
  isLeaf: boolean;
  cumulativeMarks: number;
  remainingMarks: number;
  criterion?: string;
}

export interface MarkBudgetSummary {
  total: number;
  allocated: number;
  remaining: number;
  overAllocated: boolean;
  leafCount: number;
  maxDepth: number;
}

export interface MarkTreeIssue {
  severity: 'error' | 'warning';
  code: string;
  message: string;
  nodeId?: string;
}

export type MarkSchemeCode = 'M1' | 'A1' | 'R1' | 'AG' | 'B1' | 'C1';

export interface MarkSchemeStep {
  code: MarkSchemeCode;
  marks: number;
  description: string;
  questionId?: string;
}

export interface MarkschemePlan {
  questionId: string;
  marks: number;
  steps: MarkSchemeStep[];
}

export interface MarkschemeAudit {
  ok: boolean;
  stepTotal: number;
  expected: number;
  issues: string[];
  byCode: Record<string, number>;
}

export interface PacingProfile {
  board: string;
  minutesPerMark: number;
  readingMinutes?: number;
}

export const PACING_PROFILES: Record<string, PacingProfile> = {
  'IB AA HL': { board: 'IB AA HL', minutesPerMark: 1.5, readingMinutes: 5 },
  'IB AA SL': { board: 'IB AA SL', minutesPerMark: 1.6, readingMinutes: 5 },
  'JEE Advanced': { board: 'JEE Advanced', minutesPerMark: 3, readingMinutes: 3 },
  'AP Calculus BC': { board: 'AP Calculus BC', minutesPerMark: 1.7, readingMinutes: 4 },
  'AP Statistics': { board: 'AP Statistics', minutesPerMark: 1.8, readingMinutes: 4 },
  'A-Level Further Maths': { board: 'A-Level Further Maths', minutesPerMark: 1.8, readingMinutes: 5 },
  Olympiad: { board: 'Olympiad', minutesPerMark: 4, readingMinutes: 2 },
};

export const MARK_SCHEME_CODES: MarkSchemeCode[] = ['M1', 'A1', 'R1', 'AG', 'B1', 'C1'];

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

export function marksOf(node: MarkNode): number {
  const value = Number(node.marks);
  return Number.isFinite(value) ? Math.max(0, Math.round(value)) : 0;
}

export function childMarkTotal(node: MarkNode): number {
  return (node.children ?? []).reduce((sum, child) => sum + marksOf(child), 0);
}

export function markBudget(nodes: MarkNode[]): MarkBudgetSummary {
  const leaves: MarkNode[] = [];
  let maxDepth = 0;
  const walk = (node: MarkNode, depth: number) => {
    maxDepth = Math.max(maxDepth, depth);
    if (!node.children?.length) leaves.push(node);
    else node.children.forEach((child) => walk(child, depth + 1));
  };
  nodes.forEach((node) => walk(node, 1));
  const allocated = leaves.reduce((sum, leaf) => sum + marksOf(leaf), 0);
  const total = nodes.reduce((sum, node) => sum + marksOf(node), 0);
  return {
    total,
    allocated,
    remaining: total - allocated,
    overAllocated: allocated > total,
    leafCount: leaves.length,
    maxDepth,
  };
}

export function flattenMarkTree(nodes: MarkNode[]): FlatMarkNode[] {
  const flat: FlatMarkNode[] = [];
  const walk = (node: MarkNode, depth: number, path: string[], parentId: string | null) => {
    const running = flat.length ? flat[flat.length - 1].cumulativeMarks : 0;
    const isLeaf = !node.children?.length;
    const entry: FlatMarkNode = {
      id: node.id,
      label: node.label || node.id,
      marks: marksOf(node),
      depth,
      path: [...path, node.id],
      parentId,
      isLeaf,
      cumulativeMarks: running + (isLeaf ? marksOf(node) : 0),
      remainingMarks: 0,
      criterion: node.criterion,
    };
    flat.push(entry);
    node.children?.forEach((child) => walk(child, depth + 1, [...path, node.id], node.id));
  };
  nodes.forEach((node) => walk(node, 1, [], null));
  const totalLeaves = flat.filter((entry) => entry.isLeaf).reduce((sum, entry) => sum + entry.marks, 0);
  return flat.map((entry) => ({
    ...entry,
    remainingMarks: entry.isLeaf ? totalLeaves - entry.cumulativeMarks : totalLeaves,
  }));
}

export function validateMarkTree(nodes: MarkNode[], expectedTotal?: number): MarkTreeIssue[] {
  const issues: MarkTreeIssue[] = [];
  const seen = new Set<string>();
  const walk = (node: MarkNode, depth: number) => {
    if (seen.has(node.id)) {
      issues.push({ severity: 'error', code: 'duplicate-id', message: `Duplicate node id "${node.id}".`, nodeId: node.id });
    }
    seen.add(node.id);
    const marks = marksOf(node);
    if (!Number.isFinite(Number(node.marks)) || Number(node.marks) < 0) {
      issues.push({ severity: 'error', code: 'invalid-marks', message: `"${node.id}" has invalid marks.`, nodeId: node.id });
    }
    if (node.children?.length) {
      const children = childMarkTotal(node);
      if (marks > 0 && children > 0 && marks !== children) {
        issues.push({
          severity: 'error',
          code: 'parent-child-mismatch',
          message: `"${node.id}" carries ${marks} marks but its children total ${children}.`,
          nodeId: node.id,
        });
      }
      if (marks === 0 && children === 0) {
        issues.push({
          severity: 'warning',
          code: 'empty-branch',
          message: `"${node.id}" has no marks anywhere in its branch.`,
          nodeId: node.id,
        });
      }
      if (depth >= 6) {
        issues.push({
          severity: 'warning',
          code: 'deep-nesting',
          message: `"${node.id}" is nested ${depth} levels deep; students may lose the sub-part trail.`,
          nodeId: node.id,
        });
      }
      node.children.forEach((child) => walk(child, depth + 1));
    } else if (marks === 0) {
      issues.push({ severity: 'warning', code: 'zero-mark-leaf', message: `"${node.id}" is a leaf worth 0 marks.`, nodeId: node.id });
    }
  };
  nodes.forEach((node) => walk(node, 1));
  const summary = markBudget(nodes);
  if (expectedTotal != null && summary.allocated !== expectedTotal) {
    issues.push({
      severity: 'error',
      code: 'total-mismatch',
      message: `The paper allocates ${summary.allocated} marks but the blueprint expects ${expectedTotal}.`,
    });
  }
  return issues;
}

export function pacingForBoard(board: string): PacingProfile {
  const direct = PACING_PROFILES[board];
  if (direct) return direct;
  const key = Object.keys(PACING_PROFILES).find((entry) => entry.toLowerCase() === board.toLowerCase());
  return key ? PACING_PROFILES[key] : { board: board || 'General', minutesPerMark: 2, readingMinutes: 3 };
}

export function estimateWorkingMinutes(
  marks: number,
  board: string,
  options: { includeReading?: boolean } = {},
): number {
  const profile = pacingForBoard(board);
  const total = Math.max(0, marks) * profile.minutesPerMark + (options.includeReading ? profile.readingMinutes ?? 0 : 0);
  return Math.round(total * 10) / 10;
}

export function markschemeAudit(plan: MarkschemePlan): MarkschemeAudit {
  const issues: string[] = [];
  const byCode: Record<string, number> = {};
  let stepTotal = 0;
  plan.steps.forEach((step, index) => {
    const code = String(step.code) as MarkSchemeCode;
    if (!MARK_SCHEME_CODES.includes(code)) {
      issues.push(`Step ${index + 1} uses unknown code "${step.code}".`);
    }
    const marks = Math.max(0, Math.round(Number(step.marks) || 0));
    if (marks === 0) issues.push(`Step ${index + 1} (${step.code}) awards zero marks.`);
    if (!String(step.description || '').trim()) issues.push(`Step ${index + 1} (${step.code}) has no description.`);
    stepTotal += marks;
    byCode[code] = (byCode[code] ?? 0) + marks;
  });
  const agIndices = plan.steps.map((step, index) => (step.code === 'AG' ? index : -1)).filter((index) => index >= 0);
  if (agIndices.length > 1) issues.push('AG (answer given) may appear at most once.');
  if (agIndices.some((index) => index !== plan.steps.length - 1)) {
    issues.push('AG (answer given) must be the final step.');
  }
  if (stepTotal !== plan.marks) {
    issues.push(`The markscheme totals ${stepTotal} marks but the question is worth ${plan.marks}.`);
  }
  return {
    ok: issues.length === 0,
    stepTotal,
    expected: plan.marks,
    issues,
    byCode,
  };
}

export interface DifficultyCalibration {
  band: 'recall' | 'application' | 'analysis' | 'extended';
  recommendedSteps: number;
  wordEnvelope: [number, number];
  warning?: string;
}

const DIFFICULTY_BY_MARKS: Array<{ max: number; band: DifficultyCalibration['band']; steps: number; words: [number, number] }> = [
  { max: 1, band: 'recall', steps: 1, words: [0, 40] },
  { max: 2, band: 'recall', steps: 2, words: [20, 90] },
  { max: 3, band: 'application', steps: 3, words: [50, 160] },
  { max: 4, band: 'analysis', steps: 4, words: [80, 240] },
  { max: 6, band: 'analysis', steps: 6, words: [140, 400] },
  { max: 10, band: 'extended', steps: 8, words: [260, 700] },
  { max: Number.POSITIVE_INFINITY, band: 'extended', steps: 10, words: [400, 1_200] },
];

export function calibrateDifficultyToMarks(marks: number, bloom?: string): DifficultyCalibration {
  const tariff = Math.max(0, Math.round(marks));
  const match = DIFFICULTY_BY_MARKS.find((entry) => tariff <= entry.max) ?? DIFFICULTY_BY_MARKS[DIFFICULTY_BY_MARKS.length - 1];
  const level = String(bloom ?? '').toLowerCase();
  let warning: string | undefined;
  if (tariff <= 1 && /(evaluat|synthes|design|justify|prove)/.test(level)) {
    warning = `A ${tariff}-mark item tagged "${bloom}" usually needs more marks for the demanded reasoning.`;
  }
  if (tariff >= 6 && /(identify|state|recall|define|list)/.test(level)) {
    warning = `A ${tariff}-mark item tagged "${bloom}" risks being six trivial points; raise the cognitive demand or lower the tariff.`;
  }
  return {
    band: match.band,
    recommendedSteps: Math.max(1, Math.min(match.steps, Math.max(1, tariff))),
    wordEnvelope: match.words,
    warning,
  };
}

export interface CriterionBalance {
  criterion: string;
  target: number;
  allocated: number;
  gap: number;
  share: number;
}

export function balanceByCriterion(
  nodes: MarkNode[],
  targets: Record<string, number>,
): { total: number; rows: CriterionBalance[]; balanced: boolean } {
  const leaves = flattenMarkTree(nodes).filter((entry) => entry.isLeaf);
  const allocated = new Map<string, number>();
  for (const leaf of leaves) {
    const key = leaf.criterion || 'uncategorized';
    allocated.set(key, (allocated.get(key) ?? 0) + leaf.marks);
  }
  const total = leaves.reduce((sum, leaf) => sum + leaf.marks, 0);
  const criteria = new Set([...Object.keys(targets), ...allocated.keys()]);
  const rows = [...criteria].map((criterion) => {
    const target = Math.max(0, Number(targets[criterion]) || 0);
    const value = allocated.get(criterion) ?? 0;
    return {
      criterion,
      target,
      allocated: value,
      gap: target - value,
      share: total ? Math.round((value / total) * 1000) / 10 : 0,
    };
  });
  return { total, rows, balanced: rows.every((row) => row.gap === 0) };
}

export function rebalanceToTotal(nodes: MarkNode[], targetTotal: number): MarkNode[] {
  const leaves = flattenMarkTree(nodes).filter((entry) => entry.isLeaf);
  const current = leaves.reduce((sum, leaf) => sum + leaf.marks, 0);
  if (!leaves.length || current === targetTotal) return nodes;
  const target = Math.max(0, Math.round(targetTotal));
  const weights = leaves.map((leaf) => Math.max(1, leaf.marks));
  const weightTotal = weights.reduce((sum, weight) => sum + weight, 0);
  const raw = weights.map((weight) => (weight / weightTotal) * target);
  const floors = raw.map((value) => Math.floor(value));
  let remainder = target - floors.reduce((sum, value) => sum + value, 0);
  const order = raw
    .map((value, index) => ({ index, fraction: value - floors[index] }))
    .sort((left, right) => right.fraction - left.fraction || left.index - right.index);
  const nextMarks = [...floors];
  for (let index = 0; index < order.length && remainder > 0; index += 1, remainder -= 1) {
    nextMarks[order[index].index] += 1;
  }
  const byId = new Map(leaves.map((leaf, index) => [leaf.id, nextMarks[index]]));
  const rebuild = (node: MarkNode): MarkNode => {
    if (node.children?.length) {
      const children = node.children.map(rebuild);
      const childTotal = children.reduce((sum, child) => sum + marksOf(child), 0);
      return { ...node, marks: marksOf(node) > 0 ? childTotal : marksOf(node), children };
    }
    return { ...node, marks: byId.get(node.id) ?? marksOf(node) };
  };
  return nodes.map(rebuild);
}

export function markSchemeCoverage(plan: MarkschemePlan): number {
  if (plan.marks <= 0) return 0;
  const mapped = plan.steps.reduce((sum, step) => sum + Math.max(0, Math.round(Number(step.marks) || 0)), 0);
  return clamp(mapped / plan.marks, 0, 1);
}
