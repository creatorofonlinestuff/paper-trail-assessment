# 01 · Builder & Studios

> Code-complete blueprint for the question-card studio: three synchronized
> layers (prompt, stimulus, diagram), deterministic SVG figures and the
> streaming AI generation route.

## 1. Purpose & real-world problem solved

A teacher edits one question at a time. Each card must remember a stem, a
rubric/answer key, a stimulus (source text, dataset, lab setup or case study),
an optional video, and a diagram spec - and must survive reloads, corrupt
storage, offline edits and AI failures without ever losing the teacher's work.

The studio solves four concrete problems:

1. **One card, three layers.** Prompt, stimulus and diagram are edited
   independently but persisted, versioned and restored atomically.
2. **Compact identity.** A stimulus is chunked with Rabin fingerprints and
   summarized by a Product-Quantized semantic fingerprint, so the version
   history and sync outbox stay small.
3. **Deterministic figures.** Academic diagrams are rendered from structured
   specs with PCG64-seeded geometry - never raster guesses - so the same spec
   is byte-for-byte identical on every device.
4. **Safe AI assistance.** Generation is abortable, retried only on transient
   errors, repaired once, Zod-validated, and a stale response can never
   overwrite newer teacher edits.

## 2. Architecture & data flow

```
                        Builder question card
                                 │
        ┌────────────────────────┼─────────────────────────┐
        ▼                        ▼                         ▼
  prompt layer            stimulus layer              diagram layer
  stem/rubric/marks       content/table/video          DiagramSpec + PCG64 seed
  difficultySeed          Rabin blocks + PQ            ARIA title/description
        │                        │                         │
        └────────────────────────┴─────────────────────────┘
                                 ▼
                    QuestionStudioState (JSON-safe)
                       │              │             │
                       ▼              ▼             ▼
              safeLocalStore   Merkle-DAG history   studioStateContent
              (schema v1)      (version snapshots)  (restore fingerprint)
                                 │
                                 ▼
                     QuestionStudioPanel.onGenerate
                                 │
                                 ▼
                 POST /api/ai/studio-generate
                                 │
              StudioRequestController (one AbortController)
                                 │
                 generateStudioPayload
                   ├─ retry 429/500/502/503/504 with jittered backoff (max 3)
                   ├─ repairJsonText (fences, trailing commas)
                   └─ Zod safeParse → typed draft or StudioGenerationError
```

## 3. Public TypeScript contracts & equations

```ts
export type StudioStimulusKind = 'primary_source' | 'data_table' | 'lab_setup' | 'case_study';

export interface StudioPromptSpec {
  stem: string;
  rubric: string;
  marks: number;
  difficultySeed: string;       // 32 hex chars from seedFromString(...)
}

export interface StudioStimulusBlock {
  hash: string;                 // 16 hex chars (FNV-1a 64)
  bytes: number;
  preview: string;              // first 80 chars
}

export interface StudioStimulusSpec {
  kind: StudioStimulusKind;
  title: string;
  content: string;
  blocks: StudioStimulusBlock[];
  pqFingerprint: string;        // 11 base64url chars
  videoUrl: string;
  table?: { columns: string[]; rows: string[][] };
}

export interface StudioDiagramState {
  spec: DiagramSpec;
  pcg64Seed: string;            // 32 hex chars
  ariaTitle: string;
  ariaDescription: string;
}

export interface QuestionStudioState {
  schemaVersion: number;        // STUDIO_SCHEMA_VERSION = 1
  questionKey: string;
  prompt: StudioPromptSpec;
  stimulus: StudioStimulusSpec;
  diagram: StudioDiagramState;
  updatedAtMs: number;
}
```

```ts
export interface StudioGenerateOptions<T> {
  schema: z.ZodType<T>;
  mode: 'stimulus' | 'diagram';
  system: string;
  user: string;
  seed?: string;
  signal?: AbortSignal;
  endpoint?: string;            // default '/api/ai/studio-generate'
  headers?: Record<string, string>;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  jitter?: () => number;
  maxAttempts?: number;         // clamped to 1..3
}

export interface StudioGenerateResult<T> {
  data: T;
  repaired: boolean;
  attempts: number;
  raw: string;
}
```

