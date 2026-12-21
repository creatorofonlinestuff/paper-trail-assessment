# 07 · Live Proctoring, DIF Fairness & Co-Authoring

> Code-complete blueprint for the live classroom SSE stream, the
> Mantel-Haenszel / logistic-regression DIF engine with EWMA + CUSUM item
> compromise detection, and the multi-teacher Yjs-style CRDT.

## 1. Purpose & real-world problem solved

Three things break in a real exam room that a static gradebook cannot see:

1. **Unfair items.** A question can be systematically harder for one group at
   the same ability level. Papertrail must flag it (ETS A/B/C) before it
   distorts grades, and must distinguish uniform from non-uniform DIF.
2. **Leaked items.** When one PCG64 template suddenly becomes fast *and*
   correct across students, the template is probably compromised mid-exam.
   Teachers need an alert, not a month-later postmortem.
3. **Coordination.** The teacher console needs a low-bandwidth live feed with
   deterministic reconnection, and two teachers need to edit the same paper
   without overwriting each other.

This module is the deterministic engine for all three, plus the pt-ui console
that runs them.

## 2. Architecture & data flow

```
 student devices                          teacher console
 progress/focus events                    teacher actions (+5m, pause, clarify)
        │                                          │
        ▼                                          ▼
 ┌──────────────────────── LiveClassroomHub ────────────────────────┐
 │ LiveStreamEncoder: delta per attempt, base36 time, 200 B budget   │
 │ LiveFrameLog: append-only, capped, persisted in safeLocalStore    │
 │ subscribers: replay since lastEventId, then live frames           │
 └───────────────────────────────┬──────────────────────────────────┘
                                 │  SSE frames (id/data)
                                 ▼
                    LiveProctoringConsole (pt-ui)
                      ├─ Live room: progress, focus, actions, reconnect
                      ├─ Item fairness: auditItemFairness + compromise charts
                      └─ Co-authoring: CoAuthorDoc merge + Merkle snapshot

 item responses ──► auditItemFairness
                      ├─ Mantel-Haenszel: α_MH, Δ_MH, χ², ETS A/B/C
                      └─ logistic regression: uniform (group), non-uniform (group×z)

 (correct, seconds) ──► itemAnomalyScore ──► EWMA + CUSUM ──► compromise alarm

 two teachers ──► CoAuthorDoc (LWW map + RGA sequence, tombstones)
                      └─ ops with dots ──► merge (commutative/idempotent)
                                           └─ snapshot: SHA-256(parent | ops)
```

## 3. Public TypeScript contracts & equations

```ts
export interface DifResponse {
  itemId: string;
  group: 'reference' | 'focal' | 0 | 1;
  score: number;
  ability: number;
}

export interface MantelHaenszelResult {
  itemId: string; alphaMH: number; deltaMH: number;
  chiSquare: number; pValue: number; significant: boolean;
  etsClass: 'A' | 'B' | 'C';
  direction: 'favors_reference' | 'favors_focal' | 'neutral';
  strata: MantelHaenszelStratum[]; sampleSize: number;
}

export interface LogisticDifResult {
  itemId: string; n: number;
  coefficients: { intercept: number; ability: number; group: number; interaction: number };
  uniform: { chiSquare: number; df: 1; pValue: number };
  nonUniform: { chiSquare: number; df: 1; pValue: number };
  total: { chiSquare: number; df: 2; pValue: number };
  deltaR2: number; etsClass: 'A' | 'B' | 'C';
}

export interface ChartPoint {
  index: number; value: number; ewma: number; upper: number; lower: number;
  cusumHigh: number; cusumLow: number; alarm: boolean;
}

export interface CompromiseAlarm {
  itemId: string; reason: 'ewma_shift' | 'cusum_change_point' | 'accuracy_spike';
  atIndex: number; atMs?: number; score: number; detail: string;
}

export type LiveEvent =
  | { kind: 'progress'; attemptId: string; answered: number; total: number; atMs: number }
  | { kind: 'focus'; attemptId: string; losses: number; atMs: number }
  | { kind: 'action'; action: 'grant_time' | 'pause' | 'clarify'; attemptId?: string; minutes?: number; message?: string; issuedBy: string; atMs: number }
  | { kind: 'heartbeat'; atMs: number };

export interface EncodedLiveEvent {
  id: number; kind: LiveEventKind; payload: string; frame: string;
  bytes: number; keyframe: boolean; truncated: boolean;
}

export interface CoAuthorOp {
  kind: 'set' | 'insert' | 'delete';
  dot: string;            // "clock@actor"
  actorId: string; clock: number; atMs: number;
  key?: string; value?: unknown; elementId?: string; origin?: string | null;
}

export interface CoAuthorSnapshot {
  id: string; root: string; parentRoot: string | null; actorId: string;
  atMs: number; opCount: number; attribution: Record<string, number>; ops: CoAuthorOp[];
}
```

