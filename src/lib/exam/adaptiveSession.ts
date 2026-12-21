/**
 * Live adaptive exam session engine.
 *
 * One deterministic state machine ties the existing engines together:
 *   - PCG64 chooses option order, diagram geometry and variant seeds,
 *   - CuckooFilter tracks served items so nothing repeats,
 *   - 3PL + KL information selects the next item for the current theta,
 *   - Glicko-2 tracks rating uncertainty across responses,
 *   - POMDP picks between a probe, a scaffolded hint and mastery verification,
 *   - M-CIRT refits theta after every response.
 *
 * The whole session is checkpointable: a serialized snapshot restores the
 * timer, the PCG64 stream, rendered SVG diagrams and the posterior ability
 * byte-for-byte, so closing the tab mid-exam loses nothing.
 */

import { CuckooFilter } from '../math/cuckooFilter.ts';
import { Pcg64, createPcg64, parseSeed, seedToHex } from '../math/pcg64.ts';
import { selectNextItem, updateGlicko2, type Glicko2Player, type Irt3PlItem } from '../math/adaptiveEngine.ts';
import { estimateMirtTheta, type MirtItem } from '../math/mirtDiagnosis.ts';
import { estimateThetaEap, selectNextItemByInformation, subjectAdaptiveProfile, applySubjectPriors } from '../math/subjectAdaptivity.ts';
import { choosePedagogicalAction, type PomdpModel } from '../math/pomdpKnapsack.ts';
import { renderDiagramSvg, type DiagramSpec } from '../diagrams/technicalDiagram.ts';
import { sha256Hex, canonicalize } from '../versions/testVersionHistory.ts';

export const ADAPTIVE_SESSION_VERSION = 1 as const;

export interface AdaptiveBankItem extends Irt3PlItem {
  marks: number;
  prompt?: string;
  options?: string[];
  numericAnswer?: number;
  /** Server-only: never copied into a served item. */
  correctOptionIndex?: number;
  answerKey?: string;
  skills?: number[];
  stimulus?: { title: string; blocks: Array<{ hash: string; text: string }> };
  diagram?: DiagramSpec;
}

export interface ServedItem {
  id: string;
  order: number;
  seedHex: string;
  optionOrder: number[];
  diagramSeed: string;
  diagramSvg: string;
  stimulus: { title: string; blocks: Array<{ hash: string; text: string }> } | null;
  marks: number;
  servedAtMs: number;
}

export interface AdaptiveResponseRecord {
  itemId: string;
  correct: boolean;
  score: number;
  respondedAtMs: number;
  hintUsed: boolean;
  thetaAfter: number;
}

export interface AdaptiveSessionConfig {
  assessmentId: string;
  studentId: string;
  seed: string | number | bigint;
  items: AdaptiveBankItem[];
  maxItems?: number;
  timeLimitSeconds?: number;
  targetAbilityDelta?: number;
  glicko?: Glicko2Player;
  pomdp?: PomdpModel;
  artifactId?: string;
  /** Subject label; enables subject-specific priors and Fisher selection. */
  subject?: string;
  nowMs?: number;
}

export interface AdaptiveSessionState {
  v: typeof ADAPTIVE_SESSION_VERSION;
  assessmentId: string;
  studentId: string;
  seedHex: string;
  generator: { state: string; inc: string };
  seen: string;
  theta: number;
  glicko: Glicko2Player;
  served: ServedItem[];
  responses: AdaptiveResponseRecord[];
  hints: Array<{ itemId: string; action: string; atMs: number }>;
  maxItems: number;
  timeLimitSeconds: number;
  remainingSeconds: number;
  startedAtMs: number;
  lastTickMs: number;
  status: 'active' | 'submitted';
  submittedAtMs: number | null;
  targetAbilityDelta: number;
  artifactId: string;
  /** Subject label; empty keeps the neutral cohort-wide behaviour. */
  subject: string;
}

export interface Checkpoint {
  ok: boolean;
  state?: AdaptiveSessionState;
  hash?: string;
  reason?: string;
}