**Governing equations**

- Hashed bag-of-words embedding (64 dims):
  `v[h(t)] += sign(t) · (1 + ln c_t)`, then `v ← v / ‖v‖₂`.
- Product Quantization, per subspace `s`:
  `code_s = argmin_j ‖x_s − C_s[j]‖₂²`; 8 subspaces × 8 bits = 8 bytes,
  rendered as `⌈64 / 6⌉ = 11` base64url characters.
- Rabin rolling hash over UTF-16 code units:
  `H_i = (H_{i−1} · 257 + c_i) mod 2³²`, with window subtraction
  `H_i −= c_{i−32} · 257³¹`; cut when `H_i & (2^b − 1) = 0` and
  `len ≥ max(minSize, 32)`; hard cap `maxSize`.
- Diagram axes projection:
  `sx(x) = PAD + ((x − x_min)/Δx)·(W − 2·PAD)`,
  `sy(y) = H − PAD − ((y − y_min)/Δy)·(H − 2·PAD)`.
- Polar force vector: `(x', y') = (x + L·cos θ, y − L·sin θ)` (SVG y is down).
- Jittered retry delay for attempt `k`:
  `D_k = B · 2^{k−1} · (1 + 0.25·U)`, `B = 1000 ms`, `U ∈ [0, 1)`.
- Cancellation rule: an aborted signal is checked **before** every network call
  and the retry loop never runs after an `AbortError`.

## 4. Core reference implementation

### 4.1 Compact PQ fingerprint and Rabin stimulus blocks

```ts
const PQ_DIMENSIONS = 64;
const PQ_SUBSPACES = 8;
const PQ_CENTROIDS = 256;
const PQ_SUBDIM = PQ_DIMENSIONS / PQ_SUBSPACES;

let pqCodebooks: Float64Array[] | null = null;

function getPqCodebooks(): Float64Array[] {
  if (!pqCodebooks) {
    const generator = createPcg64('papertrail-pq-codebooks-v1', 1);
    pqCodebooks = Array.from({ length: PQ_SUBSPACES }, () => {
      const book = new Float64Array(PQ_CENTROIDS * PQ_SUBDIM);
      for (let index = 0; index < book.length; index += 1) {
        book[index] = generator.next() + generator.next() + generator.next() + generator.next() - 2;
      }
      return book;
    });
  }
  return pqCodebooks;
}

function embedText(text: string): Float64Array {
  const vector = new Float64Array(PQ_DIMENSIONS);
  const counts = new Map<string, number>();
  for (const token of String(text || '').toLowerCase().split(/[^a-z0-9\u00c0-\u024f]+/u).filter((w) => w.length > 1)) {
    counts.set(token, (counts.get(token) || 0) + 1);
  }
  for (const [token, count] of counts) {
    const hash = fnv1a64(token);
    vector[Number(hash % BigInt(PQ_DIMENSIONS))] += ((hash >> 63n) & 1n ? -1 : 1) * (1 + Math.log(count));
  }
  let norm = 0;
  for (const value of vector) norm += value * value;
  const length = Math.sqrt(norm) || 1;
  for (let index = 0; index < vector.length; index += 1) vector[index] /= length;
  return vector;
}

export function pqFingerprint(text: string): string {
  if (!String(text || '').trim()) return '';
  const vector = embedText(text);
  const codebooks = getPqCodebooks();
  const codes = new Uint8Array(PQ_SUBSPACES);
  for (let subspace = 0; subspace < PQ_SUBSPACES; subspace += 1) {
    const offset = subspace * PQ_SUBDIM;
    let best = 0;
    let bestDistance = Infinity;
    for (let centroid = 0; centroid < PQ_CENTROIDS; centroid += 1) {
      let distance = 0;
      const base = centroid * PQ_SUBDIM;
      for (let dim = 0; dim < PQ_SUBDIM; dim += 1) {
        const difference = vector[offset + dim] - codebooks[subspace][base + dim];
        distance += difference * difference;
      }
      if (distance < bestDistance) { bestDistance = distance; best = centroid; }
    }
    codes[subspace] = best;
  }
  // 8 bytes -> 11 base64url chars (same alphabet as the Cuckoo filter).
  const B64URL = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  let out = '';
  for (let index = 0; index < codes.length; index += 3) {
    const a = codes[index];
    const b = index + 1 < codes.length ? codes[index + 1] : 0;
    const c = index + 2 < codes.length ? codes[index + 2] : 0;
    out += B64URL[a >> 2];
    out += B64URL[((a & 3) << 4) | (b >> 4)];
    if (index + 1 < codes.length) out += B64URL[((b & 15) << 2) | (c >> 6)];
    if (index + 2 < codes.length) out += B64URL[c & 63];
  }
  return out;
}

export function stimulusBlocks(content: string): StudioStimulusBlock[] {
  return rabinChunks(String(content || '')).map((chunk) => ({
    hash: fnv1a64(chunk).toString(16).padStart(16, '0'),
    bytes: new TextEncoder().encode(chunk).length,
    preview: chunk.slice(0, 80),
  }));
}
```

