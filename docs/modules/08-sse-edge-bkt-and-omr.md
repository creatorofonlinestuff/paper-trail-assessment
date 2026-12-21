# 08 · SSE Edge, BKT Remediation & Printable OMR

> Code-complete blueprint for the authenticated live-classroom edge with
> PGlite + Firestore backing, the prerequisite-DAG remediation engine
> (Tarjan + BKT + Shapley), and the deterministic booklet / OMR pipeline.

## 1. Purpose & real-world problem solved

Three gaps close here:

1. **The live stream must survive a server restart.** The in-memory hub is
   fast, but a serverless instance can vanish between events. Every frame is
   therefore committed to embedded PGlite and mirrored to Firestore, and a
   cold start hydrates the mirror back before resuming the frame counter.
2. **A weak topic is rarely the real problem.** Students fail calculus because
   an algebra prerequisite is shaky. The curriculum graph guards itself with
   Tarjan's SCC algorithm, BKT turns responses into mastery beliefs, and
   Shapley values attribute the weakest-link readiness floor so the plan
   practises the actual bottleneck - prerequisite first.
3. **Paper exams still exist.** A printable booklet and OMR sheet must be
   byte-identical for a given seed, and a phone photo of the sheet must decode
   in under 50 ms without a server round-trip.

## 2. Architecture & data flow

```
                       ┌──────────────── authenticated edge ────────────────┐
 student device        │  GET  /api/live-classroom/stream   (SSE)            │
   progress/focus ────►│  POST /api/live-classroom/{progress,focus}          │
 teacher console       │  POST /api/live-classroom/action  (role-checked)    │
   +5m/pause/clarify ─►│  GET  /api/live-classroom/{frames,summary}          │
                       └───────────────────────┬────────────────────────────┘
                                               │ requireAuth
                                               ▼
                                  LiveClassroomService
                                    ├─ hub per assessment (hydrated once)
                                    │    ├─ LiveStreamEncoder (resume id, keyframes)
                                    │    └─ LiveFrameLog (replay by lastEventId)
                                    └─ LiveClassroomStore
                                         ├─ PGlite: live_classroom_frames (source of truth)
                                         └─ Firestore: <ns>:live_classroom_frames (mirror)
                                              ▲
                                              └─ hydrateFromFirestore() on cold start

 curriculum nodes ──► buildKnowledgeGraph ──► Tarjan SCC guard
                              │
                              ▼
                     mastery beliefs (BKT) ──► Shapley(weakest-link floor)
                              │
                              ▼
                    prescribeRemediation ──► ordered micro-quizzes

 assessment JSON ──► buildExamBooklet (PCG64)
                      ├─ question/option order + answer key
                      ├─ BookletModel (JSON-safe)
                      ├─ renderBookletHtml (print CSS)
                      └─ OmrSheetModel ──► renderOmrSheetSvg
                                              │
 photo/scan ──► grayscale ──► Otsu ──► fiducial centroids
                                              │
                                              ▼
                            homography (template → image)
                                              │
                                              ▼
                         per-bubble fill ratio ──► answers + ambiguity
```

## 3. Public TypeScript contracts & equations

