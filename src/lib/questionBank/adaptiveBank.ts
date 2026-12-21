/**
 * Mark-aware adaptive question bank priors.
 *
 * Every approved exemplar is one Dirichlet-Multinomial observation over four
 * categorical dimensions (topic, difficulty, command term, marks). Updates are
 * immutable, sampling uses add-one smoothing so unseen buckets stay reachable,
 * and serialization is bounded so a drifted payload can never bloat memory.
 */

import { normalizeCommandTerm } from '../markBudgetValidator.ts';
import { fnv1a64 } from '../math/pcg64.ts';

export interface BankPrior {
  topics: Record<string, number>;
  difficulties: Record<string, number>;
  commandTerms: Record<string, number>;
  marks: Record<string, number>;
  total: number;
}

export interface BankExemplar {
  id: string;
  topic: string;
  difficulty: number;
  commandTerm: string;
  marks: number;
  approved: boolean;
}

const MAX_BUCKET_KEYS = 400;
const MAX_KEY_LENGTH = 80;
const MAX_COUNT = 1_000_000_000;
const MAX_SERIALIZED_CHARS = 200_000;

const DEFAULT_TOPIC = 'general';
const DEFAULT_DIFFICULTY = 3;
const DEFAULT_COMMAND_TERM = 'explain';
const DEFAULT_MARKS = 4;

function clampCount(value: unknown): number {
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0) return 0;
  return Math.min(MAX_COUNT, number);
}

function boundedText(value: unknown, max = MAX_KEY_LENGTH): string {
  const text = typeof value === 'string' ? value : value == null ? '' : String(value);
  return text.replace(/\s+/g, ' ').trim().slice(0, max);
}

function topicKey(value: unknown): string {
  return boundedText(value).toLowerCase() || DEFAULT_TOPIC;
}

function commandKey(value: unknown): string {
  return normalizeCommandTerm(boundedText(value, 40)).slice(0, 40) || DEFAULT_COMMAND_TERM;
}

function difficultyKey(value: unknown): string {
  const number = Number(value);
  const bounded = Number.isFinite(number) ? Math.max(0, Math.min(10, number)) : DEFAULT_DIFFICULTY;
  return bounded.toFixed(1);
}

function marksKey(value: unknown): string {
  const number = Math.round(Number(value));
  const bounded = Number.isFinite(number) ? Math.max(1, Math.min(20, number)) : DEFAULT_MARKS;
  return String(bounded);
}

function compareKeys(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function sortedEntries(record: Record<string, number> | undefined): Array<[string, number]> {
  return Object.entries(record || {}).sort(([left], [right]) => compareKeys(left, right));
}

function copyRecord(record: Record<string, number> | undefined): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [key, value] of sortedEntries(record).slice(0, MAX_BUCKET_KEYS)) {
    const bounded = boundedText(key);
    if (!bounded) continue;
    out[bounded] = clampCount(value);
  }
  return out;
}

function addBucket(record: Record<string, number>, key: string, weight: number): void {
  if (Object.prototype.hasOwnProperty.call(record, key)) {
    record[key] = clampCount(record[key] + weight);
    return;
  }
  if (Object.keys(record).length >= MAX_BUCKET_KEYS) return;
  record[key] = clampCount(weight);
}

export function emptyBankPrior(): BankPrior {
  return { topics: {}, difficulties: {}, commandTerms: {}, marks: {}, total: 0 };
}

function clonePrior(prior: BankPrior): BankPrior {
  return {
    topics: copyRecord(prior?.topics),
    difficulties: copyRecord(prior?.difficulties),
    commandTerms: copyRecord(prior?.commandTerms),
    marks: copyRecord(prior?.marks),
    total: clampCount(prior?.total),
  };
}

/** Dirichlet-Multinomial posterior update; unapproved exemplars are ignored. */
export function updateBankPrior(prior: BankPrior, exemplar: BankExemplar, weight = 1): BankPrior {
  const next = clonePrior(prior ?? emptyBankPrior());
  if (!exemplar || exemplar.approved !== true) return next;
  const rawWeight = Number(weight);
  const effective = Number.isFinite(rawWeight) ? Math.max(0, Math.min(MAX_COUNT, rawWeight)) : 1;
  if (effective === 0) return next;
  addBucket(next.topics, topicKey(exemplar.topic), effective);
  addBucket(next.difficulties, difficultyKey(exemplar.difficulty), effective);
  addBucket(next.commandTerms, commandKey(exemplar.commandTerm), effective);
  addBucket(next.marks, marksKey(exemplar.marks), effective);
  next.total = clampCount(next.total + effective);
  return next;
}

