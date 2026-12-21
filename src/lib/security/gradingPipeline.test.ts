import test from 'node:test';
import assert from 'node:assert/strict';
import { sealExamEnvelope } from './examEnvelope';
import {
  GradingRejectionError,
  createMemoryGradingTransaction,
  createSqlGradingTransaction,
  gradeAttempt,
  gradingDigest,
  scoreOpenResponse,
  type GradingRequest,
  type GradingTransaction,
  type SealedGradingMaterial,
} from './gradingPipeline';
import type { AdaptiveBankItem } from '../exam/adaptiveSession';
import { PglitePool } from '../../db/pgliteRuntime';

const NOW = Date.UTC(2026, 11, 21, 10, 0, 0);
const SALT = new Uint8Array(16).fill(3);
const IV = new Uint8Array(12).fill(5);

const items: AdaptiveBankItem[] = [
  { id: 'q1', a: 1.2, b: -0.5, c: 0.1, marks: 2, options: ['A', 'B', 'C'], correctOptionIndex: 1, answerKey: 'SECRET-1', skills: [1, 0, 1] },
  { id: 'q2', a: 1.0, b: 0.3, c: 0.05, marks: 4, options: ['A', 'B', 'C', 'D'], correctOptionIndex: 2, answerKey: 'SECRET-2', skills: [0, 1, 1] },
  { id: 'q3', a: 0.9, b: 0.8, c: 0.15, marks: 3, numericAnswer: 42, skills: [1, 1, 0] },
  { id: 'q4', a: 1.1, b: 0.1, c: 0.1, marks: 4, answerKey: 'photosynthesis; chlorophyll', skills: [0, 0, 1] },
];

const material: SealedGradingMaterial = {
  version: 1,
  answerKeys: {
    q1: { correctOptionIndex: 1, marks: 2 },
    q2: { correctOptionIndex: 2, marks: 4 },
    q3: { numericAnswer: 42, tolerance: 0.5, marks: 3 },
    q4: { answerKey: 'photosynthesis; chlorophyll', rubricKeywords: ['photosynthesis', 'chlorophyll'], marks: 4 },
  },
  rubricWeights: { q1: [0.5, 0.5] },
  solutionSeeds: { q1: 'seed-1' },
};

async function sealedEnvelope(secret = 'server-secret', payload: unknown = material): Promise<string> {
  const sealed = await sealExamEnvelope({ attemptId: 'attempt-1', secret, gradingPayload: payload, salt: SALT, iv: IV });
  return sealed.wire;
}

async function baseRequest(overrides: Partial<GradingRequest> = {}): Promise<GradingRequest> {
  return {
    attemptId: 'attempt-1',
    studentUid: 'student-42',
    nonce: 'nonce-0001',
    secret: 'server-secret',
    envelope: await sealedEnvelope(),
    items,
    responses: [
      { itemId: 'q1', selectedOption: 1, respondedAtMs: NOW },
      { itemId: 'q2', selectedOption: 2, respondedAtMs: NOW },
      { itemId: 'q3', numericValue: 42.3, respondedAtMs: NOW },
      { itemId: 'q4', text: 'The process is photosynthesis and it needs chlorophyll.', respondedAtMs: NOW },
    ],
    nowMs: NOW,
    ...overrides,
  };
}

test('an attempt is graded end-to-end inside one transaction', async () => {
  const transaction = createMemoryGradingTransaction();
  const result = await gradeAttempt(await baseRequest(), transaction);

  assert.equal(result.awardedMarks, 2 + 4 + 3 + 4);
  assert.equal(result.totalMarks, 13);
  assert.equal(result.percent, 100);
  assert.ok(result.theta[0] > 0, `theta ${result.theta}`);
  assert.match(result.merkleRoot, /^[0-9a-f]{64}$/);
  assert.equal(result.itemResults.length, 4);
  assert.deepEqual(result.itemResults.map((entry) => entry.method), ['mcq', 'mcq', 'numeric', 'rubric_keywords']);
  assert.ok(result.audit.length >= 5);
  for (let index = 1; index < result.audit.length; index += 1) {
    assert.notEqual(result.audit[index].hash, result.audit[index - 1].hash);
  }
  assert.equal(Object.keys(result.fsrs).length, 4);
  assert.ok(result.growth.payload.length < 150);
  assert.ok(result.markov.expectedSteps.length === 3);

  const snapshot = transaction.snapshot();
  assert.deepEqual(snapshot.nonces, ['nonce-0001']);
  assert.equal(snapshot.attempts.length, 1);
  assert.equal(snapshot.itemResults, 4);
  assert.equal(snapshot.fsrs, 4);
  assert.match(await gradingDigest(result), /^[0-9a-f]{64}$/);
});

test('the same nonce cannot be replayed', async () => {
  const transaction = createMemoryGradingTransaction();
  const request = await baseRequest();
  await gradeAttempt(request, transaction);
  await assert.rejects(
    () => gradeAttempt({ ...request, nonce: 'nonce-0001' }, transaction),
    (error: unknown) => error instanceof GradingRejectionError && error.code === 'replay' && error.audit.some((entry) => entry.event === 'replay_rejected'),
  );
  assert.equal(transaction.snapshot().attempts.length, 1);
});