```ts
// src/lib/sync/liveClassroomStore.ts
export interface StoredLiveFrame extends PersistedLiveFrame {
  assessmentId: string;
  actorUid: string;
  actorRole: 'teacher' | 'student' | 'system';
  createdAtMs: number;
}
export interface LiveSessionSummary {
  assessmentId: string; frames: number; lastEventId: number;
  lastAtMs: number | null; actions: number; focusFlags: number;
}
export class LiveClassroomStore {
  ensureSchema(): Promise<void>;
  firestoreCollection(): string;
  append(entry: LiveFrameAppend): Promise<{ persisted: boolean; mirrored: boolean }>;
  framesSince(assessmentId: string, lastEventId: number, limit?: number): Promise<StoredLiveFrame[]>;
  latestEventId(assessmentId: string): Promise<number>;
  summary(assessmentId: string): Promise<LiveSessionSummary>;
  hydrateFromFirestore(assessmentId: string, limit?: number): Promise<{ restored: number; issues: string[] }>;
  clear(assessmentId: string): Promise<void>;
}

// src/server/liveClassroomService.ts
export interface LiveClassroomActor { uid: string; role: 'teacher' | 'student' | 'system'; displayName?: string; }
export class LiveClassroomService {
  hubFor(assessmentId: string): Promise<LiveClassroomHub>;
  publish(assessmentId: string, actor: LiveClassroomActor, event: LiveEvent): Promise<EncodedLiveEvent>;
  publishProgress(assessmentId: string, actor: LiveClassroomActor, input: LiveProgressInput): Promise<EncodedLiveEvent>;
  teacherAction(assessmentId: string, actor: LiveClassroomActor, input: LiveActionInput): Promise<TeacherActionResult>;
  subscribe(assessmentId: string, listener: LiveFrameListener, lastEventId?: number): Promise<() => void>;
}

// src/lib/math/knowledgeGraph.ts
export interface KnowledgeNode { id: string; name: string; subject?: string; prerequisites?: string[]; weight?: number; }
export interface KnowledgeGraph { nodes: Map<string, KnowledgeNode>; order: string[]; roots: string[]; }
export interface GraphBuildResult { graph: KnowledgeGraph; issues: string[]; cycles: string[][]; }
export interface BktParams { pInit: number; pLearn: number; pGuess: number; pSlip: number; }
export interface RemediationPlan {
  targetId: string; targetName: string; readiness: number;
  assigned: RemediationItem[]; skipped: Array<{ topicId: string; reason: string }>;
  estimatedMinutes: number; generatedAtMs: number;
}

// src/lib/print/examBookletEngine.ts
export interface OmrBubbleSpec {
  id: string; kind: 'answer' | 'student_id'; block: string; label: string;
  cx: number; cy: number; r: number; row: number; col: number;
}
export interface OmrSheetModel {
  width: number; height: number;
  fiducials: Array<{ id: 'tl' | 'tr' | 'bl' | 'br'; x: number; y: number; size: number }>;
  bubbles: OmrBubbleSpec[]; questionIds: string[]; choiceLabels: string[];
  studentIdDigits: number; studentIdChoices: string[];
}
export interface BookletModel {
  schemaVersion: 1; assessmentId: string; title: string; subject: string; code: string;
  durationMinutes: number; seed: string; versionLabel: string; generatedAtMs: number;
  sections: BookletSection[]; totalMarks: number; questionCount: number;
  answerKey: Record<string, { correctOptionIndex?: number; correctOption?: string }>;
  omr: OmrSheetModel; pages: Array<{ kind: 'cover' | 'section' | 'omr'; title: string; questionNumbers?: number[] }>;
  warnings: string[];
}

// src/lib/print/omrDecoder.ts
export interface OmrDecodeResult {
  answers: Record<string, string | null>;
  studentId: string;
  confidence: Record<string, number>;
  ambiguous: string[]; blank: string[];
  homography: number[]; otsuThreshold: number;
  fiducials: Array<{ id: string; x: number; y: number }>;
  elapsedMs: number;
}
```

**Governing equations**

- SSE frame budget: `bytes("id: n\ndata: payload\n\n") ≤ 200`; progress is
  `=N` absolute or `+d` relative, timestamps are base36.
- Resume: `nextFrameId = max(persistedHead, encoderCounter) + 1`; every
  attempt restarts as a keyframe because deltas need the old baseline.
- BKT:
  `P(L|+) = P(L)(1−s) / [P(L)(1−s) + (1−P(L))g]`,
  `P(L|−) = P(L)s / [P(L)s + (1−P(L))(1−g)]`,
  `P(L') = P(L|·) + (1−P(L|·))·pLearn`.