**Governing equations**

- Mantel-Haenszel per ability stratum `k` with `a` = focal correct,
  `b` = focal incorrect, `c` = reference correct, `d` = reference incorrect:
  `α_MH = Σ(a_k d_k / n_k) / Σ(b_k c_k / n_k)`,
  `Δ_MH = −2.35 ln α_MH` (negative favors the focal group),
  `χ²_MH = (|Σa − ΣE[a]| − 0.5)² / ΣVar(a)`,
  `E[a] = n_{1·}n_{·1}/n`,
  `Var(a) = n_{1·}n_{0·}n_{·1}n_{·0} / (n²(n−1))`.
- ETS class: **A** if `χ²` is not significant or `|Δ| < 1`; **B** if
  significant and `1 ≤ |Δ| < 1.5`; **C** if significant and `|Δ| ≥ 1.5`.
- Logistic DIF: `logit P = β₀ + β₁z + β₂g + β₃gz`;
  `G² = −2(ℓ_reduced − ℓ_full) ~ χ²(df)`.
- EWMA: `z_t = λx_t + (1−λ)z_{t−1}`,
  bounds `±L·√(λ/(2−λ)·(1−(1−λ)^{2t}))`.
- CUSUM: `S⁺_t = max(0, S⁺_{t−1} + x_t − k)`, `S⁻_t = max(0, S⁻_{t−1} − x_t − k)`;
  alarm when `max(S⁺, S⁻) > h`.
- Anomaly score: `x = ½[(acc − p̂)/σ_acc + (ln T̂ − ln t)/σ_t]`,
  `σ_acc = 0.5`, `σ_t = 0.6`.
- SSE delta encoding: `=N` absolute, `+d`/`−d` relative; timestamps base36.
  Frame budget `id: …\ndata: …\n\n ≤ 200 bytes`; free text is UTF-8 truncated.
- Reconnect: `delay(a) = min(max, base·2^a)·(1 + jitterRatio·PCG64(seed:a))`.
- CRDT dot order: `(clock, actor)` lexicographic; LWW register keeps the
  greater dot. RGA traversal: children of an origin sorted by **descending**
  dot, depth-first; deleted elements stay as tombstones.
- Snapshot root: `SHA-256(parentRoot ‖ canonical(ops))`.

## 4. Core reference implementation

### 4.1 Mantel-Haenszel strata accumulation

