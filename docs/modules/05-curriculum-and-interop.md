# 05 · Curriculum & Interop

> Code-complete blueprint for polymorphic board rules (MYP/DP/AP/IGCSE/custom),
> CSR-compressed gradebooks, QTI 2.1 packages and LTI 1.3 Advantage passback.

## 1. Purpose & real-world problem solved

The same paper can be graded by an IB MYP teacher, an AP coordinator or a
school with its own boundaries. The engine must:

1. Turn criterion levels into one board grade with a declarative definition
   (no `if (board === 'myp')` scattered through the UI).
2. Ship a whole gradebook over the wire without megabytes of zero cells.
3. Move papers and grades in and out of Moodle, Canvas, ManageBac or any LMS
   using the standards they already speak - QTI 2.1 and LTI 1.3 Advantage.

## 2. Architecture & data flow

```
 criterion scores ──► BoardDefinition (criteria, rule, boundaries)
                              │
                              ▼
                     aggregateBoardGrade
                     ├─ clamp levels
                     ├─ sum | weighted % | single %
                     └─ boundary lookup (percent or points)
                              │
                              ▼
                      BoardGradeResult { grade, percent, warnings }

 gradebook cells ──► buildCsr ──► CsrMatrix ──► encodeCsr ──► wire JSON
                                     │
                                     ├─ rowSlice  O(1)
                                     └─ getCell   O(log nnz_i)

 paper ──► QtiAssessment ──► exportQtiAssessment ──► { manifest, test, items[] }
                                   ▲
                                   └── importQtiAssessment round-trip

 grade ──► AgsScore ──► RS256 JWT ──► LMS line item
                          ▲
                          └── verifyJwtRs256 (issuer, audience, exp, nonce)
```

## 3. Public TypeScript contracts & equations

```ts
export type BoardId = 'ib_myp' | 'ib_dp' | 'ap' | 'igcse' | 'custom';
export type AggregationRule = 'sum_criteria' | 'weighted_percent' | 'single_percent';

export interface BoardDefinition {
  id: BoardId; name: string;
  criteria: Array<{ id: string; name: string; maxLevel: number; weight?: number; required?: boolean }>;
  rule: AggregationRule;
  maxPoints?: number;
  boundaries: GradeBoundary[];          // { min, grade, label? }
  boundaryBasis?: 'percent' | 'points';
  rubricHint: string;
  isCustom?: boolean;
}

export interface BoardGradeResult {
  board: BoardId; boardName: string; grade: string; label: string;
  percent: number; points: number; maxPoints: number;
  criteria: CriterionResult[]; warnings: string[];
}

export interface CsrMatrix {
  v: 1; encoding: 'csr'; rows: number; cols: number;
  rowIds: string[]; colIds: string[];
  values: number[]; colIndices: number[]; rowPtr: number[];
}

export interface QtiItem {
  id: string; title: string; prompt: string;
  questionType: 'multiple_choice' | 'extended_text' | 'short_answer' | 'numeric' | 'true_false';
  marks: number; options: string[]; correctOptionIndex?: number; correctAnswer?: string;
  stimulus?: { title: string; text: string };
  diagramSvg?: string; diagramSeed?: string;
  rubric: Array<{ criterion: string; maxMarks: number; descriptor?: string }>;
  metadata: Record<string, string>;
}
export interface QtiAssessment { id: string; title: string; items: QtiItem[]; metadata: Record<string, string>; }
export interface QtiPackage { manifest: string; test: string; items: Record<string, string>; }

export interface AgsScore {
  userId: string; scoreGiven: number; scoreMaximum: number; comment: string;
  timestamp: string; activityProgress: 'Initialized' | 'Started' | 'Submitted';
  gradingProgress: 'FullyGraded' | 'Pending' | 'PendingManual';
}
```

**Governing equations**

- MYP: `percent = points / maxPoints · 100`, grade from raw points (26 → 7).
- Weighted boards:
  `percent = Σ (level_i / max_i · 100 · w_i) / Σ w_i`.
- Single-percent boards: `percent = level₀ / max₀ · 100`.
- CSR: `nnz = |values|`, `density = nnz / (rows·cols)`,
  `rowPtr[r+1] = rowPtr[r] + nnz_r`, cell lookup binary-searches
  `colIndices[rowPtr[r] .. rowPtr[r+1])`.
- Wire reduction: `1 − bytes(CSR) / bytes(verbose nested JSON)`.
- QTI escaping: `& → &amp;`, `< → &lt;`, `> → &gt;`, `" → &quot;`, `' → &apos;`.
- RS256 signing input: `base64url(header) ‖ "." ‖ base64url(claims)`;
  signature `RSASSA-PKCS1-v1_5-SHA256(signingInput)`.