### 4.2 Self-healing state normalization (never throws)

```ts
export function normalizeQuestionStudioState(raw: unknown, question: any, index: number): QuestionStudioState {
  const base = createQuestionStudioState(question, index);
  const record = asRecord(raw);
  const prompt = asRecord(record.prompt);
  const stimulus = asRecord(record.stimulus);
  const diagram = asRecord(record.diagram);
  const stimulusContent = boundedString(stimulus.content, 200_000, base.stimulus.content);
  const spec = asRecord(diagram.spec);
  const normalizedDiagram: DiagramSpec = {
    ...base.diagram.spec,
    ...(Object.keys(spec).length ? (spec as unknown as DiagramSpec) : {}),
    kind: ['axes_chart','free_body','incline','conical_pendulum','circuit','geometry'].includes(String(spec.kind))
      ? (spec.kind as DiagramSpec['kind']) : base.diagram.spec.kind,
    forces: Array.isArray(spec.forces)
      ? spec.forces.slice(0, 8).map((force: any) => ({
          label: boundedString(force?.label, 16, 'F'),
          angleDeg: boundedNumber(force?.angleDeg, -360, 360, 0),
          magnitude: boundedNumber(force?.magnitude, 0, 10, 1),
        }))
      : base.diagram.spec.forces,
  };
  return {
    schemaVersion: STUDIO_SCHEMA_VERSION,
    questionKey: boundedString(record.questionKey, 120, base.questionKey),
    prompt: {
      stem: boundedString(prompt.stem, 20_000, base.prompt.stem),
      rubric: boundedString(prompt.rubric, 20_000, base.prompt.rubric),
      marks: boundedNumber(prompt.marks, 0, 500, base.prompt.marks),
      difficultySeed: /^[0-9a-f]{1,32}$/i.test(String(prompt.difficultySeed || ''))
        ? String(prompt.difficultySeed) : base.prompt.difficultySeed,
    },
    stimulus: {
      kind: ['primary_source','data_table','lab_setup','case_study'].includes(String(stimulus.kind))
        ? (stimulus.kind as StudioStimulusKind) : base.stimulus.kind,
      title: boundedString(stimulus.title, 140, base.stimulus.title),
      content: stimulusContent,
      blocks: stimulusBlocks(stimulusContent),
      pqFingerprint: pqFingerprint(`${stimulusContent} ${question?.prompt || ''}`),
      videoUrl: boundedString(stimulus.videoUrl, 500, base.stimulus.videoUrl),
    },
    diagram: {
      spec: normalizedDiagram,
      pcg64Seed: /^[0-9a-f]{1,32}$/i.test(String(diagram.pcg64Seed || '')) ? String(diagram.pcg64Seed) : base.diagram.pcg64Seed,
      ariaTitle: boundedString(diagram.ariaTitle, 160, base.diagram.ariaTitle),
      ariaDescription: boundedString(diagram.ariaDescription, 400, base.diagram.ariaDescription),
    },
    updatedAtMs: boundedNumber(record.updatedAtMs, 0, Number.MAX_SAFE_INTEGER, 0),
  };
}
```

