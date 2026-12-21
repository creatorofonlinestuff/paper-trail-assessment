# 04 · Exam Security & Grading

> Code-complete blueprint for the zero-leak exam envelope, HMAC/Merkle
> commitments, the transactional grading pipeline and the PQ + SimHash
> free-response rubric grader.

## 1. Purpose & real-world problem solved

Grading material - answer keys, rubric weights, solution seeds - must never
reach a student's device, yet a student's submission must still be gradable
offline and verifiable later. Two problems, one design:

1. **Confidentiality + integrity.** The grading payload is sealed with
   per-attempt HKDF keys and AES-GCM-256; an HMAC commitment and a Merkle root
   make tampering and replay detectable without revealing any leaf.
2. **Trustworthy auto-marking.** Free-response answers are matched against
   rubric band centroids (PQ) with a deterministic confidence interval, while
   a 64-bit SimHash catches copied or colluded responses. The teacher always
   keeps the final mark through a recorded override.

## 2. Architecture & data flow

```
 Teacher paper + grading material
            │
            ▼
 sealExamEnvelope({ attemptId, secret, gradingPayload, examPayload })
   ├─ HKDF-SHA256 → per-attempt AES key + MAC key
   ├─ AES-GCM-256(canonicalJson(gradingPayload), AAD = header)
   ├─ commitment = HMAC-SHA256(macKey, header || ciphertext)
   └─ studentPayload = stripGradingFields(examPayload)
            │                              │
            ▼                              ▼
   SealedExamEnvelope (wire)       student paper (zero answer keys)
            │                              │
            │                              ▼
            │                     student answers + nonce
            ▼                              │
 openExamEnvelope(wire, secret) ◄───────────┘
   ├─ verify commitment (constant time)
   ├─ AES-GCM decrypt
   └─ validate SealedGradingMaterial
            │
            ▼
 gradeAttempt(request, transaction)
   ├─ reject replay (nonce)
   ├─ mcq | numeric | rubric_keywords | pending_review
   ├─ M-CIRT θ · Glicko-2 · DINA · Kalman · Markov · FSRS
   ├─ merkleRoot(item results) + chained audit log
   └─ one transaction: nonce + attempt + items + audit + fsrs
```

## 3. Public TypeScript contracts & equations

```ts
export interface SealedExamEnvelope {
  v: 1; attemptId: string; algorithm: 'AES-GCM-256'; kdf: 'HKDF-SHA256';
  salt: string; iv: string; ciphertext: string; commitment: string;
}

export interface SealOptions {
  attemptId: string; secret: string | Uint8Array; gradingPayload: unknown;
  examPayload?: unknown; salt?: Uint8Array; iv?: Uint8Array; nowMs?: number;
}
export interface SealResult { envelope: SealedExamEnvelope; wire: string; studentPayload: unknown; }
export interface OpenResult { attemptId: string; gradingPayload: unknown; openedAtMs: number; }
export interface LeakAudit { clean: boolean; gradingKeyPaths: string[]; forbiddenPaths: string[]; }
export interface MerkleProof { leaf: string; root: string; path: Array<{ sibling: string; side: 'left' | 'right' }>; }

export interface SealedGradingMaterial {
  version: 1;
  answerKeys: Record<string, { correctOptionIndex?: number; numericAnswer?: number; tolerance?: number; answerKey?: string; marks?: number; rubricKeywords?: string[] }>;
  rubricWeights?: Record<string, number[]>;
  solutionSeeds?: Record<string, string>;
}

export interface GradingRequest {
  attemptId: string; studentUid: string; nonce: string; secret: string | Uint8Array;
  envelope: string; responses: GradingResponse[]; items: AdaptiveBankItem[];
  prior?: GradingPrior; nowMs: number;
}

export class GradingRejectionError extends Error {
  readonly code: 'tampered' | 'replay' | 'invalid_envelope' | 'invalid_request';
  readonly audit: GradingAuditEntry[];
}

export interface TeacherOverride { criterionId: string; marks: number; teacherId: string; note: string; atMs?: number; }
export interface FreeResponseGrade {
  responseId: string; studentId?: string; rubricId: string; board: BoardFamily;
  criteria: CriterionGrade[]; totalAwarded: number; totalMax: number; percentage: number;
  simhash: string; integrity: IntegrityMatch[]; needsTeacherReview: boolean;
  gradedAtMs: number; overrides: TeacherOverride[];
}
```