```ts
for (let index = 0; index < strataCount; index += 1) {
  let focalCorrect = 0, focalIncorrect = 0, referenceCorrect = 0, referenceIncorrect = 0;
  rows.forEach((row, rowIndex) => {
    if (assignment[rowIndex] !== index) return;
    const correct = Number(row.score) > 0.5;
    if (normalizeGroup(row.group) === 'focal') {
      if (correct) focalCorrect += 1; else focalIncorrect += 1;
    } else if (correct) referenceCorrect += 1;
    else referenceIncorrect += 1;
  });
  const total = focalCorrect + focalIncorrect + referenceCorrect + referenceIncorrect;
  if (total < minCell || total - 1 <= 0) continue;
  if (focalCorrect + focalIncorrect === 0 || referenceCorrect + referenceIncorrect === 0) continue;
  numerator += (focalCorrect * referenceIncorrect) / total;
  denominator += (focalIncorrect * referenceCorrect) / total;
  sumA += focalCorrect;
  sumExpected += ((focalCorrect + focalIncorrect) * (focalCorrect + referenceCorrect)) / total;
  sumVariance +=
    ((focalCorrect + focalIncorrect) * (total - focalCorrect - focalIncorrect) *
      (focalCorrect + referenceCorrect) * (total - focalCorrect - referenceCorrect)) /
    (total * total * (total - 1));
}
const alphaMH = denominator > 0 ? numerator / denominator : 1;
const deltaMH = -2.35 * Math.log(Math.max(1e-6, Math.min(1e6, alphaMH)));
const chiSquare = sumVariance > 0 ? Math.max(0, Math.abs(sumA - sumExpected) - 0.5) ** 2 / sumVariance : 0;
```

### 4.2 Logistic DIF (IRLS + likelihood ratio)

```ts
function fitLogistic(rows: readonly number[][], outcomes: readonly number[]): LogisticFit {
  let coefficients = new Array(rows[0]?.length ?? 0).fill(0);
  let logLikelihood = -Infinity;
  for (let iteration = 0; iteration < 60; iteration += 1) {
    const probabilities = rows.map((row) => {
      const eta = row.reduce((sum, value, index) => sum + value * coefficients[index], 0);
      return 1 / (1 + Math.exp(-Math.max(-40, Math.min(40, eta))));
    });
    const gradient = new Array(coefficients.length).fill(0);
    const hessian = Array.from({ length: coefficients.length }, () => new Array(coefficients.length).fill(0));
    for (let index = 0; index < rows.length; index += 1) {
      const probability = probabilities[index];
      const weight = Math.max(1e-9, probability * (1 - probability));
      const residual = outcomes[index] - probability;
      for (let row = 0; row < coefficients.length; row += 1) {
        gradient[row] += rows[index][row] * residual;
        for (let col = 0; col < coefficients.length; col += 1) {
          hessian[row][col] += rows[index][row] * rows[index][col] * weight;
        }
      }
    }
    const step = solveSpd(hessian, gradient, 1e-8);
    // clamp the step, update coefficients, recompute log-likelihood, stop on 1e-9 gain
  }
  return { coefficients, logLikelihood, iterations, converged };
}

const uniformChi = Math.max(0, 2 * (uniform.logLikelihood - base.logLikelihood));   // df 1
const nonUniformChi = Math.max(0, 2 * (full.logLikelihood - uniform.logLikelihood)); // df 1
```

`chiSquareSurvival` is the regularized upper incomplete gamma `Q(df/2, x/2)`
(series for `x < a+1`, continued fraction otherwise).

### 4.3 EWMA + CUSUM

```ts
values.forEach((raw, index) => {
  const value = Number(raw) || 0;
  ewma = lambda * value + (1 - lambda) * ewma;
  const bound = limit * Math.sqrt((lambda / (2 - lambda)) * (1 - Math.pow(1 - lambda, 2 * (index + 1))));
  high = Math.max(0, high + value - slack);
  low = Math.max(0, low - value - slack);
  const enough = index + 1 >= warmup;
  const ewmaAlarm = enough && Math.abs(ewma) > bound;
  const cusumAlarm = enough && (high > decision || low > decision);
  points.push({ index, value, ewma, upper: bound, lower: -bound, cusumHigh: high, cusumLow: low, alarm: ewmaAlarm || cusumAlarm });
});
```

### 4.4 SSE delta encoder