### 4.3 Deterministic SVG diagram engine

```ts
function polar(origin: { x: number; y: number }, angleDeg: number, length: number) {
  const rad = (angleDeg * Math.PI) / 180;
  return { x: origin.x + Math.cos(rad) * length, y: origin.y - Math.sin(rad) * length };
}

function arrow(x1: number, y1: number, x2: number, y2: number, color: string, label?: string): string {
  const id = `ah_${Math.round(x1)}_${Math.round(y1)}_${Math.round(x2)}_${Math.round(y2)}`;
  const labelX = x2 + (x2 - x1) * 0.08;
  const labelY = y2 + (y2 - y1) * 0.08;
  return [
    `<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="${color}" stroke-width="2.2" marker-end="url(#${id})" />`,
    `<defs><marker id="${id}" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z" fill="${color}" /></marker></defs>`,
    label ? `<text x="${labelX.toFixed(1)}" y="${labelY.toFixed(1)}" font-size="12" font-weight="600" fill="currentColor">${escapeXml(label)}</text>` : '',
  ].join('');
}

function axesChart(spec: DiagramSpec, width: number, height: number, issues: string[]): string {
  const series = (spec.series || []).slice(0, 8).map((item) => ({
    ...item,
    points: (item.points || []).filter((p) => Number.isFinite(Number(p.x)) && Number.isFinite(Number(p.y))).slice(0, MAX_POINTS),
  }));
  const all = series.flatMap((item) => item.points);
  if (!all.length) { issues.push('axes_chart needs at least one finite data point.'); return ''; }
  const xs = all.map((p) => num(p.x));
  const ys = all.map((p) => num(p.y));
  const xMin = Math.min(...xs), xMax = Math.max(...xs);
  const yMin = Math.min(0, ...ys), yMax = Math.max(...ys);
  const xSpan = xMax - xMin || 1, ySpan = yMax - yMin || 1;
  const plotW = width - PAD * 2, plotH = height - PAD * 2;
  const sx = (x: number) => PAD + ((x - xMin) / xSpan) * plotW;
  const sy = (y: number) => height - PAD - ((y - yMin) / ySpan) * plotH;
  const paths = series.map((item, index) => {
    const color = ['var(--action, #b88635)','var(--green, #2f7d5b)','var(--danger, #a12d35)','var(--muted, #6b5d52)'][index % 4];
    const d = item.points.map((p, i) => `${i === 0 ? 'M' : 'L'} ${sx(num(p.x)).toFixed(1)} ${sy(num(p.y)).toFixed(1)}`).join(' ');
    return `<path d="${d}" fill="none" stroke="${color}" stroke-width="2.4" ${item.kind === 'dashed' ? 'stroke-dasharray="6 4"' : ''} stroke-linejoin="round" stroke-linecap="round" />`;
  }).join('');
  return `<line x1="${PAD}" y1="${height - PAD}" x2="${width - PAD}" y2="${height - PAD}" stroke="currentColor" stroke-width="1.6" />` +
    `<line x1="${PAD}" y1="${PAD}" x2="${PAD}" y2="${height - PAD}" stroke="currentColor" stroke-width="1.6" />` + paths;
}