export function bankPriorFromExemplars(exemplars: BankExemplar[]): BankPrior {
  let prior = emptyBankPrior();
  for (const exemplar of exemplars || []) prior = updateBankPrior(prior, exemplar);
  return prior;
}

function sampleBucket(record: Record<string, number>, rng: () => number, fallback: string): string {
  const entries = sortedEntries(record);
  if (!entries.length) return fallback;
  const weights = entries.map(([, value]) => clampCount(value) + 1);
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  const draw = Number(rng());
  const roll = (Number.isFinite(draw) ? Math.min(1 - Number.EPSILON, Math.max(0, draw)) : 0) * total;
  let cumulative = 0;
  for (let index = 0; index < entries.length; index += 1) {
    cumulative += weights[index];
    if (roll < cumulative) return entries[index][0];
  }
  return entries[entries.length - 1][0];
}

/** Samples one target per dimension from the smoothed posterior; deterministic for a given rng. */
export function sampleBankTarget(
  prior: BankPrior,
  rng: () => number,
): { topic: string; difficulty: number; commandTerm: string; marks: number } {
  const safe = prior ?? emptyBankPrior();
  const topic = sampleBucket(safe.topics, rng, DEFAULT_TOPIC);
  const difficulty = Number(sampleBucket(safe.difficulties, rng, DEFAULT_DIFFICULTY.toFixed(1)));
  const commandTerm = sampleBucket(safe.commandTerms, rng, DEFAULT_COMMAND_TERM);
  const marks = Number(sampleBucket(safe.marks, rng, String(DEFAULT_MARKS)));
  return {
    topic,
    difficulty: Number.isFinite(difficulty) ? Math.max(0, Math.min(10, difficulty)) : DEFAULT_DIFFICULTY,
    commandTerm,
    marks: Number.isFinite(marks) ? Math.max(1, Math.min(20, Math.round(marks))) : DEFAULT_MARKS,
  };
}

function logPosterior(record: Record<string, number>, key: string): number {
  const entries = sortedEntries(record);
  const categories = Math.max(1, entries.length);
  const total = entries.reduce((sum, [, value]) => sum + clampCount(value), 0) + categories;
  const count = clampCount(record?.[key]);
  return Math.log((count + 1) / total);
}

/** Smoothed Dirichlet log-predictive score for the joint bucket tuple. */
export function posteriorLogProbability(prior: BankPrior, exemplar: BankExemplar): number {
  const safe = prior ?? emptyBankPrior();
  if (!exemplar || typeof exemplar !== 'object') return 0;
  return (
    logPosterior(safe.topics, topicKey(exemplar.topic)) +
    logPosterior(safe.difficulties, difficultyKey(exemplar.difficulty)) +
    logPosterior(safe.commandTerms, commandKey(exemplar.commandTerm)) +
    logPosterior(safe.marks, marksKey(exemplar.marks))
  );
}

/** Joint predictive probability of the four buckets, always finite and in [0, 1]. */
export function tuplePosteriorMass(prior: BankPrior, exemplar: BankExemplar): number {
  const log = posteriorLogProbability(prior, exemplar);
  if (!Number.isFinite(log)) return 0;
  const mass = Math.exp(log);
  if (!Number.isFinite(mass)) return 0;
  return Math.max(0, Math.min(1, mass));
}

/** Approved exemplars ranked by posterior-likelihood closeness; ties break on id. */
export function rankBankExemplars(prior: BankPrior, exemplars: BankExemplar[], limit?: number): BankExemplar[] {
  const safe = prior ?? emptyBankPrior();
  const scored = (exemplars || [])
    .filter((exemplar) => exemplar && exemplar.approved === true)
    .map((exemplar) => ({ exemplar, score: posteriorLogProbability(safe, exemplar) }));
  scored.sort((left, right) => right.score - left.score || compareKeys(String(left.exemplar.id), String(right.exemplar.id)));
  const max =
    limit == null ? scored.length : Math.max(0, Math.min(scored.length, Math.floor(Number(limit) || 0)));
  return scored.slice(0, max).map((entry) => entry.exemplar);
}