- AGS validation: `0 ≤ scoreGiven ≤ scoreMaximum`, `scoreMaximum > 0`.

## 4. Core reference implementation

### 4.1 Board aggregation

```ts
export function aggregateBoardGrade(boardId: string, scores: readonly CriterionInput[]): BoardGradeResult {
  const board = getBoardDefinition(boardId);
  const warnings: string[] = [];
  const byId = new Map(scores.map((score) => [String(score.criterionId), Number(score.level)]));
  const known = new Set(board.criteria.map((criterion) => criterion.id));
  for (const id of byId.keys()) if (!known.has(id)) warnings.push(`Ignored unknown criterion ${id}.`);

  const criteria: CriterionResult[] = board.criteria.map((criterion) => {
    const provided = byId.get(criterion.id);
    const missing = provided === undefined || !Number.isFinite(provided);
    const level = missing ? 0 : Math.max(0, Math.min(criterion.maxLevel, provided));
    if (missing && criterion.required !== false) warnings.push(`Criterion ${criterion.id} was not scored; counted as 0.`);
    return {
      criterionId: criterion.id, name: criterion.name, level,
      maxLevel: criterion.maxLevel, weight: Number(criterion.weight ?? 1),
      percent: Number(((level / criterion.maxLevel) * 100).toFixed(2)), missing,
    };
  });

  const points = criteria.reduce((sum, criterion) => sum + criterion.level, 0);
  const weightSum = criteria.reduce((sum, criterion) => sum + criterion.weight, 0) || 1;
  const maxPoints = board.maxPoints ?? criteria.reduce((sum, criterion) => sum + criterion.maxLevel, 0);
  const weightedPercent =
    board.rule === 'sum_criteria' ? (points / Math.max(1, maxPoints)) * 100
    : board.rule === 'single_percent' ? criteria[0]?.percent ?? 0
    : criteria.reduce((sum, criterion) => sum + criterion.percent * criterion.weight, 0) / weightSum;
  const percent = Number(Math.max(0, Math.min(100, weightedPercent)).toFixed(2));
  const basis = board.boundaryBasis === 'points' ? points : percent;
  const boundary = gradeFor(basis, board.boundaries);
  return { board: board.id, boardName: board.name, grade: boundary.grade, label: boundary.label || '', percent, points, maxPoints, criteria, warnings };
}
```

Board definitions are declarative data registered at boot; `registerBoard`
sorts boundaries descending, clamps `maxLevel ≥ 1` and weights `≥ 0`.
`convertGrade(from, to, percent)` normalizes point-based boundaries to a
percentage so MYP can be compared with DP/AP/IGCSE.

### 4.2 CSR compression

```ts
export function buildCsr(
  entries: readonly CsrEntry[],
  options: { rows: number; cols: number; rowIds?: string[]; colIds?: string[] } = { rows: 0, cols: 0 },
): CsrMatrix {
  const rows = assertNonNegativeInteger(options.rows, 'rows');
  const cols = assertNonNegativeInteger(options.cols, 'cols');
  const byCoordinate = new Map<number, number>();
  for (const entry of entries || []) {
    const row = Math.trunc(Number(entry?.row));
    const col = Math.trunc(Number(entry?.col));
    const value = Number(entry?.value);
    if (!Number.isFinite(value) || value === 0) continue;
    if (row < 0 || row >= rows || col < 0 || col >= cols) throw new Error(`Entry (${row}, ${col}) is outside the ${rows}x${cols} matrix.`);
    const key = row * Math.max(1, cols) + col;
    byCoordinate.set(key, (byCoordinate.get(key) || 0) + value);
  }
  const sorted = [...byCoordinate.entries()]
    .map(([key, value]) => ({ row: Math.floor(key / Math.max(1, cols)), col: key % Math.max(1, cols), value }))
    .filter((entry) => entry.value !== 0)
    .sort((left, right) => left.row - right.row || left.col - right.col);
  const rowPtr = new Array<number>(rows + 1).fill(0);
  const colIndices: number[] = [];
  const values: number[] = [];
  for (const entry of sorted) { colIndices.push(entry.col); values.push(entry.value); rowPtr[entry.row + 1] += 1; }
  for (let row = 0; row < rows; row += 1) rowPtr[row + 1] += rowPtr[row];
  const rowIds = options.rowIds ? options.rowIds.slice(0, rows).map(String) : Array.from({ length: rows }, (_, i) => `r${i}`);
  const colIds = options.colIds ? options.colIds.slice(0, cols).map(String) : Array.from({ length: cols }, (_, i) => `c${i}`);
  return { v: 1, encoding: 'csr', rows, cols, rowIds, colIds, values, colIndices, rowPtr };
}

export function getCell(matrix: CsrMatrix, row: number, col: number): number {
  if (row < 0 || row >= matrix.rows || col < 0 || col >= matrix.cols) return 0;
  let low = matrix.rowPtr[row];
  let high = matrix.rowPtr[row + 1] - 1;
  while (low <= high) {
    const mid = (low + high) >>> 1;
    const value = matrix.colIndices[mid];
    if (value === col) return matrix.values[mid];
    if (value < col) low = mid + 1;
    else high = mid - 1;
  }
  return 0;
}
```

