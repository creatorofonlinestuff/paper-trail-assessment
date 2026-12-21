import test from 'node:test';
import assert from 'node:assert/strict';
import {
  assertNoAnswerLeak,
  canonicalJson,
  findForbiddenLeaks,
  findGradingKeys,
  hmacSha256,
  merkleProof,
  merkleRoot,
  openExamEnvelope,
  sealExamEnvelope,
  stripGradingFields,
  verifyMerkleProof,
} from './examEnvelope';

const paper = {
  id: 'paper-1',
  title: 'Biology Paper 2',
  answer_key: 'TOP-SECRET-MARKSCHEME',
  questions: [
    {
      id: 'q1',
      prompt: 'Explain osmosis.',
      marks: 4,
      answer_key: 'water moves down its potential gradient',
      rubric: { bands: [1, 2, 3, 4], weight: 0.6 },
      options: [{ text: 'A', correct: true, correct_answer: 'A' }],
      seed: 'solution-seed-1',
    },
    {
      id: 'q2',
      prompt: 'Draw the forces.',
      marks: 2,
      solution: 'N up, mg down',
      criteria_json: [{ criterion_id: 'c1', max_marks: 2 }],
    },
  ],
};

const gradingPayload = {
  version: 1,
  keys: paper.questions.map((question) => ({ id: question.id, answer: question.answer_key || question.solution })),
  rubricWeights: { q1: [0.1, 0.2, 0.3, 0.4] },
};

test('envelope seals and opens the grading payload', async () => {
  const sealed = await sealExamEnvelope({ attemptId: 'attempt-1', secret: 'server-secret', gradingPayload });
  assert.equal(sealed.envelope.algorithm, 'AES-GCM-256');
  assert.equal(sealed.envelope.kdf, 'HKDF-SHA256');
  assert.ok(!sealed.wire.includes('TOP-SECRET'));
  assert.ok(!sealed.wire.includes('rubricWeights'));
  const opened = await openExamEnvelope(sealed.wire, 'server-secret', { nowMs: 1234 });
  assert.equal(opened.attemptId, 'attempt-1');
  assert.deepEqual(opened.gradingPayload, gradingPayload);
  assert.equal(opened.openedAtMs, 1234);
});

test('student payload exposes zero answer keys anywhere', async () => {
  const sealed = await sealExamEnvelope({
    attemptId: 'attempt-2',
    secret: new TextEncoder().encode('server-secret'),
    gradingPayload,
    examPayload: paper,
  });
  const student = sealed.studentPayload as typeof paper & { questions: Array<Record<string, unknown>> };
  assert.equal(student.title, paper.title);
  assert.equal(student.questions.length, 2);
  assert.equal(student.questions[0].prompt, 'Explain osmosis.');
  assert.equal(student.questions[0].marks, 4);

  assert.deepEqual(findGradingKeys(student), []);
  const audit = assertNoAnswerLeak(student, ['TOP-SECRET-MARKSCHEME', 'water moves down', 'solution-seed-1']);
  assert.equal(audit.clean, true);
  const wire = JSON.stringify(student);
  for (const forbidden of ['TOP-SECRET-MARKSCHEME', 'water moves down', 'solution-seed-1', 'N up, mg down', 'answer_key', 'criteria_json', 'rubric']) {
    assert.ok(!wire.includes(forbidden), `leaked ${forbidden}`);
  }
  // The original payload is untouched.
  assert.equal(paper.answer_key, 'TOP-SECRET-MARKSCHEME');
  assert.equal(paper.questions[0].answer_key, 'water moves down its potential gradient');
});

test('a wrong secret or a tampered ciphertext cannot open the envelope', async () => {
  const sealed = await sealExamEnvelope({ attemptId: 'attempt-3', secret: 'right-secret', gradingPayload });
  await assert.rejects(() => openExamEnvelope(sealed.wire, 'wrong-secret'), /commitment does not match/);

  const tampered = { ...sealed.envelope, ciphertext: `${sealed.envelope.ciphertext.slice(0, -4)}AAAA` };
  await assert.rejects(() => openExamEnvelope(tampered, 'right-secret'), /commitment does not match/);

  const swapped = { ...sealed.envelope, attemptId: 'attempt-4' };
  await assert.rejects(() => openExamEnvelope(swapped, 'right-secret'), /commitment does not match/);

  await assert.rejects(() => openExamEnvelope('not-json', 'right-secret'), /not valid JSON/);
  await assert.rejects(
    () => openExamEnvelope(JSON.stringify({ ...sealed.envelope, v: 9 }), 'right-secret'),
    /Unsupported exam envelope/,
  );
});