**Governing equations**

- HKDF: `PRK = HMAC-SHA256(salt, IKM)`;
  `OKM = HMAC-SHA256(PRK, info ‖ 0x01)` (256-bit output).
- AES-GCM: `(ct, tag) = GCM_Enc(K_enc, IV, P, AAD = header)`.
- Commitment: `commit = HMAC-SHA256(K_mac, header ‖ "|" ‖ ct)`.
- Merkle: `leaf = SHA-256("papertrail:leaf:" + value)`,
  `node = SHA-256("papertrail:node:" + left + right)`.
- Item percent: `percent = 100 · Σ awarded / Σ maxMarks`.
- Keyword coverage: `coverage = hits / keywords`, `awarded = ½·round(2·coverage·marks)`.
- Free-response band match: `sim = max(0, cos(q, PQ.decode(code_band)))`.
- Wilson interval: `(p̂ + z²/2n ± z√(p̂(1−p̂)/n + z²/4n²)) / (1 + z²/n)`.
- SimHash similarity: `1 − popcount(h₁ ⊕ h₂)/64`.

## 4. Core reference implementation

### 4.1 Per-attempt keys, sealing and opening

```ts
async function attemptKeys(secret: Uint8Array, salt: Uint8Array, attemptId: string) {
  const prefix = `papertrail:attempt:${attemptId}`;
  const [encryption, mac] = await Promise.all([
    deriveBits(secret, salt, `${prefix}:aes-gcm`),
    deriveBits(secret, salt, `${prefix}:hmac`),
  ]);
  return { encryption, mac };
}

export async function sealExamEnvelope(options: SealOptions): Promise<SealResult> {
  const attemptId = String(options.attemptId || '').trim();
  if (!attemptId) throw new Error('An attempt id is required to seal an exam envelope.');
  const secret = secretBytes(options.secret);
  const salt = options.salt ? Uint8Array.from(options.salt) : randomBytes(16);
  const iv = options.iv ? Uint8Array.from(options.iv) : randomBytes(12);
  if (salt.length < 8) throw new Error('The HKDF salt must be at least 8 bytes.');
  if (iv.length !== 12) throw new Error('AES-GCM needs a 12-byte IV.');

  const { encryption, mac } = await attemptKeys(secret, salt, attemptId);
  const header = headerFor({
    v: ENVELOPE_VERSION, attemptId, algorithm: 'AES-GCM-256', kdf: 'HKDF-SHA256',
    salt: bytesToBase64Url(salt), iv: bytesToBase64Url(iv),
  });
  const aesKey = await crypto.subtle.importKey('raw', toBuffer(encryption), 'AES-GCM', false, ['encrypt']);
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: toBuffer(iv), additionalData: toBuffer(encoder().encode(header)) },
    aesKey,
    toBuffer(encoder().encode(canonicalJson(options.gradingPayload ?? null))),
  ));
  const ciphertextWire = bytesToBase64Url(ciphertext);
  const commitment = hex(await hmacSha256Bytes(mac, `${header}|${ciphertextWire}`));
  const envelope: SealedExamEnvelope = {
    v: 1, attemptId, algorithm: 'AES-GCM-256', kdf: 'HKDF-SHA256',
    salt: bytesToBase64Url(salt), iv: bytesToBase64Url(iv), ciphertext: ciphertextWire, commitment,
  };
  const studentPayload = options.examPayload === undefined ? undefined : stripGradingFields(options.examPayload);
  if (studentPayload !== undefined) {
    const audit = assertNoAnswerLeak(studentPayload);
    if (!audit.clean) throw new Error(`Refusing to seal: the student payload still exposes ${audit.gradingKeyPaths.join(', ')}.`);
  }
  return { envelope, wire: JSON.stringify(envelope), studentPayload };
}

export async function openExamEnvelope(wire: string | SealedExamEnvelope, secret: string | Uint8Array): Promise<OpenResult> {
  const envelope = typeof wire === 'string' ? JSON.parse(wire) : wire; // malformed JSON → "not valid JSON"
  if (envelope?.v !== 1 || envelope?.algorithm !== 'AES-GCM-256' || envelope?.kdf !== 'HKDF-SHA256') throw new Error('Unsupported exam envelope.');
  const { encryption, mac } = await attemptKeys(secretBytes(secret), base64UrlToBytes(envelope.salt), String(envelope.attemptId));
  const header = headerFor(envelope);
  const expected = hex(await hmacSha256Bytes(mac, `${header}|${envelope.ciphertext}`));
  if (!timingSafeEqualHex(expected, String(envelope.commitment || ''))) {
    throw new Error('The exam envelope commitment does not match; it was tampered with or the key is wrong.');
  }
  const aesKey = await crypto.subtle.importKey('raw', toBuffer(encryption), 'AES-GCM', false, ['decrypt']);
  const plaintext = new Uint8Array(await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: toBuffer(base64UrlToBytes(envelope.iv)), additionalData: toBuffer(encoder().encode(header)) },
    aesKey,
    toBuffer(base64UrlToBytes(envelope.ciphertext)),
  ));
  return { attemptId: envelope.attemptId, gradingPayload: JSON.parse(decoder().decode(plaintext)), openedAtMs: Date.now() };
}
```