`validateCsr` enforces monotonically increasing `rowPtr`, sorted in-range
columns per row and `rowPtr[rows] === nnz`. `encodeCsr`/`decodeCsr` are the
versioned wire format; `/api/cloud/assessments/:id/matrix` returns it with
`X-Grading-Matrix-Encoding: csr-v1`.

### 4.3 QTI 2.1 export

```ts
export function exportQtiAssessment(assessment: QtiAssessment): QtiPackage {
  const items: Record<string, string> = {};
  for (const item of assessment.items) items[item.id] = exportQtiItem(item);

  const itemRefs = assessment.items.map((item) =>
    `<assessmentItemRef identifier="${escapeXml(item.id)}" href="items/${escapeXml(item.id)}.xml" />`).join('');
  const test = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<assessmentTest ${QTI_NAMESPACES} identifier="${escapeXml(assessment.id)}" title="${escapeXml(assessment.title)}">`,
    `<testPart identifier="part_1" navigationMode="linear" submissionMode="individual">`,
    `<assessmentSection identifier="section_1" title="${escapeXml(assessment.title)}" visible="true">`,
    itemRefs,
    `</assessmentSection>`,
    `</testPart>`,
    `</assessmentTest>`,
  ].join('');

  const resources = Object.keys(items).map((id) =>
    `<resource identifier="${escapeXml(id)}" type="imsqti_item_xmlv2p1" href="items/${escapeXml(id)}.xml"><file href="items/${escapeXml(id)}.xml" /></resource>`).join('');
  const manifest = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<manifest xmlns="http://www.imsglobal.org/xsd/imscp_v1p1" identifier="${escapeXml(assessment.id)}">`,
    `<metadata><schema>QTIv2.1</schema><schemaversion>2.1</schemaversion></metadata>`,
    `<organizations />`,
    `<resources>`,
    `<resource identifier="${escapeXml(assessment.id)}_test" type="imsqti_test_xmlv2p1" href="assessment.xml"><file href="assessment.xml" /></resource>`,
    resources,
    `</resources>`,
    `</manifest>`,
  ].join('');
  return { manifest, test, items };
}
```

Each item carries `responseDeclaration`, `outcomeDeclaration` (`SCORE`,
`MAXSCORE`), a rubric table, the body (prompt, choices, stimulus div, diagram
SVG with its PCG64 seed as a data attribute) and `papertrail:meta` rows.
The package is a pure-string trio, so it zips and round-trips without a DOM.

### 4.4 LTI 1.3 signing, verification and AGS passback