- Shapley:
  `φ_i = Σ_{S ⊆ N\{i}} |S|!(|N|−|S|−1)!/|N|! · [v(S∪{i}) − v(S)]`,
  with `v(S) = min_{p ∈ N} (p ∈ S ? 1 : mastery_p)` (weakest-link floor).
- Remediation priority: `priority = (1 − mastery) · (0.25 + 4·φ_i)`.
- Tarjan: `low[v] = min(index[v], low[children], index[back-edge])`; a node is
  an SCC root when `low[v] = index[v]`.
- Homography:
  `x = (h₀u + h₁v + h₂)/(h₆u + h₇v + 1)`,
  `y = (h₃u + h₄v + h₅)/(h₆u + h₇v + 1)`.
- Otsu: maximize `σ²_B(t) = ω₀(t)ω₁(t)[μ₀(t) − μ₁(t)]²`.
- Bubble fill: `fill = dark(sample disk of 0.72r) / pixels`.
- Booklet seed: `seed = FNV-1a-128(text)` rendered as 32 hex chars;
  version label `V-<seed[0..4]>`.

## 4. Core reference implementation

### 4.1 Durable store (PGlite first, Firestore mirror second)

```sql
CREATE TABLE IF NOT EXISTS live_classroom_frames (
  assessment_id TEXT NOT NULL,
  frame_id INTEGER NOT NULL,
  kind TEXT NOT NULL,
  payload TEXT NOT NULL,
  at_ms BIGINT NOT NULL,
  actor_uid TEXT NOT NULL DEFAULT '',
  actor_role TEXT NOT NULL DEFAULT 'system',
  created_at_ms BIGINT NOT NULL,
  PRIMARY KEY (assessment_id, frame_id)
);
CREATE INDEX IF NOT EXISTS live_classroom_frames_head_idx ON live_classroom_frames (assessment_id, frame_id DESC);
```

```ts
async append(entry: LiveFrameAppend): Promise<{ persisted: boolean; mirrored: boolean }> {
  await this.ensureSchema();
  const assessmentId = String(entry?.assessmentId || '').trim();
  const frameId = Math.trunc(Number(entry?.frame?.id));
  if (!assessmentId) throw new Error('A live frame needs an assessment id.');
  if (!Number.isFinite(frameId) || frameId < 1) throw new Error('A live frame needs a positive frame id.');
  const createdAtMs = Number(entry.createdAtMs) || this.nowMs();
  await this.query(
    `INSERT INTO live_classroom_frames (assessment_id, frame_id, kind, payload, at_ms, actor_uid, actor_role, created_at_ms)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     ON CONFLICT (assessment_id, frame_id) DO NOTHING`,
    [assessmentId, frameId, String(entry.frame.kind), String(entry.frame.payload), Number(entry.frame.atMs) || createdAtMs,
     String(entry.actorUid || ''), entry.actorRole || 'system', createdAtMs],
  );
  let mirrored = false;
  if (this.firestore) {
    try {
      await this.firestore.set(this.firestoreCollection(), `${assessmentId}:${frameId}`, { assessmentId, frameId, /* …payload */ });
      mirrored = true;
    } catch {
      mirrored = false;   // the PGlite write already succeeded
    }
  }
  return { persisted: true, mirrored };
}
```

`hydrateFromFirestore` queries the mirror and re-inserts every document with
`ON CONFLICT DO NOTHING`, returning `{ restored, issues }` - one bad frame is an
issue, never a fatal error.

### 4.2 Service: one hydrated hub per assessment