### 4.2 The leak guard and Merkle proofs

```ts
const GRADING_KEY_PATTERN =
  /^(answer_?key|correct_?(answer|option|index|choice)|solution|worked_solution|solution_seed|markscheme|mark_?scheme|rubric|rubric_weights?|criteria|criteria_json|grading|grading_key|grader_notes|examiner_notes|model_answer|distractor_rationales?|seed)$/i;

export function stripGradingFields(payload: unknown): unknown {
  if (Array.isArray(payload)) return payload.map(stripGradingFields);
  if (payload === null || typeof payload !== 'object') return payload;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(payload as Record<string, unknown>)) {
    if (isGradingKey(key)) continue;
    out[key] = stripGradingFields(value);
  }
  return out;
}

export function findGradingKeys(payload: unknown, path = ''): string[] {
  if (Array.isArray(payload)) return payload.flatMap((item, index) => findGradingKeys(item, `${path}[${index}]`));
  if (payload === null || typeof payload !== 'object') return [];
  return Object.entries(payload as Record<string, unknown>).flatMap(([key, value]) => {
    const here = path ? `${path}.${key}` : key;
    return isGradingKey(key) ? [here, ...findGradingKeys(value, here)] : findGradingKeys(value, here);
  });
}

export function assertNoAnswerLeak(payload: unknown, forbidden: readonly string[] = []): LeakAudit {
  const gradingKeyPaths = findGradingKeys(payload);
  const forbiddenPaths = findForbiddenLeaks(payload, forbidden);
  return { clean: gradingKeyPaths.length === 0 && forbiddenPaths.length === 0, gradingKeyPaths, forbiddenPaths };
}
```

Merkle root folds pairs bottom-up, duplicating an odd node; `merkleProof`
records each sibling and side, and `verifyMerkleProof` recomputes the root in
constant memory.

### 4.3 Deterministic open-response scoring and the transactional pipeline