export function serializeBankPrior(prior: BankPrior): string {
  const safe = prior ?? emptyBankPrior();
  return JSON.stringify({
    topics: copyRecord(safe.topics),
    difficulties: copyRecord(safe.difficulties),
    commandTerms: copyRecord(safe.commandTerms),
    marks: copyRecord(safe.marks),
    total: clampCount(safe.total),
  });
}

function parseRecord(raw: unknown): Record<string, number> {
  if (!raw || typeof raw !== 'object') return {};
  const out: Record<string, number> = {};
  let count = 0;
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (count >= MAX_BUCKET_KEYS) break;
    const bounded = boundedText(key);
    const number = clampCount(value);
    if (!bounded || number <= 0) continue;
    out[bounded] = number;
    count += 1;
  }
  return out;
}

/** Defensive and bounded: corrupt, oversized or hostile payloads degrade to an empty prior. */
export function parseBankPrior(raw: unknown): BankPrior {
  try {
    const source = typeof raw === 'string' ? JSON.parse(raw.slice(0, MAX_SERIALIZED_CHARS)) : raw;
    if (!source || typeof source !== 'object') return emptyBankPrior();
    const record = source as Record<string, unknown>;
    const topics = parseRecord(record.topics);
    const total = clampCount(record.total);
    const topicSum = Object.values(topics).reduce((sum, value) => sum + value, 0);
    return {
      topics,
      difficulties: parseRecord(record.difficulties),
      commandTerms: parseRecord(record.commandTerms),
      marks: parseRecord(record.marks),
      total: total > 0 ? total : topicSum,
    };
  } catch {
    return emptyBankPrior();
  }
}

/* ----------------------- semantic embeddings and MMR ----------------------- */

const MIN_EMBEDDING_DIMENSIONS = 8;
const MAX_EMBEDDING_DIMENSIONS = 128;
const DEFAULT_EMBEDDING_DIMENSIONS = 32;
const MAX_INDEX_VECTORS = 400;
const MAX_VECTOR_COMPONENT = 1_000_000;

type EmbeddableExemplar = Pick<BankExemplar, 'topic' | 'difficulty' | 'commandTerm' | 'marks'>;

function normalizeDimensions(value: unknown): number {
  const number = Math.round(Number(value));
  if (!Number.isFinite(number)) return DEFAULT_EMBEDDING_DIMENSIONS;
  return Math.max(MIN_EMBEDDING_DIMENSIONS, Math.min(MAX_EMBEDDING_DIMENSIONS, number));
}

/** Unit vector; zero or non-finite input degrades to the first basis vector. */
export function l2Normalize(vector: number[]): number[] {
  const values = Array.isArray(vector) ? vector.map((value) => Number(value)) : [];
  if (!values.length) return [];
  let sum = 0;
  for (const value of values) sum += value * value;
  const norm = Math.sqrt(sum);
  if (!Number.isFinite(norm) || norm <= 0) {
    const basis = new Array<number>(values.length).fill(0);
    basis[0] = 1;
    return basis;
  }
  return values.map((value) => (Number.isFinite(value) ? value / norm : 0));
}

function embedFeatures(exemplar: EmbeddableExemplar, dimensions: number): number[] {
  const dims = normalizeDimensions(dimensions);
  const vector = new Array<number>(dims).fill(0);
  const features = [
    `topic:${topicKey(exemplar?.topic)}`,
    `cmd:${commandKey(exemplar?.commandTerm)}`,
    `marks:${marksKey(exemplar?.marks)}`,
    `diff:${difficultyKey(exemplar?.difficulty)}`,
  ];
  for (const feature of features) {
    const hashes = [fnv1a64(feature), fnv1a64(feature, 0x84222325cbf29ce4n)];
    for (const hash of hashes) {
      const index = Number(hash % BigInt(dims));
      const sign = (hash >> 63n) & 1n ? -1 : 1;
      vector[index] += sign;
    }
  }
  return l2Normalize(vector);
}