```ts
export async function signJwtRs256(
  claims: Record<string, unknown>, privateKeyJwk: JsonWebKey, options: { kid: string; typ?: string } = { kid: '' },
): Promise<string> {
  const header = { alg: 'RS256', typ: options.typ || 'JWT', kid: options.kid };
  const signingInput = `${encodeJwtSegment(header)}.${encodeJwtSegment(claims)}`;
  const key = await importRsaKey(privateKeyJwk, 'sign');
  const signature = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, encoder().encode(signingInput));
  return `${signingInput}.${bytesToBase64Url(new Uint8Array(signature))}`;
}

export async function verifyJwtRs256(token: string, publicKeyJwk: JsonWebKey, options: Lti13VerifyOptions): Promise<Lti13Verification> {
  const parts = String(token || '').split('.');
  if (parts.length !== 3) return { ok: false, reason: 'A JWT must have three segments.' };
  const header = decodeJwtSegment(parts[0]);
  const claims = decodeJwtSegment(parts[1]) as Lti13Claims;
  if (header.alg !== 'RS256') return { ok: false, reason: `Unsupported JWT algorithm ${String(header.alg)}.` };
  const key = await importRsaKey(publicKeyJwk, 'verify');
  const valid = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, toBuffer(base64UrlToBytes(parts[2])), encoder().encode(`${parts[0]}.${parts[1]}`));
  if (!valid) return { ok: false, reason: 'The JWT signature is invalid.' };
  const now = Number(options.nowSeconds) || Math.floor(Date.now() / 1000);
  const skew = Math.max(0, Number(options.clockSkewSeconds) || 0);
  if (Number(claims.exp) + skew < now) return { ok: false, reason: 'The JWT is expired.' };
  if (Number(claims.iat) > now + skew) return { ok: false, reason: 'The JWT was issued in the future.' };
  if (claims.iss !== options.issuer) return { ok: false, reason: `Unexpected issuer ${String(claims.iss)}.` };
  const audience = Array.isArray(claims.aud) ? claims.aud.map(String) : [String(claims.aud)];
  if (!audience.includes(options.clientId)) return { ok: false, reason: 'The JWT audience does not include this client.' };
  if (options.nonce !== undefined && claims.nonce !== options.nonce) return { ok: false, reason: 'The JWT nonce does not match the launch.' };
  return { ok: true, claims };
}

export function buildAgsScore(input: Partial<AgsScore> & { userId: string; scoreGiven: number; scoreMaximum: number }): AgsScore {
  const maximum = Number(input.scoreMaximum);
  const given = Number(input.scoreGiven);
  if (!(maximum > 0)) throw new Error('scoreMaximum must be positive.');
  if (!Number.isFinite(given) || given < 0 || given > maximum) throw new Error('scoreGiven must be within [0, scoreMaximum].');
  if (!input.userId) throw new Error('A score needs a userId.');
  return {
    userId: String(input.userId), scoreGiven: given, scoreMaximum: maximum,
    comment: String(input.comment || ''), timestamp: input.timestamp || new Date().toISOString(),
    activityProgress: input.activityProgress || 'Submitted',
    gradingProgress: input.gradingProgress || 'FullyGraded',
  };
}
```

`createAgsGradePassback` wraps the score in a signed JWT whose body carries
the `https://purl.imsglobal.org/spec/lti-ags/claim/score` claim, so the platform
can verify the grade before accepting it.

## 5. Failure modes, fallbacks & test invariants

| Failure | Fallback | Guard |
|---|---|---|
| Unknown board id | Throws `Unknown curriculum board` | registry lookup |
| Level above max | Clamped | `assert.equal(criterion.level, max)` |
| Missing criterion | Counted as 0 + warning | `warnings` non-empty |
| Unknown criterion | Ignored + warning | `assert.match(warnings[0], /Ignored unknown/)` |
| Custom board without criteria | `registerBoard` throws | validation |
| CSR coordinate outside shape | Throws `/outside/` | `assert.throws(...)` |
| CSR unsorted/out-of-range | `validateCsr` lists issues; `encodeCsr` refuses | `assert.deepEqual(validateCsr(matrix), [])` |
| Corrupt QTI XML | Strict parser throws (mismatched/unclosed/multiple roots) | `assert.throws(() => parseXml('<root><child></root>'), /Mismatched/)` |
| Wrong QTI root | Throws `Expected assessmentItem/assessmentTest` | `assert.throws(..., /Expected assessmentItem/)` |
| Tampered LTI JWT | Signature check fails | `assert.equal(verification.ok, false)` |
| Expired/wrong audience LTI JWT | Reason returned, no throw | `reason` matches |
| Invalid AGS score | Throws before signing | `assert.throws(() => buildAgsScore({...}))` |

Exact assertions:

```ts
// boardEngine.test.ts
assert.equal(perfect.points, 32);
assert.equal(perfect.percent, 100);
assert.equal(perfect.grade, '7');
assert.equal(middle.points, 16);
assert.equal(middle.grade, '4');
assert.equal(dpMid.percent, 50);
assert.equal(dpMid.grade, '4');
// csrMatrix.test.ts
assert.deepEqual(matrix.values, [2, 7, 7]);
assert.deepEqual(matrix.colIndices, [0, 2, 3]);
assert.deepEqual(matrix.rowPtr, [0, 2, 2, 3]);
assert.equal(slice.values, matrix.values);
assert.throws(() => rowSlice(matrix, -1), RangeError);
// interop.test.ts
assert.equal(Object.keys(pkg.items).length, 3);
assert.equal(q1.prompt, 'Explain osmosis <carefully> & fully.');
assert.deepEqual(q1.options, ['A < b', 'B & c', 'C']);
assert.equal(q1.correctOptionIndex, 1);
assert.equal(escapeXml('<a & b>'), '&lt;a &amp; b&gt;');
assert.throws(() => parseXml('<a/><b/>'), /exactly one root/);
```

Run:

```bash
npx tsx --test src/lib/curriculum/*.test.ts src/lib/math/csrMatrix.test.ts src/lib/interop/interop.test.ts
```