```ts
export function scoreOpenResponse(text: string, keywords: readonly string[], marks: number): { awarded: number; coverage: number } {
  const haystack = normalizeText(text);
  const needles = keywords.map(normalizeText).filter(Boolean);
  if (!needles.length || !haystack) return { awarded: 0, coverage: 0 };
  const hits = needles.filter((needle) => haystack.includes(needle)).length;
  const coverage = hits / needles.length;
  const awarded = Math.round(coverage * marks * 2) / 2;
  return { awarded: Math.min(marks, awarded), coverage: Number(coverage.toFixed(4)) };
}

async function appendAudit(chain: GradingAuditEntry[], at: number, event: string, detail: string): Promise<void> {
  const previous = chain[chain.length - 1]?.hash || 'genesis';
  chain.push({ at, event, detail, hash: await sha256Hex(`${previous}|${at}|${event}|${detail}`) });
}

export async function gradeAttempt(request: GradingRequest, transaction: GradingTransaction): Promise<GradingResult> {
  const attemptId = String(request?.attemptId || '').trim();
  const studentUid = String(request?.studentUid || '').trim();
  const nonce = String(request?.nonce || '').trim();
  if (!attemptId || !studentUid || !nonce) throw new GradingRejectionError('invalid_request', 'attemptId, studentUid and nonce are required.');
  const audit: GradingAuditEntry[] = [];
  await appendAudit(audit, request.nowMs, 'submission_received', `attempt=${attemptId}`);

  let material: SealedGradingMaterial;
  try {
    const opened = await openExamEnvelope(request.envelope, request.secret, { nowMs: request.nowMs });
    await appendAudit(audit, request.nowMs, 'envelope_verified', `attempt=${attemptId}`);
    material = validateMaterial(opened.gradingPayload);
  } catch (error) {
    await appendAudit(audit, request.nowMs, 'envelope_rejected', (error as Error)?.message || 'open failed');
    if (error instanceof GradingRejectionError) throw error;
    throw new GradingRejectionError('tampered', 'The exam envelope was rejected.', audit);
  }

  return transaction.run(async (store) => {
    if (await store.hasNonce(nonce)) {
      await appendAudit(audit, request.nowMs, 'replay_rejected', `nonce=${nonce}`);
      throw new GradingRejectionError('replay', 'This submission nonce was already used.', audit);
    }
    await store.saveNonce(nonce, attemptId);
    const itemsById = new Map((request.items || []).map((item) => [String(item.id), item]));
    const itemResults = (request.responses || []).map((response) =>
      gradeResponse(response, material.answerKeys[String(response.itemId)], itemsById.get(String(response.itemId))),
    );
    const awardedMarks = itemResults.reduce((sum, result) => sum + result.awarded, 0);
    const totalMarks = itemResults.reduce((sum, result) => sum + result.maxMarks, 0);
    const percent = totalMarks > 0 ? Number(((awardedMarks / totalMarks) * 100).toFixed(2)) : 0;
    // θ (M-CIRT), Glicko-2, DINA, Kalman, Markov and FSRS all update from the same graded items…
    const merkle = await merkleRoot(itemResults.map((r) => `${r.itemId}:${r.awarded}:${r.maxMarks}:${r.correct}`));
    const result: GradingResult = { attemptId, studentUid, nonce, awardedMarks, totalMarks, percent, merkleRoot: merkle, audit, /* …θ, glicko, dina, growth, markov, fsrs, itemResults */ } as GradingResult;
    await appendAudit(audit, request.nowMs, 'graded', `percent=${percent};merkle=${merkle.slice(0, 16)}`);
    await store.saveAttempt({ attemptId, studentUid, percent, awardedMarks, totalMarks, merkleRoot: merkle, payload: result });
    await store.saveItemResults(attemptId, itemResults);
    await store.saveAudit(attemptId, audit);
    await store.saveFsrs(studentUid, result.fsrs);
    return result;
  });
}
```

`createSqlGradingTransaction(query)` wraps the same store in
`BEGIN / COMMIT / ROLLBACK` over the PGlite pool.

### 4.4 Free-response grading and teacher override

```ts
const criteria: CriterionGrade[] = input.rubric.criteria.map((criterion) => {
  const model = centroids.criteria.find((entry) => entry.criterionId === criterion.id);
  if (!model) throw new Error(`The centroid model is missing criterion ${criterion.id}.`);
  const scored = model.bands
    .map((band) => ({ band, similarity: bandSimilarity(query, band, quantizer) }))
    .sort((left, right) => right.similarity - left.similarity || right.band.marks - left.band.marks);
  const top = scored[0];
  const runnerUp = scored[1];
  const interval = wilsonInterval(top.similarity * tokenCount, tokenCount);
  const width = interval.high - interval.low;
  const margin = Number((top.similarity - (runnerUp?.similarity ?? 0)).toFixed(4));
  const needsReview = width > 1 - reviewConfidence || margin < 0.05 || top.similarity < 0.35 || tokenCount < 8;
  const awarded = top.similarity < 0.3 ? 0 : Math.min(criterion.maxMarks, top.band.marks);
  return {
    criterionId: criterion.id, criterionName: criterion.name, awarded, maxMarks: criterion.maxMarks,
    bandLabel: top.band.label, similarity: top.similarity,
    confidenceLow: interval.low, confidenceHigh: interval.high, confidence: Number((1 - width).toFixed(4)),
    needsReview,
    rationale: `Best match ${top.band.label} (${top.band.marks}/${criterion.maxMarks}) at ${top.similarity.toFixed(2)} similarity…`,
    evidenceTerms: overlapTerms(input.text, top.band.descriptor),
    topBands: scored.slice(0, 3).map((entry) => ({ label: entry.band.label, marks: entry.band.marks, similarity: entry.similarity })),
  };
});

export function applyTeacherOverride(grade: FreeResponseGrade, override: TeacherOverride): FreeResponseGrade {
  const criterion = grade.criteria.find((entry) => entry.criterionId === override?.criterionId);
  if (!criterion) throw new Error(`Unknown criterion ${override?.criterionId}.`);
  const marks = Number(override.marks);
  if (!Number.isFinite(marks) || marks < 0 || marks > criterion.maxMarks) throw new RangeError(`Override marks must be within 0..${criterion.maxMarks}.`);
  if (!String(override.teacherId || '').trim()) throw new Error('An override needs a teacher id.');
  if (!String(override.note || '').trim()) throw new Error('An override needs a short note.');
  const recorded = { ...override, marks, atMs: Number(override.atMs) || grade.gradedAtMs };
  const criteria = grade.criteria.map((entry) => entry.criterionId === recorded.criterionId ? { ...entry, awarded: marks, override: recorded } : entry);
  return recomputeGrade({ ...grade, criteria, overrides: [...grade.overrides.filter((entry) => entry.criterionId !== recorded.criterionId), recorded] });
}
```