/** Deterministic signed-hash projection of the four categorical buckets. */
export function embedExemplar(exemplar: BankExemplar, dimensions = DEFAULT_EMBEDDING_DIMENSIONS): number[] {
  return embedFeatures(exemplar, dimensions);
}

export interface BankSemanticIndex {
  dimensions: number;
  vectors: Record<string, number[]>;
  centroid: number[];
}

function sanitizeVector(raw: unknown, dimensions: number): number[] {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, dimensions).map((value) => {
    const number = Number(value);
    if (!Number.isFinite(number)) return 0;
    return Math.max(-MAX_VECTOR_COMPONENT, Math.min(MAX_VECTOR_COMPONENT, number));
  });
}

export function buildSemanticIndex(
  exemplars: BankExemplar[],
  dimensions = DEFAULT_EMBEDDING_DIMENSIONS,
): BankSemanticIndex {
  const dims = normalizeDimensions(dimensions);
  const vectors: Record<string, number[]> = {};
  const seen = new Set<string>();
  for (const exemplar of exemplars || []) {
    if (!exemplar || exemplar.approved !== true) continue;
    const id = boundedText(exemplar.id, 120);
    if (!id || seen.has(id)) continue;
    if (Object.keys(vectors).length >= MAX_INDEX_VECTORS) break;
    seen.add(id);
    vectors[id] = embedFeatures(exemplar, dims);
  }
  const ids = Object.keys(vectors).sort(compareKeys);
  if (!ids.length) return { dimensions: dims, vectors, centroid: new Array<number>(dims).fill(0) };
  const mean = new Array<number>(dims).fill(0);
  for (const id of ids) {
    const vector = vectors[id];
    for (let index = 0; index < dims; index += 1) mean[index] += vector[index] || 0;
  }
  for (let index = 0; index < dims; index += 1) mean[index] /= ids.length;
  return { dimensions: dims, vectors, centroid: l2Normalize(mean) };
}

export function serializeSemanticIndex(index: BankSemanticIndex): string {
  const dimensions = normalizeDimensions(index?.dimensions);
  const vectors: Record<string, number[]> = {};
  const source = index?.vectors && typeof index.vectors === 'object' ? index.vectors : {};
  for (const id of Object.keys(source).sort(compareKeys).slice(0, MAX_INDEX_VECTORS)) {
    const key = boundedText(id, 120);
    if (!key) continue;
    vectors[key] = sanitizeVector(source[id], dimensions);
  }
  return JSON.stringify({ dimensions, vectors, centroid: sanitizeVector(index?.centroid, dimensions) });
}

/** Defensive and bounded: hostile or oversized payloads degrade to an empty index. */
export function parseSemanticIndex(raw: unknown): BankSemanticIndex {
  try {
    const source = typeof raw === 'string' ? JSON.parse(raw.slice(0, MAX_SERIALIZED_CHARS)) : raw;
    if (!source || typeof source !== 'object') {
      return { dimensions: DEFAULT_EMBEDDING_DIMENSIONS, vectors: {}, centroid: [] };
    }
    const record = source as Record<string, unknown>;
    const dimensions = normalizeDimensions(record.dimensions);
    const vectors: Record<string, number[]> = {};
    const rawVectors =
      record.vectors && typeof record.vectors === 'object' ? (record.vectors as Record<string, unknown>) : {};
    let count = 0;
    for (const [key, value] of Object.entries(rawVectors)) {
      if (count >= MAX_INDEX_VECTORS) break;
      const id = boundedText(key, 120);
      if (!id) continue;
      const vector = sanitizeVector(value, dimensions);
      if (!vector.length) continue;
      vectors[id] = vector;
      count += 1;
    }
    return { dimensions, vectors, centroid: sanitizeVector(record.centroid, dimensions) };
  } catch {
    return { dimensions: DEFAULT_EMBEDDING_DIMENSIONS, vectors: {}, centroid: [] };
  }
}

