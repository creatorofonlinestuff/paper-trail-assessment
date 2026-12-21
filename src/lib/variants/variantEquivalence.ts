/**
 * Psychometric equivalence for "Create Custom Variant".
 *
 * A variant must be a *different* question with the *same* measurement
 * properties, not a paraphrase and not a harder paper. Each generated item is
 * calibrated from its observable metadata (marks, Bloom level, response type,
 * command term) and compared with its source item:
 *
 * - |a_variant - a_original| <= 0.15 (discrimination)
 * - |b_variant - b_original| <= 0.20 (difficulty)
 * - c identical (same guessing baseline / option count)
 * - Test Characteristic Curve within +/- 2% of total marks for theta in [-3, 3]
 * - n-gram cosine similarity below the clone ceiling
 * - a diagram must repeat the numeric values its question states
 *
 * The calibration is a deterministic proxy used because generated papers do
 * not yet carry fitted IRT parameters; swapping in fitted values later only
 * changes `calibrateVariantItem`.
 */

import { BLOOM_ORDER, normalizeBloomLevel, type BloomLevel } from '../math/subjectAdaptivity.ts';
import { prob3Pl } from '../math/adaptiveEngine.ts';
import { extractQuantities } from '../stimuli/contextLock.ts';

export interface VariantQuestionLike {
  label?: string;
  prompt: string;
  marks: number;
  bloomLevel?: string;
  questionType?: string;
  options?: string[];
  answerKey?: string;
  needsDiagram?: boolean;
  diagramTopic?: string;
  imagePrompt?: string;
}

export interface CalibratedItem {
  a: number;
  b: number;
  c: number;
}

export interface VariantPairReport {
  index: number;
  originalLabel: string;
  variantLabel: string;
  marksMatch: boolean;
  bloomMatch: boolean;
  discriminationGap: number;
  difficultyGap: number;
  guessingGap: number;
  similarity: number;
  jaccard: number;
  clone: boolean;
  issues: string[];
}

export interface TccPoint {
  theta: number;
  original: number;
  variant: number;
  delta: number;
  tolerance: number;
  withinTolerance: boolean;
}

export interface VariantEquivalenceReport {
  ok: boolean;
  pairs: VariantPairReport[];
  tcc: TccPoint[];
  maxTccDelta: number;
  totalMarksMatch: boolean;
  cloneCount: number;
  meanSimilarity: number;
  issues: string[];
}

export interface VariantEquivalenceOptions {
  maxDiscriminationGap?: number;
  maxDifficultyGap?: number;
  maxGuessingGap?: number;
  maxTccDeltaRatio?: number;
  maxSimilarity?: number;
  thetaGrid?: number[];
  allowCountChange?: boolean;
}

export const VARIANT_DEFAULTS = {
  maxDiscriminationGap: 0.15,
  maxDifficultyGap: 0.2,
  maxGuessingGap: 1e-6,
  maxTccDeltaRatio: 0.02,
  maxSimilarity: 0.85,
  thetaGrid: [-3, -2, -1, 0, 1, 2, 3],
} as const;

function round(value: number, digits = 4): number {
  return Number((Number.isFinite(value) ? value : 0).toFixed(digits));
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Number.isFinite(value) ? value : min));
}

function inferBloom(prompt: string): BloomLevel {
  const text = String(prompt || '').toLowerCase();
  if (/\b(create|design|compose|formulate|construct)\b/.test(text)) return 'create';
  if (/\b(evaluate|justify|critique|assess|discuss)\b/.test(text)) return 'evaluate';
  if (/\b(analy[sz]e|compare|contrast|derive|examine)\b/.test(text)) return 'analyze';
  if (/\b(calculate|solve|apply|work out|compute|determine)\b/.test(text)) return 'apply';
  if (/\b(explain|describe|outline|summari[sz]e|interpret)\b/.test(text)) return 'understand';
  return 'remember';
}

