/**
 * Server-side cryptographic grading pipeline.
 *
 * Submission flow, all inside one database transaction:
 *   1. Open the sealed exam envelope (HKDF per-attempt keys, AES-GCM-256,
 *      HMAC commitment). A tampered or re-keyed envelope is rejected before
 *      anything is written.
 *   2. Reject replays by the one-time nonce.
 *   3. Auto-grade each response against the sealed answer keys: exact
 *      option match, numeric tolerance, or deterministic rubric-keyword
 *      coverage for open responses (never a fake AI guess).
 *   4. Update M-CIRT ability, Glicko-2, DINA sub-skill diagnosis, Kalman
 *      growth, absorbing-Markov time-to-mastery and FSRS review intervals.
 *   5. Commit a Merkle commitment over the per-item results and a chained
 *      audit log. Any failure rolls the whole transaction back.
 *
 * Rejections carry their audit trail on the error because a rolled-back
 * transaction must not persist anything.
 */

import { canonicalJson, merkleRoot, openExamEnvelope } from '../security/examEnvelope.ts';
import { estimateMirtTheta, diagnoseDina, type DinaItem, type MirtItem } from '../math/mirtDiagnosis.ts';
import { absorbingMarkovForecast, encodeGrowthState, initialGrowthState, smoothGrowth, type GrowthState } from '../math/growthKalman.ts';
import { createFsrsCard, updateFsrs, updateGlicko2, type FsrsCard, type FsrsRating, type Glicko2Player } from '../math/adaptiveEngine.ts';
import { sha256Hex } from '../versions/testVersionHistory.ts';
import type { AdaptiveBankItem } from '../exam/adaptiveSession.ts';

export interface GradingResponse {
  itemId: string;
  selectedOption?: number;
  numericValue?: number;
  text?: string;
  hintUsed?: boolean;
  respondedAtMs: number;
}

export interface SealedAnswerKey {
  correctOptionIndex?: number;
  numericAnswer?: number;
  tolerance?: number;
  answerKey?: string;
  marks?: number;
  rubricKeywords?: string[];
}

export interface SealedGradingMaterial {
  version: 1;
  answerKeys: Record<string, SealedAnswerKey>;
  rubricWeights?: Record<string, number[]>;
  solutionSeeds?: Record<string, string>;
}

export interface GradingPrior {
  theta?: number;
  glicko?: Glicko2Player;
  growth?: GrowthState;
  markov?: number[][];
  fsrs?: Record<string, FsrsCard>;
}

export interface GradingRequest {
  attemptId: string;
  studentUid: string;
  nonce: string;
  secret: string | Uint8Array;
  envelope: string;
  responses: GradingResponse[];
  items: AdaptiveBankItem[];
  prior?: GradingPrior;
  nowMs: number;
}

export interface GradingAuditEntry {
  at: number;
  event: string;
  detail: string;
  hash: string;
}

export interface GradingItemResult {
  itemId: string;
  correct: boolean;
  awarded: number;
  maxMarks: number;
  method: 'mcq' | 'numeric' | 'rubric_keywords' | 'pending_review';
}

export interface GradingResult {
  attemptId: string;
  studentUid: string;
  nonce: string;
  awardedMarks: number;
  totalMarks: number;
  percent: number;
  theta: number[];
  standardErrors: number[];
  glicko: Glicko2Player;
  dina: { marginal: number[]; missingSkills: number[]; mapMask: string; exact: boolean };
  growth: { mastery: number; velocity: number; payload: string };
  markov: { expectedSteps: number[]; absorptionProbabilities: number[] };
  fsrs: Record<string, { stability: number; difficulty: number; dueMs: number | null; intervalDays: number }>;
  itemResults: GradingItemResult[];
  merkleRoot: string;
  audit: GradingAuditEntry[];
}

export class GradingRejectionError extends Error {
  readonly code: 'tampered' | 'replay' | 'invalid_envelope' | 'invalid_request';
  readonly audit: GradingAuditEntry[];
  constructor(code: GradingRejectionError['code'], message: string, audit: GradingAuditEntry[] = []) {
    super(message);
    this.name = 'GradingRejectionError';
    this.code = code;
    this.audit = audit;
  }
}

/* ------------------------------ transaction ------------------------------ */

export interface PersistedAttempt {
  attemptId: string;
  studentUid: string;
  percent: number;
  awardedMarks: number;
  totalMarks: number;
  merkleRoot: string;
  payload: GradingResult;
}