```ts
hubFor(assessmentId: string): Promise<LiveClassroomHub> {
  const key = String(assessmentId || '').trim();
  if (!key) return Promise.reject(new Error('An assessment id is required.'));
  const existing = this.hubs.get(key);
  if (existing) return existing;
  const created = (async () => {
    const [lastEventId, frames] = await Promise.all([
      this.store.latestEventId(key),
      this.store.framesSince(key, 0, 5000),
    ]);
    const encoder = new LiveStreamEncoder();
    encoder.resume(lastEventId);                       // ids continue, attempts restart as keyframes
    return new LiveClassroomHub({
      assessmentId: key,
      encoder,
      log: new LiveFrameLog({
        initial: frames.map((frame) => ({ id: frame.id, kind: frame.kind, payload: frame.payload, atMs: frame.atMs })),
        maxFrames: 5000,
      }),
      nowMs: this.nowMs,
    });
  })();
  this.hubs.set(key, created);
  created.catch(() => this.hubs.delete(key));
  return created;
}
```

### 4.3 Authenticated SSE edge

```ts
app.get('/api/live-classroom/stream', sseTokenBridge, requireAuth, async (req: AuthedRequest, res: Response) => {
  const assessmentId = assessmentIdOf(req);
  if (!assessmentId) { res.status(400).json({ error: 'assessmentId is required.' }); return; }
  const lastEventId = Math.max(0, Math.trunc(Number(req.query.lastEventId) || 0));
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.write(': papertrail live classroom\n\n');
  res.write(`retry: ${heartbeatMs}\n\n`);

  let closed = false;
  let unsubscribe = () => undefined;
  try {
    unsubscribe = await service.subscribe(assessmentId, (frame) => { if (!closed) res.write(frame.frame); }, lastEventId);
  } catch (error) {
    res.write(`event: error\ndata: ${JSON.stringify({ error: (error as Error)?.message })}\n\n`);
    res.end();
    return;
  }
  const heartbeat = setInterval(() => { if (!closed) res.write(`event: heartbeat\ndata: ${Date.now()}\n\n`); }, heartbeatMs);
  const close = () => {
    if (closed) return;
    closed = true;
    clearInterval(heartbeat);
    unsubscribe();
    res.end();
  };
  req.on('close', close);
  res.on('close', close);
});
```

`sseTokenBridge` copies `?token=` into the Authorization header because
`EventSource` cannot set headers. `resolveLiveActor` reads the role from the
workspace user record (`getOrCreateUser`), never from the request body.

### 4.4 Prerequisite guard, BKT and Shapley

```ts
export function bktPosterior(prior: number, correct: boolean, params: Partial<BktParams> = {}): number {
  const merged = { ...BKT_DEFAULTS, ...params };
  const p = Math.max(1e-6, Math.min(1 - 1e-6, Number(prior)));
  const guess = Math.max(1e-6, Math.min(0.99, merged.pGuess));
  const slip = Math.max(1e-6, Math.min(0.99, merged.pSlip));
  return correct
    ? (p * (1 - slip)) / (p * (1 - slip) + (1 - p) * guess)
    : (p * slip) / (p * slip + (1 - p) * (1 - guess));
}

export function bktUpdate(prior: number, correct: boolean, params: Partial<BktParams> = {}): number {
  const merged = { ...BKT_DEFAULTS, ...params };
  const posterior = bktPosterior(prior, correct, merged);
  return Math.max(0, Math.min(1, posterior + (1 - posterior) * merged.pLearn));
}

// Exact Shapley core (n <= maxExact)
const subsets = 1 << n;
const values = new Array<number>(subsets);
for (let mask = 0; mask < subsets; mask += 1) {
  values[mask] = Number(value(names.filter((_, index) => mask & (1 << index)))) || 0;
}
for (let mask = 0; mask < subsets; mask += 1) {
  const size = popcount32(mask);
  for (let index = 0; index < n; index += 1) {
    if (mask & (1 << index)) continue;
    const weight = (factorial[size] * factorial[n - size - 1]) / factorial[n];
    result[names[index]] += weight * (values[mask | (1 << index)] - values[mask]);
  }
}
```

`tarjanScc` is iterative (explicit call stack), so a hostile deep chain cannot
overflow. `prescribeRemediation` filters the topological order to the selected
topics, guaranteeing prerequisites come first.