export function cosineSimilarity(left: number[], right: number[]): number {
  if (!Array.isArray(left) || !Array.isArray(right) || !left.length || left.length !== right.length) return 0;
  let dot = 0;
  let leftNorm = 0;
  let rightNorm = 0;
  for (let index = 0; index < left.length; index += 1) {
    const a = Number(left[index]);
    const b = Number(right[index]);
    if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
    dot += a * b;
    leftNorm += a * a;
    rightNorm += b * b;
  }
  const denominator = Math.sqrt(leftNorm) * Math.sqrt(rightNorm);
  if (!Number.isFinite(denominator) || denominator <= 0) return 0;
  const cosine = dot / denominator;
  if (!Number.isFinite(cosine)) return 0;
  return Math.max(-1, Math.min(1, cosine));
}

export interface MmrSelectionOptions {
  prior: BankPrior;
  exemplars: BankExemplar[];
  target: Pick<BankExemplar, 'topic' | 'difficulty' | 'commandTerm' | 'marks'>;
  index?: BankSemanticIndex;
  k?: number;
  lambda?: number;
  weightDir?: number;
  weightCos?: number;
  consent: boolean;
  dimensions?: number;
}

function clampUnit(value: unknown, fallback: number): number {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.max(0, Math.min(1, number));
}

function clampWeight(value: unknown, fallback: number): number {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.max(0, Math.min(10, number));
}

/**
 * Maximal Marginal Relevance anchor selection.
 *
 * Consent is checked before any embedding or scoring work, so a declined bank
 * is never inspected. Candidates are approved and deduped by id; each greedy
 * step trades posterior relevance against similarity to what is already chosen,
 * and ties break on id so the output is fully deterministic.
 */
export function selectMmrAnchors(options: MmrSelectionOptions): BankExemplar[] {
  if (!options || options.consent !== true) return [];
  const dims = normalizeDimensions(options.dimensions ?? options.index?.dimensions);
  const targetVector = embedFeatures(options.target, dims);
  const prior = options.prior ?? emptyBankPrior();

  const candidates: BankExemplar[] = [];
  const seen = new Set<string>();
  for (const exemplar of options.exemplars || []) {
    if (!exemplar || exemplar.approved !== true) continue;
    const id = boundedText(exemplar.id, 120);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    candidates.push({ ...exemplar, id });
  }
  if (!candidates.length) return [];

  const rawK = options.k == null ? 5 : Number(options.k);
  const k = Number.isFinite(rawK)
    ? Math.max(0, Math.min(candidates.length, Math.floor(rawK)))
    : Math.min(5, candidates.length);
  if (k === 0) return [];

  const lambda = clampUnit(options.lambda, 0.7);
  const weightDir = clampWeight(options.weightDir, 0.15);
  const weightCos = clampWeight(options.weightCos, 1);
  const index = options.index && normalizeDimensions(options.index.dimensions) === dims ? options.index : null;

  const embeddings = new Map<string, number[]>();
  for (const candidate of candidates) {
    const indexed = index?.vectors?.[candidate.id];
    const vector = Array.isArray(indexed) && indexed.length === dims ? indexed : embedFeatures(candidate, dims);
    embeddings.set(candidate.id, vector);
  }

  const selected: BankExemplar[] = [];
  const remaining = new Map(candidates.map((candidate) => [candidate.id, candidate]));
  while (selected.length < k) {
    let best: BankExemplar | null = null;
    let bestScore = -Infinity;
    for (const candidate of remaining.values()) {
      const vector = embeddings.get(candidate.id) || [];
      const relevance =
        weightDir * posteriorLogProbability(prior, candidate) + weightCos * cosineSimilarity(vector, targetVector);
      let maxSimilarity = 0;
      if (selected.length) {
        maxSimilarity = -Infinity;
        for (const anchor of selected) {
          const similarity = cosineSimilarity(vector, embeddings.get(anchor.id) || []);
          if (similarity > maxSimilarity) maxSimilarity = similarity;
        }
      }
      const score = lambda * relevance - (1 - lambda) * maxSimilarity;
      if (score > bestScore || (score === bestScore && best !== null && compareKeys(candidate.id, best.id) < 0)) {
        best = candidate;
        bestScore = score;
      }
    }
    if (!best) break;
    selected.push(best);
    remaining.delete(best.id);
  }
  return selected;
}