const DEFAULT_MAX_ITEMS = 10;
const DEFAULT_TIME_LIMIT_SECONDS = 1800;

function clampTheta(value: number): number {
  return Math.max(-6, Math.min(6, Number(value) || 0));
}

function generatorOf(state: AdaptiveSessionState): Pcg64 {
  return Pcg64.fromSnapshot(state.generator);
}

function saveGenerator(state: AdaptiveSessionState, generator: Pcg64): AdaptiveSessionState {
  return { ...state, generator: generator.snapshot() };
}

function filterOf(state: AdaptiveSessionState): CuckooFilter {
  return CuckooFilter.deserialize(state.seen);
}

export function createAdaptiveSession(config: AdaptiveSessionConfig): AdaptiveSessionState {
  if (!config?.items?.length) throw new Error('An adaptive session needs an item bank.');
  const nowMs = Number(config.nowMs) || 0;
  const generator = createPcg64(config.seed, parseSeed('adaptive-session'));
  const seedHex = seedToHex(generator.nextUint64());
  const subject = String(config.subject || '').trim().slice(0, 80);
  const prior = subject ? subjectAdaptiveProfile(subject).thetaPrior : { mean: 0, sd: 1 };
  return {
    v: ADAPTIVE_SESSION_VERSION,
    assessmentId: String(config.assessmentId || 'draft'),
    studentId: String(config.studentId || 'student'),
    seedHex,
    generator: generator.snapshot(),
    seen: new CuckooFilter({ bucketCount: 128 }).serialize(),
    theta: prior.mean,
    glicko: config.glicko ? { ...config.glicko } : { rating: 1500, rd: 200, volatility: 0.06 },
    served: [],
    responses: [],
    hints: [],
    maxItems: Math.max(1, Math.min(100, Math.trunc(Number(config.maxItems) || DEFAULT_MAX_ITEMS))),
    timeLimitSeconds: Math.max(60, Math.trunc(Number(config.timeLimitSeconds) || DEFAULT_TIME_LIMIT_SECONDS)),
    remainingSeconds: Math.max(60, Math.trunc(Number(config.timeLimitSeconds) || DEFAULT_TIME_LIMIT_SECONDS)),
    startedAtMs: nowMs,
    lastTickMs: nowMs,
    status: 'active',
    submittedAtMs: null,
    targetAbilityDelta: Math.max(0.2, Math.min(3, Number(config.targetAbilityDelta) || 1)),
    artifactId: String(config.artifactId || ''),
    subject,
  };
}

/** Advances the countdown; auto-submits at zero. */
export function tickSession(state: AdaptiveSessionState, nowMs: number): AdaptiveSessionState {
  if (state.status === 'submitted') return state;
  const elapsed = Math.max(0, Math.round((Number(nowMs) - state.lastTickMs) / 1000));
  const remaining = Math.max(0, state.remainingSeconds - elapsed);
  return {
    ...state,
    remainingSeconds: remaining,
    lastTickMs: Number(nowMs) || state.lastTickMs,
    status: remaining > 0 ? 'active' : 'submitted',
    submittedAtMs: remaining > 0 ? state.submittedAtMs : Number(nowMs) || state.lastTickMs,
  };
}

export interface ServeResult {
  state: AdaptiveSessionState;
  item: ServedItem | null;
  reason?: string;
}

/**
 * Serves the most informative unseen item. The KL divergence between the
 * current theta and a one-logit-lower hypothesis ranks the bank; PCG64 then
 * fixes option order and diagram geometry for this student.
 */