```ts
encode(event: LiveEvent): EncodedLiveEvent {
  const atMs = Math.max(0, Math.trunc(Number(event.atMs) || 0)).toString(36);
  let payload = '';
  if (event.kind === 'progress') {
    const attemptId = cleanField(event.attemptId, 32) || 'attempt';
    const answered = Math.max(0, Math.trunc(Number(event.answered) || 0));
    const seen = this.sinceKeyframe.get(attemptId) ?? 0;
    const encoded = encodeCount(answered, this.answered.get(attemptId), seen >= this.keyframeEvery);
    payload = `p|${attemptId}|${encoded.text}|${Math.max(0, Math.trunc(event.total) || 0)}|${atMs}`;
    this.answered.set(attemptId, answered);
  } else if (event.kind === 'focus') {
    // f|<attempt>|=losses or +delta|<time>
  } else if (event.kind === 'action') {
    const message = truncateUtf8(cleanField(event.message, 400), 80);
    payload = ['a', event.action, cleanField(event.attemptId, 32), event.minutes == null ? '' : String(event.minutes),
      message.text, cleanField(event.issuedBy, 20) || 'teacher', atMs].join('|');
  } else {
    payload = `h|${atMs}`;
  }
  const id = ++this.counter;
  const frame = `id: ${id}\ndata: ${payload}\n\n`;
  return { id, kind: event.kind, payload, frame, bytes: utf8Length(frame), keyframe, truncated };
}
```

### 4.5 Reconnect and persisted frame log

```ts
export function reconnectDelayMs(attempt: number, options: ReconnectOptions = {}): number {
  const base = Math.max(50, Number(options.baseDelayMs) || 1000);
  const max = Math.max(base, Number(options.maxDelayMs) || 30_000);
  const jitterRatio = Math.max(0, Math.min(1, Number(options.jitterRatio ?? 0.3)));
  const step = Math.max(0, Math.trunc(Number(attempt) || 0));
  const exponential = Math.min(max, base * 2 ** step);
  const jitter = createPcg64(`${String(options.seed ?? 'live-stream')}:${step}`).next() * jitterRatio;
  return Math.round(Math.min(max, exponential * (1 + jitter)));
}

append(frame: PersistedLiveFrame): void {
  this.frames.push({ ...frame, id: Number(frame.id) });
  if (this.frames.length > this.maxFrames) this.frames = this.frames.slice(-this.maxFrames);
  writeSafeJson(this.storage, this.key, this.frames, LOG_SCHEMA);
}

since(lastEventId: number): PersistedLiveFrame[] {
  const cursor = Math.max(0, Math.trunc(Number(lastEventId) || 0));
  return this.frames.filter((frame) => frame.id > cursor);
}
```

### 4.6 Co-authoring CRDT

```ts
apply(op: CoAuthorOp): boolean {
  const actorId = String(op.actorId || '');
  const clock = Math.trunc(Number(op.clock));
  const dot = String(op.dot || '');
  if (!actorId || !Number.isFinite(clock) || clock < 1) throw new Error('Malformed CRDT op: actor and clock are required.');
  if (dot !== `${clock}@${actorId}`) throw new Error('The CRDT dot does not match its actor and clock.');
  this.clock = Math.max(this.clock, clock);
  if (this.seen.has(dot)) return false;
  this.seen.add(dot);

  if (op.kind === 'set') {
    const existing = this.fields.get(String(op.key));
    if (existing && compareDots(existing.dot, dot) >= 0) return false;   // LWW
    this.fields.set(String(op.key), { value: op.value, dot, atMs: Number(op.atMs) || 0 });
    return true;
  }

  if (op.kind === 'insert') {
    const id = String(op.elementId || dot);
    if (this.elements.has(id)) return false;
    this.elements.set(id, {
      id, origin: op.origin == null ? null : String(op.origin),
      value: String(op.value ?? ''), deleted: this.pendingDeletes.has(id), atMs: Number(op.atMs) || 0,
    });
    const siblings = this.children.get(op.origin ?? null) ?? [];
    siblings.push(id);
    siblings.sort((left, right) => compareDots(right, left));           // descending dot
    this.children.set(op.origin ?? null, siblings);
    return true;
  }

  this.pendingDeletes.add(String(op.elementId));                        // delete before insert
  const element = this.elements.get(String(op.elementId));
  if (element && !element.deleted) { element.deleted = true; return true; }
  return false;
}
```