export function calibrateVariantItem(question: VariantQuestionLike): CalibratedItem {
  const prompt = String(question.prompt || '').toLowerCase();
  const bloom = normalizeBloomLevel(String(question.bloomLevel || '')) ?? inferBloom(prompt);
  const bloomIndex = Math.max(0, BLOOM_ORDER.indexOf(bloom));
  const marks = clamp(Number(question.marks) || 1, 0.5, 40);
  const type = String(question.questionType || 'long').toLowerCase();
  const baseA = /multiple_choice|mcq/.test(type) ? 0.9 : /proof/.test(type) ? 1.5 : 1.25;
  const a = clamp(baseA * (0.75 + bloomIndex * 0.12) * (1 + Math.min(0.3, marks / 40)), 0.4, 2.5);
  const commandShift = /\b(evaluate|justify|discuss|critique|assess)\b/.test(prompt)
    ? 0.45
    : /\b(state|define|identify|list|name)\b/.test(prompt)
      ? -0.55
      : 0;
  const b = clamp((bloomIndex - 2.5) * 0.35 + (marks - 3) * 0.08 + commandShift, -3, 3);
  const optionCount = Math.max(0, question.options?.length || (/multiple_choice|mcq/.test(type) ? 4 : 0));
  const c = optionCount ? clamp(1 / Math.max(2, optionCount), 0, 0.25) : 0;
  return { a: round(a), b: round(b), c: round(c) };
}

/** Expected total score at theta for a calibrated item set. */
export function tccExpectedScore(items: readonly CalibratedItem[], theta: number): number {
  return items.reduce((sum, item) => sum + prob3Pl(theta, item), 0);
}

function tokenize(text: string): string[] {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
}

function ngramCounts(text: string, n: number): Map<string, number> {
  const tokens = tokenize(text);
  const counts = new Map<string, number>();
  for (let index = 0; index + n <= tokens.length; index += 1) {
    const gram = tokens.slice(index, index + n).join(' ');
    counts.set(gram, (counts.get(gram) || 0) + 1);
  }
  if (!counts.size && tokens.length) counts.set(tokens.join(' '), 1);
  return counts;
}

export function ngramSimilarity(
  left: string,
  right: string,
  n = 3,
): { cosine: number; jaccard: number } {
  const a = ngramCounts(left, n);
  const b = ngramCounts(right, n);
  if (!a.size || !b.size) return { cosine: 0, jaccard: 0 };
  let dot = 0;
  let normA = 0;
  let normB = 0;
  let intersection = 0;
  for (const [gram, count] of a) {
    normA += count * count;
    const other = b.get(gram) || 0;
    if (other > 0) {
      intersection += 1;
      dot += count * other;
    }
  }
  for (const count of b.values()) normB += count * count;
  const union = new Set([...a.keys(), ...b.keys()]).size;
  return {
    cosine: round(dot / Math.max(1e-12, Math.sqrt(normA) * Math.sqrt(normB))),
    jaccard: round(intersection / Math.max(1, union)),
  };
}

function numericTokens(text: string): number[] {
  return [...String(text || '').matchAll(/-?\d+(?:\.\d+)?/g)].map((match) => Number(match[0]));
}

function diagramIssues(question: VariantQuestionLike): string[] {
  if (!question.needsDiagram || !String(question.imagePrompt || '').trim()) return [];
  const promptNumbers = extractQuantities(question.prompt).map((entry) => entry.value);
  if (!promptNumbers.length) return [];
  const drawn = numericTokens(`${question.imagePrompt} ${question.diagramTopic || ''}`);
  const missing = promptNumbers.filter((value) => !drawn.some((candidate) => Math.abs(candidate - value) < 1e-9));
  return missing.length
    ? [`The diagram does not repeat the stated value(s): ${missing.join(', ')}.`]
    : [];
}

/**
 * Compares a variant against its source paper.
 * `ok` is true only when every pair passes all gates and the TCC stays inside
 * the tolerance across the whole ability grid.
 */