export interface GradingStore {
  hasNonce(nonce: string): Promise<boolean>;
  saveNonce(nonce: string, attemptId: string): Promise<void>;
  saveAttempt(attempt: PersistedAttempt): Promise<void>;
  saveItemResults(attemptId: string, results: GradingItemResult[]): Promise<void>;
  saveAudit(attemptId: string, audit: GradingAuditEntry[]): Promise<void>;
  saveFsrs(studentUid: string, cards: GradingResult['fsrs']): Promise<void>;
}

export interface GradingTransaction {
  run<T>(work: (store: GradingStore) => Promise<T>): Promise<T>;
}

export function createMemoryGradingTransaction(seed?: {
  nonces?: Iterable<string>;
  attempts?: Iterable<PersistedAttempt>;
}): GradingTransaction & { snapshot(): { nonces: string[]; attempts: PersistedAttempt[]; itemResults: number; audit: number; fsrs: number } } {
  const nonces = new Map<string, string>((seed?.nonces ? [...seed.nonces].map((nonce) => [nonce, 'seeded']) : []));
  const attempts = new Map<string, PersistedAttempt>((seed?.attempts ? [...seed.attempts].map((attempt) => [attempt.attemptId, attempt]) : []));
  let itemResults = 0;
  let audit = 0;
  let fsrs = 0;
  const store: GradingStore = {
    hasNonce: async (nonce) => nonces.has(nonce),
    saveNonce: async (nonce, attemptId) => void nonces.set(nonce, attemptId),
    saveAttempt: async (attempt) => void attempts.set(attempt.attemptId, attempt),
    saveItemResults: async (_attemptId, results) => void (itemResults += results.length),
    saveAudit: async (_attemptId, entries) => void (audit += entries.length),
    saveFsrs: async (_studentUid, cards) => void (fsrs += Object.keys(cards).length),
  };
  return {
    async run<T>(work: (store: GradingStore) => Promise<T>): Promise<T> {
      const nonceSnapshot = new Map(nonces);
      const attemptSnapshot = new Map(attempts);
      const counters = { itemResults, audit, fsrs };
      try {
        return await work(store);
      } catch (error) {
        nonces.clear();
        for (const [key, value] of nonceSnapshot) nonces.set(key, value);
        attempts.clear();
        for (const [key, value] of attemptSnapshot) attempts.set(key, value);
        itemResults = counters.itemResults;
        audit = counters.audit;
        fsrs = counters.fsrs;
        throw error;
      }
    },
    snapshot: () => ({ nonces: [...nonces.keys()], attempts: [...attempts.values()], itemResults, audit, fsrs }),
  };
}

type QueryFn = (text: string, params?: unknown[]) => Promise<{ rows: any[] }>;