test('tampered envelopes and wrong secrets are rejected without writes', async () => {
  const transaction = createMemoryGradingTransaction();
  const request = await baseRequest();
  const tampered = { ...JSON.parse(request.envelope), ciphertext: `${JSON.parse(request.envelope).ciphertext.slice(0, -6)}AAAAAA` };

  await assert.rejects(
    () => gradeAttempt({ ...request, envelope: JSON.stringify(tampered) }, transaction),
    (error: unknown) => error instanceof GradingRejectionError && error.code === 'tampered',
  );
  await assert.rejects(
    () => gradeAttempt({ ...request, secret: 'wrong-secret' }, transaction),
    (error: unknown) => error instanceof GradingRejectionError && error.code === 'tampered',
  );
  await assert.rejects(
    () => gradeAttempt({ ...request, attemptId: '' }, transaction),
    (error: unknown) => error instanceof GradingRejectionError && error.code === 'invalid_request',
  );
  const malformed = await sealExamEnvelope({ attemptId: 'attempt-1', secret: 'server-secret', gradingPayload: { version: 2 } });
  await assert.rejects(
    () => gradeAttempt({ ...request, envelope: malformed.wire }, transaction),
    (error: unknown) => error instanceof GradingRejectionError && error.code === 'invalid_envelope',
  );
  assert.equal(transaction.snapshot().nonces.length, 0);
  assert.equal(transaction.snapshot().attempts.length, 0);
});

test('a storage failure rolls back the nonce, attempt and audit atomically', async () => {
  const inner = createMemoryGradingTransaction();
  const failing: GradingTransaction = {
    run: (work) =>
      inner.run((store) =>
        work({
          ...store,
          saveItemResults: async () => {
            throw new Error('disk full');
          },
        }),
      ),
  };
  const request = await baseRequest();
  await assert.rejects(() => gradeAttempt(request, failing), /disk full/);
  const snapshot = inner.snapshot();
  assert.deepEqual(snapshot.nonces, []);
  assert.equal(snapshot.attempts.length, 0);
  assert.equal(snapshot.audit, 0);
  assert.equal(snapshot.fsrs, 0);
});

test('SQL grading transaction persists results, audit and nonces in PGlite', async () => {
  const pool = new PglitePool({ memory: true });
  try {
    const transaction = createSqlGradingTransaction((text, params) => pool.query(text, params));
    const request = await baseRequest({ nonce: 'nonce-sql-1' });
    const result = await gradeAttempt(request, transaction);
    assert.equal(result.percent, 100);

    const attempts = await pool.query('SELECT attempt_id, merkle_root, percent FROM grading_results');
    assert.equal(attempts.rows.length, 1);
    assert.equal(attempts.rows[0].merkle_root, result.merkleRoot);
    const items = await pool.query('SELECT COUNT(*)::int AS count FROM grading_item_results');
    assert.equal(items.rows[0].count, 4);
    const audit = await pool.query('SELECT COUNT(*)::int AS count FROM grading_audit');
    assert.ok(audit.rows[0].count >= 5);
    const fsrs = await pool.query('SELECT COUNT(*)::int AS count FROM grading_fsrs');
    assert.equal(fsrs.rows[0].count, 4);

    await assert.rejects(
      () => gradeAttempt({ ...request, attemptId: 'attempt-2' }, transaction),
      (error: unknown) => error instanceof GradingRejectionError && error.code === 'replay',
    );
    const afterReplay = await pool.query('SELECT COUNT(*)::int AS count FROM grading_results');
    assert.equal(afterReplay.rows[0].count, 1);
  } finally {
    await pool.end();
  }
});

test('open responses score by deterministic keyword coverage', () => {
  assert.deepEqual(scoreOpenResponse('photosynthesis needs chlorophyll', ['photosynthesis', 'chlorophyll'], 4), { awarded: 4, coverage: 1 });
  assert.deepEqual(scoreOpenResponse('photosynthesis only', ['photosynthesis', 'chlorophyll'], 4), { awarded: 2, coverage: 0.5 });
  assert.deepEqual(scoreOpenResponse('', ['photosynthesis'], 4), { awarded: 0, coverage: 0 });
  assert.deepEqual(scoreOpenResponse('anything', [], 4), { awarded: 0, coverage: 0 });
});

test('no answer key is present in the sealed envelope or the graded payload', async () => {
  const envelope = await sealedEnvelope();
  for (const leaked of ['SECRET-1', 'SECRET-2', 'seed-1', 'correctOptionIndex']) {
    assert.ok(!envelope.includes(leaked), `envelope leaked ${leaked}`);
  }
  const transaction = createMemoryGradingTransaction();
  const result = await gradeAttempt(await baseRequest(), transaction);
  const persisted = JSON.stringify(transaction.snapshot().attempts);
  for (const leaked of ['SECRET-1', 'SECRET-2', 'seed-1']) {
    assert.ok(!persisted.includes(leaked), `persisted result leaked ${leaked}`);
  }
  assert.ok(!JSON.stringify(result.itemResults).includes('SECRET'));
});