export function validateVariantEquivalence(
  original: readonly VariantQuestionLike[],
  variant: readonly VariantQuestionLike[],
  options: VariantEquivalenceOptions = {},
): VariantEquivalenceReport {
  const config = { ...VARIANT_DEFAULTS, ...options };
  const issues: string[] = [];
  const sources = original.filter((question) => String(question?.prompt || '').trim());
  const generated = variant.filter((question) => String(question?.prompt || '').trim());
  const originalItems = sources.map(calibrateVariantItem);
  const variantItems = generated.map(calibrateVariantItem);
  const originalMarks = sources.reduce((sum, question) => sum + (Number(question.marks) || 0), 0);
  const variantMarks = generated.reduce((sum, question) => sum + (Number(question.marks) || 0), 0);

  if (sources.length !== generated.length && !config.allowCountChange) {
    issues.push(`Question count changed from ${sources.length} to ${generated.length}.`);
  }
  const totalMarksMatch = Math.abs(variantMarks - originalMarks) <= config.maxTccDeltaRatio * Math.max(1, originalMarks);
  if (!totalMarksMatch) {
    issues.push(`Total marks drifted from ${originalMarks} to ${variantMarks} (over 2%).`);
  }

  const pairs: VariantPairReport[] = [];
  for (let index = 0; index < Math.min(sources.length, generated.length); index += 1) {
    const source = sources[index];
    const candidate = generated[index];
    const left = originalItems[index];
    const right = variantItems[index];
    const pairIssues: string[] = [];
    const marksMatch = Math.abs((Number(source.marks) || 0) - (Number(candidate.marks) || 0)) < 0.01;
    if (!marksMatch) pairIssues.push(`Marks changed from ${source.marks} to ${candidate.marks}.`);
    const sourceBloom = normalizeBloomLevel(String(source.bloomLevel || '')) ?? inferBloom(source.prompt);
    const candidateBloom = normalizeBloomLevel(String(candidate.bloomLevel || '')) ?? inferBloom(candidate.prompt);
    const bloomMatch = sourceBloom === candidateBloom;
    if (!bloomMatch) pairIssues.push(`Bloom depth moved from ${sourceBloom} to ${candidateBloom}.`);
    const discriminationGap = round(Math.abs(left.a - right.a));
    if (discriminationGap > config.maxDiscriminationGap) {
      pairIssues.push(`Discrimination drifted by ${discriminationGap} (max ${config.maxDiscriminationGap}).`);
    }
    const difficultyGap = round(Math.abs(left.b - right.b));
    if (difficultyGap > config.maxDifficultyGap) {
      pairIssues.push(`Difficulty drifted by ${difficultyGap} (max ${config.maxDifficultyGap}).`);
    }
    const guessingGap = round(Math.abs(left.c - right.c), 6);
    if (guessingGap > config.maxGuessingGap) {
      pairIssues.push(`Guessing baseline changed by ${guessingGap}.`);
    }
    const similarity = ngramSimilarity(source.prompt, candidate.prompt);
    const clone = similarity.cosine > config.maxSimilarity;
    if (clone) pairIssues.push(`Too similar to the original (cosine ${similarity.cosine}).`);
    pairIssues.push(...diagramIssues(candidate));
    pairs.push({
      index,
      originalLabel: String(source.label || ''),
      variantLabel: String(candidate.label || ''),
      marksMatch,
      bloomMatch,
      discriminationGap,
      difficultyGap,
      guessingGap,
      similarity: similarity.cosine,
      jaccard: similarity.jaccard,
      clone,
      issues: pairIssues,
    });
  }

  const tolerance = config.maxTccDeltaRatio * Math.max(1, originalMarks);
  const tcc: TccPoint[] = (config.thetaGrid || VARIANT_DEFAULTS.thetaGrid).map((theta) => {
    const originalScore = tccExpectedScore(originalItems, theta);
    const variantScore = tccExpectedScore(variantItems, theta);
    const delta = round(variantScore - originalScore);
    return {
      theta,
      original: round(originalScore),
      variant: round(variantScore),
      delta,
      tolerance: round(tolerance),
      withinTolerance: Math.abs(delta) <= tolerance,
    };
  });
  const maxTccDelta = tcc.reduce((max, point) => Math.max(max, Math.abs(point.delta)), 0);
  if (tcc.some((point) => !point.withinTolerance)) {
    issues.push(`The TCC drifted by up to ${maxTccDelta} marks (tolerance ${round(tolerance)}).`);
  }
  for (const pair of pairs) {
    for (const pairIssue of pair.issues) issues.push(`Q${pair.index + 1}: ${pairIssue}`);
  }

  return {
    ok: issues.length === 0 && tcc.every((point) => point.withinTolerance),
    pairs,
    tcc,
    maxTccDelta,
    totalMarksMatch,
    cloneCount: pairs.filter((pair) => pair.clone).length,
    meanSimilarity: pairs.length ? round(pairs.reduce((sum, pair) => sum + pair.similarity, 0) / pairs.length) : 0,
    issues,
  };
}

export function variantAuditSummary(report: VariantEquivalenceReport): string {
  if (report.ok) {
    return `Rigor matched: TCC max drift ${report.maxTccDelta}, mean similarity ${report.meanSimilarity}.`;
  }
  return `${report.issues.length} issue(s): ${report.issues.slice(0, 3).join(' ')}`;
}