test('per-attempt keys make envelopes non-interchangeable, and injected IVs make them reproducible', async () => {
  const salt = new Uint8Array(16).fill(7);
  const iv = new Uint8Array(12).fill(9);
  const left = await sealExamEnvelope({ attemptId: 'attempt-a', secret: 'secret', gradingPayload, salt, iv });
  const right = await sealExamEnvelope({ attemptId: 'attempt-b', secret: 'secret', gradingPayload, salt, iv });
  assert.notEqual(left.envelope.ciphertext, right.envelope.ciphertext);
  assert.notEqual(left.envelope.commitment, right.envelope.commitment);

  const repeat = await sealExamEnvelope({ attemptId: 'attempt-a', secret: 'secret', gradingPayload, salt, iv });
  assert.equal(repeat.wire, left.wire);
});

test('the leak guard rejects an unsanitized payload and sanitization clears it', async () => {
  const raw = assertNoAnswerLeak(paper, ['TOP-SECRET-MARKSCHEME']);
  assert.equal(raw.clean, false);
  assert.ok(raw.gradingKeyPaths.includes('answer_key'));
  assert.ok(raw.gradingKeyPaths.includes('questions[0].rubric'));
  assert.ok(raw.forbiddenPaths.length > 0);

  const sanitized = stripGradingFields(paper);
  const clean = assertNoAnswerLeak(sanitized);
  assert.deepEqual(clean, { clean: true, gradingKeyPaths: [], forbiddenPaths: [] });

  const sealed = await sealExamEnvelope({ attemptId: 'attempt-5', secret: 'secret', gradingPayload, examPayload: paper });
  assert.equal((sealed.studentPayload as any).questions[0].id, 'q1');
});

test('grading-key detection walks arrays and nested objects', () => {
  const payload = { questions: [{ id: 'q', rubric: { bands: [] } }, { criteria_json: [] }], meta: { markscheme: 'x', title: 't' } };
  assert.deepEqual(findGradingKeys(payload), [
    'questions[0].rubric',
    'questions[1].criteria_json',
    'meta.markscheme',
  ]);
  assert.deepEqual(findGradingKeys({ ok: 1 }), []);
  assert.deepEqual(findForbiddenLeaks({ a: [{ b: 'hidden TOKEN here' }] }, ['token']), ['a[0].b']);
  assert.deepEqual(findForbiddenLeaks({ tokenField: 1 }, ['token']), ['tokenField']);
  assert.deepEqual(findForbiddenLeaks({ a: 1 }, []), []);
});

test('canonical JSON is key-order independent', () => {
  assert.equal(canonicalJson({ b: 2, a: [1, { d: 4, c: 3 }] }), canonicalJson({ a: [1, { c: 3, d: 4 }], b: 2 }));
  assert.equal(canonicalJson(null), 'null');
  assert.equal(canonicalJson('x'), '"x"');
});

test('HMAC-SHA256 matches the published vector', async () => {
  assert.equal(
    await hmacSha256('key', 'The quick brown fox jumps over the lazy dog'),
    'f7bc83f430538424b13298e6aa6fb143ef4d59a14946175997479dbc2d1a3cd8',
  );
});

test('Merkle commitments prove any leaf without revealing the others', async () => {
  const leaves = ['q1:answer', 'q2:answer', 'q3:answer', 'q4:answer', 'q5:answer'];
  const root = await merkleRoot(leaves);
  assert.match(root, /^[0-9a-f]{64}$/);
  for (let index = 0; index < leaves.length; index += 1) {
    const proof = await merkleProof(leaves, index);
    assert.equal(proof.root, root);
    assert.equal(await verifyMerkleProof(proof), true);
    const tampered = { ...proof, leaf: `${proof.leaf}-tampered` };
    assert.equal(await verifyMerkleProof(tampered), false);
  }
  await assert.rejects(() => merkleProof([], 0), /at least one leaf/);
  await assert.rejects(() => merkleProof(leaves, 9), RangeError);
});