`state()` returns sorted LWW fields, the visible RGA order and tombstone ids.
`snapshot()` hashes the parent root plus every op and records attribution.

### 4.7 pt-ui console

`LiveProctoringConsole` is a `section-card` with a `Tabs` switch:
- **Live room** - attempt table (`Progress`, `Badge`), teacher action buttons,
  clarification input, recent SSE frames with byte badges and the reconnect plan.
- **Item fairness** - MH α / Δ / ETS class / direction and LR p-values per item,
  plus compromise `StatTile` cards for a leaked template and a control.
- **Co-authoring** - both replicas' fields and question order, a convergence
  badge and the Merkle snapshot root with attribution.

## 5. Failure modes, fallbacks & test invariants

| Failure | Fallback | Guard |
|---|---|---|
| Empty ability strata | Stratum skipped | `total < minCell` continue |
| Zero MH denominator | α = 1 (or max when numerator > 0) | no `NaN`/`Infinity` in Δ |
| All-correct item | Logistic fit ridge-stabilized | no throw |
| EWMA before warmup | No alarm | `assert.equal(alarmIndex, null)` |
| A shift that never returns | CUSUM stays above decision | one alarm per item |
| Long clarification | UTF-8 truncated at 80 bytes | `bytes <= 200` |
| Multi-byte glyph at the cut | Whole glyph dropped | no `\uFFFD` |
| Partial SSE chunk | Tail returned as `rest` | `assert.match(rest, /id: 3/)` |
| Offline / reload | Frame log replays since `lastEventId` | `plan.frames` equals missed ids |
| Student tries a teacher action | Rejected before publish | `ok === false` |
| Concurrent map write | Higher dot wins | both replicas equal |
| Delete before insert | Pending tombstone | `questionOrder` empty |
| Malformed CRDT op | Throws before mutating | state unchanged |

Exact assertions:

```ts
// itemFairness.test.ts
assert.ok(Math.abs(chiSquareSurvival(3.841, 1) - 0.05) < 0.002);
assert.equal(mantelHaenszel(balancedItem('q')).alphaMH, 1);
assert.ok(biased.alphaMH < 0.2 && biased.deltaMH > 1.5);
assert.equal(biased.etsClass, 'C');
assert.ok(Math.abs(bResult.alphaMH - 0.6) < 1e-9 && bResult.etsClass === 'B');
assert.ok(logisticDif(uniformRows).uniform.pValue < 0.01);
assert.ok(logisticDif(interactionRows).nonUniform.pValue < 0.05);
// liveClassroomStream.test.ts
assert.match(first.payload, /^p\|att-1\|=3\|10\|/);
assert.match(second.payload, /^p\|att-1\|\+2\|10\|/);
assert.ok(encoded.bytes <= 200);
assert.equal(truncateUtf8('😀'.repeat(30), 25).text, '😀'.repeat(6));
assert.equal(reconnectDelayMs(3, { jitterRatio: 0 }), 8000);
assert.deepEqual(restarted.missed(1).map((frame) => frame.id), [2]);
// coAuthorCrdt.test.ts
assert.equal(left.state().fields.title, 'Transport');
assert.deepEqual(left.state().questionOrder, ['q1', 'qB', 'qA']);
replay.applyOps([...source.ops()].reverse());
assert.deepEqual(replay.state(), source.state());
assert.equal(firstLeft.root, firstRight.root);
assert.equal(second.parentRoot, firstLeft.root);
```

Run:

```bash
npx tsx --test src/lib/math/itemFairness.test.ts src/lib/sync/liveClassroomStream.test.ts src/lib/sync/coAuthorCrdt.test.ts
```

Visual audit: the Proctoring & DIF preview rendered all three console tabs
(Live room, Item fairness, Co-authoring) at **1440x900** and **390x844** with
zero console errors and no horizontal overflow
(`document.documentElement.scrollWidth === document.documentElement.clientWidth`).
Screenshots: `docs/visual-audit/live-proctoring-{1440x900,390x844}.png`.