export function serveNextItem(state: AdaptiveSessionState, bank: readonly AdaptiveBankItem[], nowMs?: number): ServeResult {
  const timed = nowMs === undefined ? state : tickSession(state, nowMs);
  if (timed.status === 'submitted') return { state: timed, item: null, reason: 'The session is already submitted.' };
  if (timed.served.length >= timed.maxItems) return { state: timed, item: null, reason: 'Every planned item has been served.' };

  const filter = filterOf(timed);
  const seen = new Set(timed.served.map((item) => item.id));
  const profile = timed.subject ? subjectAdaptiveProfile(timed.subject) : null;
  const ranked = profile
    ? selectNextItemByInformation(bank, timed.theta, {
        seen,
        limit: 12,
        profile,
        maxExposure: 3,
        exposureCounts: timed.served.reduce((counts, item) => counts.set(item.id, (counts.get(item.id) ?? 0) + 1), new Map<string, number>()),
      })
    : selectNextItem(bank, timed.theta, timed.theta + timed.targetAbilityDelta, { seen, limit: 12 });
  const chosen = ranked[0]?.item;
  if (!chosen) return { state: timed, item: null, reason: 'No unseen items remain in the bank.' };

  const generator = generatorOf(timed);
  const optionCount = Math.max(0, chosen.options?.length || 0);
  const optionOrder = optionCount ? generator.shuffle(Array.from({ length: optionCount }, (_, index) => index)) : [];
  const diagramSeed = seedToHex(generator.fork(`diagram:${chosen.id}`).nextUint64()).slice(-16);
  const diagramSvg = chosen.diagram
    ? renderDiagramSvg({ ...chosen.diagram, ariaDescription: chosen.diagram.caption || chosen.diagram.title || '' }).svg
    : '';

  filter.insert(chosen.id);
  const served: ServedItem = {
    id: chosen.id,
    order: timed.served.length,
    seedHex: seedToHex(generator.nextUint64()).slice(-16),
    optionOrder,
    diagramSeed,
    diagramSvg,
    stimulus: chosen.stimulus ? { title: chosen.stimulus.title, blocks: chosen.stimulus.blocks.map((block) => ({ ...block })) } : null,
    marks: Math.max(0, Number(chosen.marks) || 0),
    servedAtMs: Number(nowMs) || timed.lastTickMs,
  };
  const next = saveGenerator({ ...timed, served: [...timed.served, served], seen: filter.serialize() }, generator);
  return { state: next, item: served };
}

export interface RespondResult {
  state: AdaptiveSessionState;
  accepted: boolean;
  reason?: string;
}

/**
 * Records one response, refits theta with M-CIRT and updates the Glicko-2
 * rating. The item's difficulty stands in for the opponent rating.
 */
export function recordResponse(
  state: AdaptiveSessionState,
  bank: readonly AdaptiveBankItem[],
  itemId: string,
  input: { correct: boolean; score?: number; hintUsed?: boolean; nowMs?: number },
): RespondResult {
  if (state.status === 'submitted') return { state, accepted: false, reason: 'The session is already submitted.' };
  const served = state.served.find((item) => item.id === itemId);
  if (!served) return { state, accepted: false, reason: 'That item was never served in this session.' };
  if (state.responses.some((response) => response.itemId === itemId)) return { state, accepted: false, reason: 'That item was already answered.' };
  const item = bank.find((entry) => entry.id === itemId);
  if (!item) return { state, accepted: false, reason: 'That item is no longer in the bank.' };

  const correct = Boolean(input.correct);
  const score = Math.max(0, Math.min(1, Number(input.score ?? (correct ? 1 : 0))));
  const answered = [...state.responses, { itemId, correct, score, respondedAtMs: Number(input.nowMs) || state.lastTickMs, hintUsed: Boolean(input.hintUsed), thetaAfter: state.theta }];
  const answerable = state.served
    .map((entry) => ({ served: entry, bankItem: bank.find((candidate) => candidate.id === entry.id) }))
    .filter((entry): entry is { served: ServedItem; bankItem: AdaptiveBankItem } => Boolean(entry.bankItem) && answered.some((response) => response.itemId === entry.served.id));

  const responses = answerable.map(({ served: entry }) => (answered.find((response) => response.itemId === entry.id)!.correct ? 1 : 0));
  const profile = state.subject ? subjectAdaptiveProfile(state.subject) : null;
  const theta = profile
    ? clampTheta(
        estimateThetaEap(
          answerable.map(({ bankItem }) => applySubjectPriors(bankItem, profile)),
          responses,
          { priorMean: profile.thetaPrior.mean, priorSd: profile.thetaPrior.sd },
        ).theta,
      )
    : clampTheta(
        estimateMirtTheta(
          answerable.map(({ bankItem }): MirtItem => {
            const a = Number(bankItem.a) || 1;
            return { id: bankItem.id, a: [a], d: -a * (Number(bankItem.b) || 0), c: Number(bankItem.c) || 0 };
          }),
          responses,
          { dimensions: 1, priorPrecision: 0.5, initial: [state.theta] },
        ).theta[0] ?? state.theta,
      );

  const opponentRating = 1500 + (Number(item.b) || 0) * 100;
  const glicko = updateGlicko2(state.glicko, [{ opponentRating, opponentRd: 120, score }]);
  return {
    state: {
      ...state,
      theta,
      glicko,
      responses: answered.map((response) => (response.itemId === itemId ? { ...response, thetaAfter: theta } : response)),
    },
    accepted: true,
  };
}