/** SQL store usable with the PGlite pool or any pg-compatible query function. */
export function createSqlGradingTransaction(query: QueryFn): GradingTransaction {
  const ensureTables = async () => {
    await query(`CREATE TABLE IF NOT EXISTS grading_nonces (nonce TEXT PRIMARY KEY, attempt_id TEXT NOT NULL, used_at TIMESTAMP NOT NULL DEFAULT NOW());`);
    await query(`CREATE TABLE IF NOT EXISTS grading_results (
      attempt_id TEXT PRIMARY KEY,
      student_uid TEXT NOT NULL,
      percent DOUBLE PRECISION NOT NULL,
      awarded_marks DOUBLE PRECISION NOT NULL,
      total_marks DOUBLE PRECISION NOT NULL,
      merkle_root TEXT NOT NULL,
      payload_json JSONB NOT NULL,
      created_at TIMESTAMP NOT NULL DEFAULT NOW()
    );`);
    await query(`CREATE TABLE IF NOT EXISTS grading_item_results (
      attempt_id TEXT NOT NULL,
      item_id TEXT NOT NULL,
      correct BOOLEAN NOT NULL,
      awarded DOUBLE PRECISION NOT NULL,
      max_marks DOUBLE PRECISION NOT NULL,
      method TEXT NOT NULL,
      PRIMARY KEY (attempt_id, item_id)
    );`);
    await query(`CREATE TABLE IF NOT EXISTS grading_audit (
      id BIGSERIAL PRIMARY KEY,
      attempt_id TEXT NOT NULL,
      event TEXT NOT NULL,
      detail TEXT NOT NULL DEFAULT '',
      hash TEXT NOT NULL,
      at_ms BIGINT NOT NULL
    );`);
    await query(`CREATE TABLE IF NOT EXISTS grading_fsrs (
      student_uid TEXT NOT NULL,
      card_id TEXT NOT NULL,
      payload_json JSONB NOT NULL,
      due_ms BIGINT,
      PRIMARY KEY (student_uid, card_id)
    );`);
  };
  const store: GradingStore = {
    hasNonce: async (nonce) => (await query('SELECT 1 FROM grading_nonces WHERE nonce = $1 LIMIT 1', [nonce])).rows.length > 0,
    saveNonce: async (nonce, attemptId) =>
      void (await query('INSERT INTO grading_nonces (nonce, attempt_id) VALUES ($1, $2) ON CONFLICT (nonce) DO NOTHING', [nonce, attemptId])),
    saveAttempt: async (attempt) =>
      void (await query(
        `INSERT INTO grading_results (attempt_id, student_uid, percent, awarded_marks, total_marks, merkle_root, payload_json)
         VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)
         ON CONFLICT (attempt_id) DO UPDATE SET percent = EXCLUDED.percent, payload_json = EXCLUDED.payload_json, merkle_root = EXCLUDED.merkle_root`,
        [attempt.attemptId, attempt.studentUid, attempt.percent, attempt.awardedMarks, attempt.totalMarks, attempt.merkleRoot, JSON.stringify(attempt.payload)],
      )),
    saveItemResults: async (attemptId, results) => {
      for (const result of results) {
        await query(
          `INSERT INTO grading_item_results (attempt_id, item_id, correct, awarded, max_marks, method)
           VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT (attempt_id, item_id) DO UPDATE SET awarded = EXCLUDED.awarded, correct = EXCLUDED.correct`,
          [attemptId, result.itemId, result.correct, result.awarded, result.maxMarks, result.method],
        );
      }
    },
    saveAudit: async (attemptId, entries) => {
      for (const entry of entries) {
        await query('INSERT INTO grading_audit (attempt_id, event, detail, hash, at_ms) VALUES ($1, $2, $3, $4, $5)', [
          attemptId,
          entry.event,
          entry.detail,
          entry.hash,
          entry.at,
        ]);
      }
    },
    saveFsrs: async (studentUid, cards) => {
      for (const [cardId, card] of Object.entries(cards)) {
        await query(
          `INSERT INTO grading_fsrs (student_uid, card_id, payload_json, due_ms)
           VALUES ($1, $2, $3::jsonb, $4)
           ON CONFLICT (student_uid, card_id) DO UPDATE SET payload_json = EXCLUDED.payload_json, due_ms = EXCLUDED.due_ms`,
          [studentUid, cardId, JSON.stringify(card), card.dueMs ?? null],
        );
      }
    },
  };
  return {
    async run<T>(work: (store: GradingStore) => Promise<T>): Promise<T> {
      await query('BEGIN');
      try {
        await ensureTables();
        const result = await work(store);
        await query('COMMIT');
        return result;
      } catch (error) {
        await query('ROLLBACK').catch(() => undefined);
        throw error;
      }
    },
  };
}

/* -------------------------------- grading -------------------------------- */

const DEFAULT_MARKOV = [
  [0.5, 0.3, 0.2, 0],
  [0.15, 0.45, 0.3, 0.1],
  [0.05, 0.2, 0.55, 0.2],
  [0, 0, 0, 1],
];

async function appendAudit(chain: GradingAuditEntry[], at: number, event: string, detail: string): Promise<void> {
  const previous = chain[chain.length - 1]?.hash || 'genesis';
  const hash = await sha256Hex(`${previous}|${at}|${event}|${detail}`);
  chain.push({ at, event, detail, hash });
}