### 4.5 Booklet and OMR template

```ts
const perColumn = Math.ceil(Math.max(1, questionIds.length) / 2);
questionIds.forEach((questionId, index) => {
  const column = index < perColumn ? 0 : 1;
  const row = index < perColumn ? index : index - perColumn;
  labels.forEach((label, choice) => {
    bubbles.push({
      id: `${questionId}:${label}`, kind: 'answer', block: questionId, label,
      cx: 130 + column * 470 + choice * 24,
      cy: 420 + row * 26,
      r: 8, row, col: choice,
    });
  });
});
// fiducials: (45,45), (955,45), (45,1369), (955,1369), 30x30
```

```ts
const diagram = question.diagram ? renderDiagramSvg(question.diagram) : null;
// … option shuffle keeps the correct index attached to its option text:
const indexed = options.map((option, index) => ({ option, index }));
const shuffled = generator.shuffle(indexed);
options = shuffled.map((entry) => entry.option);
correctOptionIndex = originalCorrect == null ? undefined : shuffled.findIndex((entry) => entry.index === originalCorrect);
```

`renderBookletHtml` emits a full HTML document with `@page A4`, one page per
section, answer lines scaled by marks, the sanitized diagram SVG, and the OMR
page. It never prints `correctOptionIndex`.

### 4.6 OMR decoding

```ts
export function otsuThreshold(values: ArrayLike<number>): number {
  // histogram → maximize ω0·ω1·(μ0 − μ1)² → midpoint of the two class means
}

export function solveHomography(source: readonly Point[], target: readonly Point[]): number[] {
  const matrix: number[][] = [];
  const vector: number[] = [];
  for (let index = 0; index < 4; index += 1) {
    const { x: u, y: v } = source[index];
    const { x, y } = target[index];
    matrix.push([u, v, 1, 0, 0, 0, -u * x, -v * x]); vector.push(x);
    matrix.push([0, 0, 0, u, v, 1, -u * y, -v * y]); vector.push(y);
  }
  return [...solveLinearSystem(matrix, vector), 1];   // partial-pivot Gauss-Jordan
}

for (const bubble of sheet.bubbles) {
  const center = applyHomography(homography, { x: bubble.cx, y: bubble.cy });
  const edgeX = applyHomography(homography, { x: bubble.cx + bubble.r, y: bubble.cy });
  const edgeY = applyHomography(homography, { x: bubble.cx, y: bubble.cy + bubble.r });
  const radius = (distance(center, edgeX) + distance(center, edgeY)) / 2;
  fills.set(bubble.id, sampleFill(gray, image.width, image.height, threshold, center, radius));
}
```

The winner per row must clear `minFill`; a runner-up above
`best.fill · ambiguityRatio` marks the row ambiguous instead of guessing.

### 4.7 pt-ui console

`LearningRecoveryConsole` (strictly pt-ui) has two tabs:
- **Prerequisite plan** - readiness `Progress`, Shapley/mastery badges per
  assigned topic, micro-quiz `Disclosure`, and Record correct/miss buttons
  that run `bktUpdate` and recompute the plan live.
- **Print & OMR** - booklet stats, OMR SVG preview, and a `Sheet` drawer with
  Print, Download HTML and Simulate scan; the simulated scan draws the
  template into a canvas and feeds the pixels to the real decoder, showing
  per-question answers, confidence and decode time.

## 5. Failure modes, fallbacks & test invariants