export function renderDiagramSvg(spec: DiagramSpec): DiagramRenderResult {
  const issues: string[] = [];
  const width = clamp(Math.round(num(spec.width, DEFAULT_WIDTH)), 280, 1200);
  const height = clamp(Math.round(num(spec.height, DEFAULT_HEIGHT)), 220, 800);
  const supported: DiagramKind[] = ['axes_chart','free_body','incline','conical_pendulum','circuit','geometry'];
  if (!supported.includes(spec.kind)) {
    return { ok: false, svg: '', width, height, issues: [`Unsupported diagram kind: ${String(spec.kind)}`] };
  }
  let body = '';
  if (spec.kind === 'axes_chart') body = axesChart(spec, width, height, issues);
  else if (spec.kind === 'incline') body = freeBody({ ...spec, kind: 'incline' }, width, height);
  else if (spec.kind === 'free_body') body = freeBody(spec, width, height);
  else if (spec.kind === 'conical_pendulum') body = conicalPendulum(spec, width, height);
  else if (spec.kind === 'circuit') body = circuit(spec, width, height);
  else body = geometry(spec, width, height);

  if (!body) { issues.push('The diagram has nothing to draw.'); return { ok: false, svg: '', width, height, issues }; }
  const ariaDescription = String(spec.ariaDescription || '').trim();
  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="100%" role="img" aria-label="${escapeXml(spec.title || spec.caption || spec.kind.replace(/_/g, ' '))}"${ariaDescription ? ' aria-describedby="diagram-desc"' : ''} style="color: var(--ink, #1f1a16); background: var(--surface, transparent); font-family: var(--ui-font, system-ui); height: auto; max-width: 100%">`,
    `<title>${escapeXml(spec.title || spec.caption || spec.kind)}</title>`,
    ariaDescription ? `<desc id="diagram-desc">${escapeXml(ariaDescription)}</desc>` : '',
    spec.title ? `<text x="${width / 2}" y="26" text-anchor="middle" font-size="14" font-weight="700" fill="currentColor">${escapeXml(spec.title)}</text>` : '',
    body,
    `</svg>`,
  ].join('');
  return { ok: issues.length === 0, svg, width, height, issues };
}
```

### 4.4 Streaming AI transport (abort, retry, repair, validate)

```ts
export async function generateStudioPayload<T>(options: StudioGenerateOptions<T>): Promise<StudioGenerateResult<T>> {
  const fetchImpl = options.fetchImpl || (typeof fetch !== 'undefined' ? fetch : null);
  if (!fetchImpl) throw new StudioGenerationError('This browser cannot reach the AI service.');
  const sleep = options.sleep || DEFAULT_SLEEP;
  const maxAttempts = Math.max(1, Math.min(3, Math.round(options.maxAttempts ?? 3)));
  const endpoint = options.endpoint || '/api/ai/studio-generate';

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    if (options.signal?.aborted) throw abortError();
    try {
      const response = await fetchImpl(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
        body: JSON.stringify({ mode: options.mode, system: options.system, user: options.user, seed: options.seed }),
        signal: options.signal,
      });
      if (!response.ok) {
        const detail = await response.text().catch(() => '');
        const status = response.status;
        const error = new StudioGenerationError(
          status === 429 ? 'The AI service is rate-limiting right now. Retrying shortly.'
            : `AI generation failed (${status}). ${detail.slice(0, 200)}`.trim(),
          { status },
        );
        if (isTransientRetryableError(status) && attempt < maxAttempts) {
          await sleep(computeRetryDelayMs(attempt, options.jitter));
          continue;
        }
        throw error;
      }
      const body = await response.json().catch(() => null);
      if (body === null) throw new StudioGenerationError('The AI service returned an unreadable response.');
      const rawPayload = body && typeof body === 'object' && 'payload' in body ? body.payload : body;
      const raw = typeof rawPayload === 'string' ? rawPayload : JSON.stringify(rawPayload);
      const candidate = repairJsonText(rawPayload);
      const parsed = options.schema.safeParse(candidate);
      if (!parsed.success) {
        const issues = parsed.error.issues.slice(0, 8).map((issue) => ({
          path: issue.path.map(String).join('.') || '(root)',
          message: issue.message,
        }));
        throw new StudioGenerationError(
          `The generated ${options.mode} did not match the expected shape. ${issues.map((i) => `${i.path}: ${i.message}`).join('; ')}`,
          { issues },
        );
      }
      return { data: parsed.data, repaired: candidate !== rawPayload && typeof rawPayload === 'string', attempts: attempt, raw };
    } catch (error: any) {
      if (isAbortError(error) || options.signal?.aborted) throw isAbortError(error) ? error : abortError();
      if (error instanceof StudioGenerationError) throw error;
      if (attempt < maxAttempts && isTransientRetryableError(error)) {
        await sleep(computeRetryDelayMs(attempt, options.jitter));
        continue;
      }
      throw new StudioGenerationError(error?.message || 'Could not reach the AI service.', { status: error?.status ?? null });
    }
  }
  throw new StudioGenerationError('AI generation failed after retries.');
}
```

### 4.5 Stimulus prompt composition

```ts
export function buildOneGoStimulusPrompt(input: OneGoStimulusInput): { system: string; user: string; promptKey: PromptKey } {
  const rendered = renderPrompt('question_nuance', {
    subject: input.subject,
    gradeLevel: input.level || input.curriculum,
    commandTerm: 'guided by the questions',
    evidence: `${input.questionCount} linked questions across ${input.marks} marks`,
  });
  const kindDirective =
    input.kind === 'primary_source' ? 'Author one authentic primary source or literary passage (150-350 words) with author, year, provenance and numbered lines.'
    : input.kind === 'data_table' ? 'Author one realistic dataset (5-8 columns, 8-15 rows) and render it as an editorial markdown table with units in the headers.'
    : input.kind === 'lab_setup' ? 'Author one laboratory setup (apparatus, variables, safety, expected observations) that is physically plausible.'
    : 'Author one case-study dossier (context, 2-3 sources, stakeholders, tensions) suitable for extended analysis.';
  const user = [
    rendered.user,
    '',
    'TASK: Generate the stimulus AND its linked questions in ONE pass.',
    kindDirective,
    `Produce exactly ${input.questionCount} linked questions worth ${input.marks} marks total.`,
    'A 4-mark compare & contrast item must split 2 marks listening + 2 marks reading. Every true/false item must require a justification.',
    'Return strict JSON with "stimuli", "questions" and "markAudit". No prose outside JSON.',
  ].filter(Boolean).join('\n');
  return { system: rendered.system, user, promptKey: 'question_nuance' };
}
```

## 5. Failure modes, fallbacks & test invariants

| Failure | Fallback | Guard |
|---|---|---|
| Corrupt/drifted studio JSON | `normalizeQuestionStudioState` clamps and re-derives; never throws | `normalizeQuestionStudioState(null, q, 0)` does not throw |
| Marks out of range | Clamped to `[0, 500]` | `assert.equal(normalized.prompt.marks, 500)` |
| Negative force magnitude | Clamped to `[0, 10]` | `assert.equal(normalized.diagram.spec.forces?.[0].magnitude, 0)` |
| Unknown diagram kind in storage | Falls back to the derived `free_body` spec | `assert.equal(normalized.diagram.spec.kind, 'free_body')` |
| Unsupported diagram kind at render | `{ ok: false, issues: ['Unsupported …'] }`, no throw | `assert.match(unsupported.issues[0], /Unsupported/)` |
| Hostile SVG label | XML-escaped | `assert.doesNotMatch(hostile.svg, /<script|<img/)` |
| Unbounded chart points | Finite points only, capped at 240 | `assert.ok((result.svg.match(/L /g) || []).length <= 240)` |
| Transient AI 503/502 | Retry with jittered backoff (max 3) | `assert.deepEqual(sleeps, [1125, 2250])` |
| AI 400/401/403 | No retry; typed error with status | `assert.equal(error.status, 400)` |
| Fenced JSON / trailing comma | `repairJsonText` once, then validate | `assert.equal(result.repaired, true)` |
| Schema mismatch | Diagnostics, no retry | `assert.equal(calls, 1)` |
| Abort before request | No network call, no retry | `assert.equal(calls, 0)` |
| Abort mid-request | Retry loop stops immediately | `assert.equal(calls, 1)` |
| Same diagram spec twice | Byte-identical SVG | `assert.equal(renderDiagramSvg(s).svg, renderDiagramSvg(s).svg)` |

Run:

```bash
npx tsx --test "src/lib/builder/*.test.ts" src/lib/stimuli/stimulusStudio.test.ts src/lib/diagrams/technicalDiagram.test.ts
```