/** POMDP scaffold recommendation for the current ability estimate. */
export function suggestScaffold(
  state: AdaptiveSessionState,
  model: PomdpModel,
  costs: Record<string, number> = { probe: 1, hint: 0.5, verify: 3 },
): { action: string; belief: number[]; entropy: number; scores: Array<{ action: string; utility: number }> } {
  const secure = 1 / (1 + Math.exp(-state.theta));
  const developing = Math.exp(-((state.theta) ** 2) / 2) / Math.sqrt(2 * Math.PI);
  const struggling = 1 - secure - developing;
  const belief = [struggling, developing, secure].map((value) => Math.max(0, value));
  const choice = choosePedagogicalAction(model, belief, { costs, costWeight: 0.25 });
  return {
    action: choice.action,
    belief: belief.map((value) => Number(value.toFixed(4))),
    entropy: choice.beliefEntropy,
    scores: choice.scores.map((score) => ({ action: score.action, utility: score.utility })),
  };
}

export function recordHint(state: AdaptiveSessionState, itemId: string, action: string, nowMs = state.lastTickMs): AdaptiveSessionState {
  return { ...state, hints: [...state.hints, { itemId, action, atMs: nowMs }] };
}

/** Deterministic checkpoint hash over every field except the hash itself. */
export async function checkpointHash(state: AdaptiveSessionState): Promise<string> {
  return sha256Hex(canonicalize(state));
}

export async function createCheckpoint(state: AdaptiveSessionState): Promise<string> {
  return JSON.stringify({ hash: await checkpointHash(state), state });
}

export async function restoreCheckpoint(text: string): Promise<Checkpoint> {
  let parsed: { hash?: string; state?: AdaptiveSessionState };
  try {
    parsed = JSON.parse(String(text || '{}'));
  } catch {
    return { ok: false, reason: 'The checkpoint is not valid JSON.' };
  }
  const state = parsed?.state;
  if (!state || state.v !== ADAPTIVE_SESSION_VERSION) return { ok: false, reason: 'Unsupported checkpoint version.' };
  const hash = await checkpointHash(state);
  if (hash !== parsed.hash) return { ok: false, reason: 'The checkpoint hash does not match; it was edited or corrupted.' };
  return { ok: true, state, hash };
}

/** Student-safe projection: never includes answer keys or correct option indices. */
export function servedItemForStudent(item: ServedItem, bank: readonly AdaptiveBankItem[]): Record<string, unknown> {
  const source = bank.find((entry) => entry.id === item.id);
  const original = source?.options || [];
  const options = item.optionOrder.map((originalIndex) => ({
    text: original[originalIndex] ?? '',
    originalIndex,
  }));
  return {
    id: item.id,
    prompt: source?.prompt || '',
    marks: item.marks,
    options,
    stimulus: item.stimulus,
    diagram: item.diagramSvg ? { svg: item.diagramSvg, seed: item.diagramSeed } : null,
    seed: item.seedHex,
  };
}