## 5. Failure modes, fallbacks & test invariants

| Failure | Fallback | Guard |
|---|---|---|
| Wrong secret | Commitment mismatch, typed rejection | `assert.rejects(..., /commitment does not match/)` |
| Tampered ciphertext / swapped attempt id | Commitment mismatch | same assertion |
| Malformed JSON | `"not valid JSON"` error | `assert.rejects(..., /not valid JSON/)` |
| Unknown envelope version | `"Unsupported exam envelope"` | `assert.rejects(..., /Unsupported exam envelope/)` |
| Unsanitized student payload | Seal refuses | `assert.equal(raw.clean, false)` |
| Nested grading keys | Detected by path | `assert.deepEqual(findGradingKeys(payload), ['questions[0].rubric', ...])` |
| Replayed nonce | `GradingRejectionError('replay')`, no writes | `assert.equal(transaction.snapshot().attempts.length, 1)` |
| Storage failure mid-transaction | Full rollback | `assert.deepEqual(snapshot.nonces, [])` |
| Malformed grading material | `invalid_envelope` | `assert.equal(transaction.snapshot().nonces.length, 0)` |
| Short free response | Forced teacher review | `assert.ok(grade.criteria.every((c) => c.needsReview))` |
| Low-confidence band | `needsReview` flag, no silent guess | Wilson interval in the grade |
| Copied peer answer | SimHash match, `plagiarism`/`collusion` | `assert.ok(kinds.includes('r3:collusion'))` |
| Bad override | Throws before mutating | `assert.throws(..., RangeError)` |

Exact assertions:

```ts
// examEnvelope.test.ts
assert.equal(sealed.envelope.algorithm, 'AES-GCM-256');
assert.ok(!sealed.wire.includes('TOP-SECRET'));
assert.deepEqual(findGradingKeys(student), []);
assert.equal(assertNoAnswerLeak(student, ['TOP-SECRET-MARKSCHEME']).clean, true);
assert.notEqual(left.envelope.commitment, right.envelope.commitment);
assert.equal(repeat.wire, left.wire);              // same salt+iv → identical
assert.deepEqual(clean, { clean: true, gradingKeyPaths: [], forbiddenPaths: [] });
// gradingPipeline.test.ts
assert.equal(result.awardedMarks, 2 + 4 + 3 + 4);
assert.deepEqual(result.itemResults.map((e) => e.method), ['mcq', 'mcq', 'numeric', 'rubric_keywords']);
assert.equal(result.percent, 100);
assert.ok(result.growth.payload.length < 150);
assert.ok(result.markov.expectedSteps.length === 3);
// freeResponseGrader.test.ts
assert.ok(strong.criteria[0].awarded > weak.criteria[0].awarded);
assert.equal(overridden.criteria[0].override?.teacherId, 'teacher-1');
```

Run:

```bash
npx tsx --test src/lib/security/examEnvelope.test.ts src/lib/security/gradingPipeline.test.ts src/lib/exam/freeResponseGrader.test.ts
```
