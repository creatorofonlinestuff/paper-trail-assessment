/**
 * Mark-aware adaptive question bank priors.
 *
 * Every approved exemplar is one Dirichlet-Multinomial observation over four
 * categorical dimensions (topic, difficulty, command term, marks). Updates are
 * immutable, sampling uses add-one smoothing so unseen buckets stay reachable,
 * and serialization is bounded so a drifted payload can never bloat memory.
 */

import { normalizeCommandTerm } from '../markBudgetValidator.ts';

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

function exemplarScore(prior: BankPrior, exemplar: BankExemplar): number {
  return (
    logPosterior(prior.topics, topicKey(exemplar.topic)) +
    logPosterior(prior.difficulties, difficultyKey(exemplar.difficulty)) +
    logPosterior(prior.commandTerms, commandKey(exemplar.commandTerm)) +
    logPosterior(prior.marks, marksKey(exemplar.marks))
  );
}

/** Approved exemplars ranked by posterior-likelihood closeness; ties break on id. */
export function rankBankExemplars(prior: BankPrior, exemplars: BankExemplar[], limit?: number): BankExemplar[] {
  const safe = prior ?? emptyBankPrior();
  const scored = (exemplars || [])
    .filter((exemplar) => exemplar && exemplar.approved === true)
    .map((exemplar) => ({ exemplar, score: exemplarScore(safe, exemplar) }));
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