function normalizeText(text: string): string {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Deterministic rubric-keyword coverage, rounded to half marks. */
export function scoreOpenResponse(text: string, keywords: readonly string[], marks: number): { awarded: number; coverage: number } {
  const haystack = normalizeText(text);
  const needles = keywords.map(normalizeText).filter(Boolean);
  if (!needles.length) return { awarded: 0, coverage: 0 };
  if (!haystack) return { awarded: 0, coverage: 0 };
  const hits = needles.filter((needle) => haystack.includes(needle)).length;
  const coverage = hits / needles.length;
  const awarded = Math.round(coverage * marks * 2) / 2;
  return { awarded: Math.min(marks, awarded), coverage: Number(coverage.toFixed(4)) };
}

function gradeResponse(response: GradingResponse, key: SealedAnswerKey | undefined, item: AdaptiveBankItem | undefined): GradingItemResult {
  const maxMarks = Math.max(0, Number(key?.marks ?? item?.marks ?? 1));
  const itemId = String(response.itemId);
  if (!key) return { itemId, correct: false, awarded: 0, maxMarks, method: 'pending_review' };
  if (key.correctOptionIndex !== undefined && response.selectedOption !== undefined) {
    const correct = Math.trunc(Number(response.selectedOption)) === Math.trunc(Number(key.correctOptionIndex));
    return { itemId, correct, awarded: correct ? maxMarks : 0, maxMarks, method: 'mcq' };
  }
  if (key.numericAnswer !== undefined && response.numericValue !== undefined) {
    const tolerance = Math.max(0, Number(key.tolerance ?? Math.abs(key.numericAnswer) * 1e-6));
    const correct = Number.isFinite(response.numericValue) && Math.abs(response.numericValue - key.numericAnswer) <= tolerance;
    return { itemId, correct, awarded: correct ? maxMarks : 0, maxMarks, method: 'numeric' };
  }
  if (key.answerKey && typeof response.text === 'string') {
    const { awarded, coverage } = scoreOpenResponse(response.text, key.rubricKeywords || key.answerKey.split(/[,;]/), maxMarks);
    return { itemId, correct: coverage >= 0.6, awarded, maxMarks, method: 'rubric_keywords' };
  }
  return { itemId, correct: false, awarded: 0, maxMarks, method: 'pending_review' };
}

function fsrsRating(percent: number): FsrsRating {
  if (percent < 0.4) return 'again';
  if (percent < 0.6) return 'hard';
  if (percent < 0.85) return 'good';
  return 'easy';
}

function validateMaterial(value: unknown): SealedGradingMaterial {
  const material = value as SealedGradingMaterial;
  if (!material || typeof material !== 'object' || material.version !== 1 || typeof material.answerKeys !== 'object' || !material.answerKeys) {
    throw new GradingRejectionError('invalid_envelope', 'The sealed grading material is malformed.');
  }
  return material;
}

/**
 * Grades one attempt. Every write happens inside `transaction`, so a tamper
 * rejection, replay or storage failure leaves no partial state behind.
 */
export async function gradeAttempt(request: GradingRequest, transaction: GradingTransaction): Promise<GradingResult> {
  const attemptId = String(request?.attemptId || '').trim();
  const studentUid = String(request?.studentUid || '').trim();
  const nonce = String(request?.nonce || '').trim();
  const nowMs = Number(request?.nowMs) || 0;
  if (!attemptId || !studentUid || !nonce) {
    throw new GradingRejectionError('invalid_request', 'attemptId, studentUid and nonce are required.');
  }
  const audit: GradingAuditEntry[] = [];
  await appendAudit(audit, nowMs, 'submission_received', `attempt=${attemptId}`);

  let material: SealedGradingMaterial;
  try {
    const opened = await openExamEnvelope(request.envelope, request.secret, { nowMs });
    await appendAudit(audit, nowMs, 'envelope_verified', `attempt=${attemptId}`);
    material = validateMaterial(opened.gradingPayload);
  } catch (error) {
    await appendAudit(audit, nowMs, 'envelope_rejected', (error as Error)?.message || 'open failed');
    if (error instanceof GradingRejectionError) throw error;
    throw new GradingRejectionError('tampered', 'The exam envelope was rejected.', audit);
  }

  return transaction.run(async (store) => {
    if (await store.hasNonce(nonce)) {
      await appendAudit(audit, nowMs, 'replay_rejected', `nonce=${nonce}`);
      throw new GradingRejectionError('replay', 'This submission nonce was already used.', audit);
    }
    await store.saveNonce(nonce, attemptId);
    await appendAudit(audit, nowMs, 'nonce_reserved', `nonce=${nonce}`);

    const itemsById = new Map((request.items || []).map((item) => [String(item.id), item]));
    const itemResults = (request.responses || []).map((response) =>
      gradeResponse(response, material.answerKeys[String(response.itemId)], itemsById.get(String(response.itemId))),
    );
    const awardedMarks = itemResults.reduce((sum, result) => sum + result.awarded, 0);
    const totalMarks = itemResults.reduce((sum, result) => sum + result.maxMarks, 0);
    const percent = totalMarks > 0 ? Number(((awardedMarks / totalMarks) * 100).toFixed(2)) : 0;

    const graded = itemResults.filter((result) => result.method !== 'pending_review');
    const mirtItems: MirtItem[] = graded.map((result) => {
      const item = itemsById.get(result.itemId);
      const a = Number(item?.a) || 1;
      return { id: result.itemId, a: [a], d: -a * (Number(item?.b) || 0), c: Number(item?.c) || 0 };
    });
    const estimate = estimateMirtTheta(mirtItems, graded.map((result) => (result.correct ? 1 : 0)), {
      dimensions: 1,
      priorPrecision: 0.5,
      initial: [Number(request.prior?.theta) || 0],
    });

    const glicko = updateGlicko2(
      request.prior?.glicko || { rating: 1500, rd: 200, volatility: 0.06 },
      [{ opponentRating: 1500, opponentRd: 120, score: totalMarks > 0 ? awardedMarks / totalMarks : 0 }],
    );

    const dinaItems: DinaItem[] = graded.flatMap((result) => {
      const item = itemsById.get(result.itemId);
      if (!item?.skills?.length) return [];
      return [
        {
          id: result.itemId,
          q: item.skills.map((skill) => (Number(skill) > 0 ? 1 : 0)),
          guess: Math.max(0.02, Number(item.c) || 0.1),
          slip: 0.1,
        },
      ];
    });
    const skillCount = Math.max(0, ...dinaItems.map((item) => item.q.length));
    const dina =
      dinaItems.length && skillCount
        ? diagnoseDina(dinaItems, graded.map((result) => (result.correct ? 1 : 0)), skillCount)
        : { marginal: [], missingSkills: [], mapMask: 0n, mapProbability: 1, profiles: 0, exact: false, itemMask: [] };

    const growth = smoothGrowth([{ score: percent / 100, dtDays: 1 }], {
      initial: request.prior?.growth || initialGrowthState(percent / 100),
      processNoise: 0.05,
      measurementNoise: 0.2,
    }).at(-1)!;

    const markov = absorbingMarkovForecast(request.prior?.markov || DEFAULT_MARKOV, 3);

    const fsrs: GradingResult['fsrs'] = {};
    for (const result of graded) {
      const previous = request.prior?.fsrs?.[result.itemId] || createFsrsCard(0);
      const updated = updateFsrs(previous, fsrsRating(result.maxMarks > 0 ? result.awarded / result.maxMarks : 0), {
        nowMs,
        elapsedDays: previous.lastReviewMs != null ? Math.max(0, (nowMs - previous.lastReviewMs) / 86_400_000) : 0,
      });
      fsrs[result.itemId] = {
        stability: updated.card.stability,
        difficulty: updated.card.difficulty,
        dueMs: updated.card.dueMs,
        intervalDays: updated.intervalDays,
      };
    }

    const merkle = await merkleRoot(itemResults.map((result) => `${result.itemId}:${result.awarded}:${result.maxMarks}:${result.correct}`));
    const result: GradingResult = {
      attemptId,
      studentUid,
      nonce,
      awardedMarks,
      totalMarks,
      percent,
      theta: estimate.theta,
      standardErrors: estimate.standardErrors,
      glicko,
      dina: { marginal: dina.marginal, missingSkills: dina.missingSkills, mapMask: dina.mapMask.toString(), exact: dina.exact },
      growth: { mastery: Number(growth.mastery.toFixed(6)), velocity: Number(growth.velocity.toFixed(6)), payload: encodeGrowthState(growth) },
      markov: { expectedSteps: markov.expectedSteps, absorptionProbabilities: markov.absorptionProbabilities },
      fsrs,
      itemResults,
      merkleRoot: merkle,
      audit,
    };

    await appendAudit(audit, nowMs, 'graded', `percent=${percent};merkle=${merkle.slice(0, 16)}`);
    await appendAudit(audit, nowMs, 'committed', `attempt=${attemptId}`);
    result.audit = audit;

    await store.saveAttempt({
      attemptId,
      studentUid,
      percent,
      awardedMarks,
      totalMarks,
      merkleRoot: merkle,
      payload: result,
    });
    await store.saveItemResults(attemptId, itemResults);
    await store.saveAudit(attemptId, audit);
    await store.saveFsrs(studentUid, fsrs);
    return result;
  });
}

/** Deterministic digest of a grading result, useful for audit cross-checks. */
export async function gradingDigest(result: GradingResult): Promise<string> {
  return sha256Hex(canonicalJson({ ...result, audit: result.audit.map((entry) => entry.hash) }));
}