| Failure | Fallback | Guard |
|---|---|---|
| Firestore outage | PGlite write still succeeds | `{ persisted: true, mirrored: false }` |
| Duplicate frame id | `ON CONFLICT DO NOTHING` | `framesSince` has no duplicates |
| Cold start | Hydrate mirror, resume encoder id | next id = persisted head + 1 |
| Late subscriber | Replay from explicit `lastEventId` (0 included) | `received` sequence matches |
| Student sends teacher action | 403 before publish | `assert.match(body.error, /Teacher access/)` |
| SSE client disconnects | `close()` clears interval + subscription | no leaked handles |
| Cyclic prerequisite graph | Tarjan reports; `assertAcyclic` throws | `/cycle/` |
| Unknown prerequisite | Edge ignored + issue | `/unknown prerequisite ghost/` |
| BKT extreme input | Clamped to `[0, 1]` | always bounded |
| Shapley with many players | Deterministic PCG64 permutation sample | two runs deep-equal |
| Huge score matrix | Exact subset enumeration capped | `maxExact` option |
| Empty scan | Every row blank, id `???????` | `blank.length === questions` |
| Double-marked bubble | Decoded but flagged | `ambiguous.includes(id)` |
| Warped photo | Homography corrects it | answers still match |
| Malformed image | Clear error | `/expected at least/` |
| Slow decode | Budget assertion | best of 3 runs `< 50 ms` |

Exact assertions:

```ts
// liveClassroomStore.test.ts
assert.deepEqual(frames.map((entry) => entry.id), [1, 2]);
assert.deepEqual(result, { persisted: true, mirrored: true });
assert.deepEqual(await cold.hydrateFromFirestore(assessmentId), { restored: 0, issues: [] });
assert.deepEqual(await live.hydrateFromFirestore('paper-x'), { restored: 0, issues: ['Firestore is not configured.'] });
// liveClassroomService.test.ts
assert.deepEqual([first.id, second.id], [1, 2]);
assert.match(third.payload, /\|=3\|/);
assert.deepEqual(received, [2, 3, 4]);
assert.equal(denied.ok, false);
// liveClassroomRoutes.test.ts
assert.equal(stream.handlers.length, 3);
assert.equal(state.status, 403);
assert.match(state.head.headers['Content-Type'], /text\/event-stream/);
// knowledgeGraph.test.ts
assert.equal(cycles.length, 2);
assert.deepEqual(additive, { a: 1, b: 1, c: 1 });
assert.deepEqual(plan.assigned.map((item) => item.topicId), ['fractions', 'algebra', 'quadratics']);
assert.equal(plan.readiness, 0.2);
assert.deepEqual(plan.assigned.map((item) => item.topicId), ['p1']);
// examBookletEngine.test.ts
assert.deepEqual(first, second);
assert.equal(q1.options[q1.correctOptionIndex!], 'Water moves');
assert.equal(new Set(ids).size, ids.length);
assert.doesNotMatch(html, /<script>alert/);
assert.doesNotMatch(html, /correctOptionIndex/);
// omrDecoder.test.ts
assert.equal(result.studentId, '4829106');
assert.deepEqual(result.answers, EXPECTED_ANSWERS);
assert.ok(result.ambiguous.includes(firstQuestion));
assert.ok(Math.min(...runs) < 50);
```

Run:

```bash
npx tsx --test src/lib/sync/liveClassroomStore.test.ts src/server/liveClassroomService.test.ts \
  src/server/liveClassroomRoutes.test.ts src/lib/math/knowledgeGraph.test.ts \
  src/lib/print/examBookletEngine.test.ts src/lib/print/omrDecoder.test.ts
npx tsx scripts/check-module-cycles.ts src/lib src/components/ui
```

Visual audit (Playwright):
- **1440x900** - BKT plan and Print & OMR drawer: `scrollWidth === clientWidth`
  (1425 = 1425 with the scrollbar), simulated canvas scan decoded in **34.1 ms**,
  zero console errors.
- **390x844** - same views: `scrollWidth === clientWidth` (375 = 375), sheet
  375 px, decoded in **26.3 ms**, zero console errors. The Proctoring & DIF
  console (SSE frames) also rendered with no horizontal overflow.

Screenshots: `docs/visual-audit/bkt-remediation-{1440x900,390x844}.png` and
`docs/visual-audit/print-omr-drawer-{1440x900,390x844}.png`.
