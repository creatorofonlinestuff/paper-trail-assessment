# Papertrail Assessment - Project AGENTS.md

## What this repo is

React 19 + Vite frontend with an Express API (`server.ts`), Drizzle/PostgreSQL data
layer, a Python AI backend on Vercel, and a Java-based PaperTrail Lockdown kiosk.
AI is a co-pilot: teachers approve every generated paper, grade and return.

## Commands

| Command | Purpose |
|---|---|
| `npm run dev` | Express + Vite dev server (`tsx server.ts`) |
| `npm run build` | Production Vite build |
| `npm run lint` | `tsc --noEmit` (must be clean) |
| `npm test` | Full TypeScript test suite (`tsx --test "src/**/*.test.ts"`) |
| `npm run test:e2e` | Authenticated Playwright suite (needs `npx playwright install chromium`; reuses a running dev server) |
| `npm run test:prod` | Production `dist/` smoke suite on the pinned port 4187 |
| `npm run verify:prod` | lint + unit tests + build + production smoke gate |
| `npm run test:python` | Python AI backend tests (unittest) |
| `npm run test:lockdown:web` | Lockdown web-vault tests |
| `npm run lockdown:test` | Java JUnit + web vault tests |
| `npm run lockdown:run` | Build and launch the lockdown kiosk |
| `npm run build:ext` | Package the Manifest V3 extension into `dist-extension/` |
| `go test ./...` | Go rubric aggregator tests (Go toolchain required) |
| `cargo test --manifest-path rust-integrity/Cargo.toml` | Rust/Wasm integrity tests |
| `vercel --prod --yes` | Deploy to https://paper-trail-assessment.vercel.app |

## Architecture

- `docs/modules/` - portable blueprint library. Start at `docs/modules/README.md`;
  each self-contained `.md` carries contracts, equations, core code and test
  invariants for one subsystem (builder/studios, psychometrics, sync,
  exam security, curriculum/interop, pt-ui). Read the targeted blueprint
  instead of scanning the source tree.
- `docs/ARCHITECTURE_FAILOVER.md` - layers, Vercel topology, auth/DB failover.
- `docs/API_CONTRACTS.md` - strict JSON payloads and error shapes.
- `src/lib/contracts/apiContracts.ts` - Zod contracts; validate with `validateContract`.
- `src/lib/resilience/` - auth failover (primary -> cached JWKS -> offline session),
  database failover (primary -> encrypted snapshot -> reconciliation), circuit breaker.
- `src/lib/aiPaperAccessPolicy.ts` - backend always sees the paper; the AI coach is
  teacher-gated (`full` / `objectives_only` / `none`).
- `src/lib/curriculum/` - framework meta-schema, aggregation, prompt compiler.
- `src/lib/debate/` - formats (WSDC/BP/Public Forum), round engine, flow sheet,
  speech analytics, rubric adjudication, nuanced grading engine.
- `src/lib/security/` - CSPRNG credential generator, AES-256-GCM exam vault,
  PBKDF2-SHA512 password verifiers.
- `src/lib/storage/safeLocalStore.ts` - versioned, self-healing localStorage.
- `python/ai_backend/` - deployed Python AI backend (`api/ai_integrations.py`),
  including the debate analyzer served by `api/py/debate_analyzer.py`.
- `lockdown-app/` - Java kiosk + HTML/CSS/JS exam shell + AES-256 vaults.
- `go/rubricaggregator/` - Go grade-distribution engine with the Vercel function
  `api/go/rubric-aggregator.go` and the TypeScript parity fallback
  `src/lib/debate/rubricAggregator.ts`.
- `rust-integrity/` - Rust/Wasm answer-snapshot hash chain and paste-burst scoring,
  with `src/lib/integrity/` as the always-available TypeScript fallback.

## API surface (main Node app)

- `/api/cloud/*` - workspace, attempts, return-with-timer, revision diff, analytics.
- `/api/exam/*` - SEB-verified exam bundle delivery.
- `/api/seb/*` - SEB config, launch tickets, redeem.
- `/api/ai/debate-grade` - authenticated debate grading (contract-validated).
- `/api/platform/resilience` - failover tiers and paper-access policy summary.
- `/api/security/*` - credential generation, encrypted exam vault lock/unlock.
- Python function: `/api/ai_integrations` (`?action=health|review|requests|best-fit|stats`).

## Environment variable names

`GEMINI_API_KEY`, `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `MISTRAL_API_KEY`,
`OPENROUTER_API_KEY`, `GROQ_API_KEY`, `DEEPSEEK_API_KEY`, `YOUTUBE_API_KEY`,
`APP_URL`, `SESSION_SECRET`, `ADMIN_EMAILS`, `SEB_BROWSER_EXAM_KEY`,
`POSTGRES_URL` / `DATABASE_URL`, Supabase keys (`SUPABASE_URL`,
`SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `VITE_SUPABASE_URL`,
`VITE_SUPABASE_PUBLISHABLE_KEY`), `PT_AI_LOG_SECRET`, `PT_AI_LOG_ADMIN_TOKEN`,
`PT_LOCKDOWN_SECRET`, `PT_TEACHER_KEY`, `DEBATE_REASONING_MODELS`.

Never commit values. Add them with `vercel env add <NAME> production`.

## Conventions

- No comments unless they explain non-obvious intent.
- Pure, deterministic engines in `src/lib/*` with colocated `*.test.ts`.
- React components in `src/components`, PascalCase; UI primitives from `./UI`.
- Database changes: update `src/db/schema.ts` AND the DDL in `src/db/index.ts`.
- Respect teacher sovereignty and paper-access policy in every AI feature.

## Agent notes (append-only - every agent must keep this current)

Rule for future agents: when you add or change a feature, append one line below with
what, where, and how to verify it. Never write secrets, prompt text, env values or student
data here - names and paths only. If a change alters a command or the architecture,
update the matching section above too.

- Mark budget calibration: `src/lib/markBudgetValidator.ts` (1-2 / 3-4 / 6-8 / 10-20 mark tiers,
  4-mark C&C = 2 listening + 2 reading, vrai/faux justification, `autoRebalanceMarks`).
  Verify: `npx tsx --test src/lib/markBudgetValidator.test.ts`. Builder panel: `MarkBudgetPanel.tsx`.
- Question type profiles: `src/lib/questionTypeProfiles.ts` (word envelope, rubric steps, answer format).
- Rubric appeal studio + moderation queue: `src/lib/appeals/rubricAppeal.ts`,
  `AppealStudio.tsx`, `AppealsModerationQueue.tsx`. An administrator denial is final for teachers.
- Live classroom command center: `src/lib/proctoring/liveCommandCenter.ts` (Hawkes + Wasserstein alerts,
  +5m/+10m grants capped at 30m).
- Diagnostic spaced plan: `src/lib/study/diagnosticStudyPlan.ts` (CT-BKT forgetting + guarded G-DINA).
- Prompt vault: server-only `src/server/promptVault.ts`, encrypted gitignored `prompts.env`,
  defaults in `src/lib/ai/promptRegistry.ts`. Regenerate: `npx tsx scripts/generate-prompt-vault.ts`.
- Launch resilience: `safeLocalStore.ts` mirrors a `::backup` slot; `workspaceSnapshot.ts` restores the
  last-known-good profile when `getMe` fails. Corrupt derived caches opt out with `restoreFromBackup: false`.
- Dev visual harness: `/?preview=next-tier` with `npm run dev` (guarded by `import.meta.env.DEV`).
- Owner recognition: `parseOwnerPolicy` reads `ADMIN_OWNER_EMAILS` (trimmed, case-insensitive, comma-separated)
  then falls back to `ADMIN_EMAILS`; `/api/admin/roles/bootstrap` grants `owner` to a matching signed-in email.
  Verify: `npx tsx --test src/lib/rbac.test.ts`.
- Stimulus Studio: `src/lib/stimuli/stimulusStudio.ts` (structured stimuli, CSV/JSON tables, one-go prompt,
  subject-aware saved prompt/structure library). UI: `StimulusStudio.tsx`, Diagram Studio: `DiagramStudio.tsx`.
  Verify: `npx tsx --test src/lib/stimuli/stimulusStudio.test.ts`.
- Deterministic diagrams: `src/lib/diagrams/technicalDiagram.ts` (spec -> escaped inline SVG: axes, free body,
  incline, conical pendulum, circuit, geometry). Verify: `npx tsx --test src/lib/diagrams/technicalDiagram.test.ts`.
- Database runtime: `/api/health` reports `database: ready|degraded` plus `engine`, `mode` and `label`
  (`live (embedded-postgres)` when no external Postgres is configured); `databaseConfigSummary()` names redacted
  env vars without values. `PORT` is env-driven. Verify: `npx tsx --test src/db/databaseConfig.test.ts src/db/pgliteRuntime.test.ts`.
- Test version history + IT sync: `src/lib/versions/testVersionHistory.ts` (SHA-256 Merkle DAG, Rabin chunks,
  immutable restore, delta outbox merge/ack), UI `VersionHistoryDrawer.tsx`, wired into `Builder.tsx`.
  Verify: `npx tsx --test src/lib/versions/testVersionHistory.test.ts`.
- Builder question studio: `src/lib/builder/studioState.ts` (prompt/stimulus/diagram layers, Rabin block refs,
  PQ fingerprint, PCG64 diagram seeds, ARIA), `studioAiClient.ts` (abort, 3-attempt backoff, Zod repair) and
  `studioSchemas.ts`. UI `QuestionStudioPanel.tsx` inside every Builder question card; AI route
  `/api/ai/studio-generate`. Studio state persists per assessment in safeLocalStore and is included in the
  version-history content, so a restore rehydrates all three layers atomically.
  Verify: `npx tsx --test "src/lib/builder/*.test.ts"`.
- Deterministic math core: `src/lib/math/pcg64.ts` (PCG-XSL-RR-128/64, Lemire bounded ints),
  `cuckooFilter.ts` (4-slot buckets, 12/16-bit fingerprints, base64url), `csrMatrix.ts` (CSR encode/decode,
  O(1) row slices, binary-search cells) and `adaptiveEngine.ts` (Glicko-2, 3PL IRT, KL selection, FSRS).
  CSR is returned by `/api/cloud/assessments/:id/matrix` with `X-Grading-Matrix-Encoding: csr-v1`; PCG64 now
  drives paper option/order shuffles and diagram parameter re-rolls.
  Verify: `npx tsx --test "src/lib/math/*.test.ts"`.
- Offline transport: `src/lib/sync/idbTransport.ts` (IndexedDB stores for merkle blocks, delta outbox and
  session snapshots; safeLocalStore fallback; idempotent causal drain with online/heartbeat gating).
  Verify: `npx tsx --test src/lib/sync/idbTransport.test.ts`.
- Keyset pagination: `src/db/keysetPagination.ts`; `/api/cloud/assessments?limit=&cursor=` pages on
  `(updated_at, id)` and `?view=lean` returns projection DTOs. Composite indexes live in `src/db/index.ts`
  and `src/db/schema.ts`. Verify: `npx tsx --test src/db/keysetPagination.test.ts`.
- Visual audit harness: `/?preview=next-tier` includes the Question studio view; screenshots
  `docs/visual-audit/question-studio-1440x900.png` and `docs/visual-audit/question-studio-390x844.png`
  were captured with Playwright at 1440x900 and 390x844 (zero console errors, zero horizontal overflow).
- Variant planner + sparse gradebook: `src/lib/math/variantEngine.ts` (returnable per-student variants,
  option orders and diagram seeds from one master seed, Cuckoo-filter dedupe, serializable state) and
  `gradebookMatrix.ts` (CSR gradebook rows/summary, partial-page merge, corrupt-payload fallback).
  Verify: `npx tsx --test src/lib/math/variantEngine.test.ts src/lib/math/gradebookMatrix.test.ts`.
- Concurrent dev servers: `HMR_PORT` overrides Vite's HMR port (default 24678) so a second instance can run
  beside another one; `PORT` still selects the HTTP port.
- Embedded Postgres tests: `src/db/ddl.ts` is the single source of the idempotent DDL, shared by the live boot
  (`src/db/index.ts`) and `src/db/pgliteHarness.test.ts`, which boots `@electric-sql/pglite` twice and asserts
  index-only keyset plans, `updated_at` triggers and delta-outbox rollback/replay.
  Verify: `npx tsx --test src/db/pgliteHarness.test.ts`.
- Tier-2 psychometrics: `src/lib/math/mirtDiagnosis.ts` (M-CIRT Fisher scoring + DINA Q-matrix bitmasks),
  `compressedSensing.ts` (OMP sparse screener), `pomdpKnapsack.ts` (belief update, information-gain policy,
  0-1 multidimensional knapsack), `growthKalman.ts` (2D Kalman + absorbing Markov, <150 B state),
  `streamingSketches.ts` (t-Digest, Count-Min Sketch, HyperLogLog) and `semanticHash.ts` (Product Quantization
  + 64-bit SimHash). Verify: `npx tsx --test "src/lib/math/*.test.ts"`.
- Zero-leak exam envelope: `src/lib/security/examEnvelope.ts` (HKDF per-attempt keys, AES-GCM-256 grading
  payloads, HMAC-SHA256 commitments, Merkle proofs, deep grading-field stripping and leak audits).
  Verify: `npx tsx --test src/lib/security/examEnvelope.test.ts`.
- Mastery & cohort surfaces: `StudentMasteryPortal.tsx` and `TeacherCohortTelemetry.tsx` (strictly `pt-ui`),
  reachable from `/?preview=next-tier` under the Student mastery and Cohort telemetry tabs. The design system
  lives at `src/components/ui/pt-ui.tsx`; there is no shadcn installation and none should be added.
- Embedded runtime: `src/db/pgliteRuntime.ts` runs @electric-sql/pglite as the zero-config Postgres (filesystem in
  `.papertrail/pglite`, memory when the filesystem cannot persist, `PAPERTRAIL_EMBEDDED_DB=false` opts out);
  `src/db/ddl.ts` is the single DDL source. Verify: `npx tsx --test src/db/pgliteRuntime.test.ts`.
- Adaptive exam + grading: `src/lib/exam/adaptiveSession.ts` (PCG64 variants, Cuckoo seen set, KL routing, POMDP
  hints, byte-for-byte checkpoints), `src/lib/security/gradingPipeline.ts` (sealed envelope, replay rejection,
  M-CIRT/DINA/Kalman/Markov/FSRS in one transaction), routes in `src/server/adaptiveExamRoutes.ts`
  (`/api/exam/adaptive/*`), runner `src/components/exam/AdaptiveExamRunner.tsx`.
  Verify: `npx tsx --test src/lib/exam/adaptiveSession.test.ts src/lib/security/gradingPipeline.test.ts`.
- Boards & interoperability: `src/lib/curriculum/boardEngine.ts` (IB MYP A–D, DP, AP, IGCSE, custom),
  `src/lib/interop/qti.ts` (QTI 2.1 package export/import with SVG, stimuli and rubric), `src/lib/interop/lti13.ts`
  (RS256 launch verification + AGS grade passback); UI `BoardInteropPanel.tsx`.
  Verify: `npx tsx --test src/lib/curriculum/boardEngine.test.ts src/lib/interop/interop.test.ts`.
- Visual audit: `docs/visual-audit/adaptive-exam-desktop-1440.png` and `adaptive-exam-mobile-390.png` were captured
  with Playwright after a live start -> answer -> reload/resume -> submit flow (zero console errors, zero
  horizontal overflow, no answer keys in the captured network payloads).
- Durable cloud mirror: `src/lib/sync/firebaseBridge.ts` writes committed Merkle blocks, delta-CRDT packets and
  session snapshots to the IndexedDB transport first, then mirrors them to namespaced Firestore collections and
  hydrates a cold start back from them (independent per-collection failure handling, mirrored acks).
  Verify: `npx tsx --test src/lib/sync/firebaseBridge.test.ts`.
- Firebase session + offline role claims: `src/lib/auth/firebaseSession.ts` (custom-claim role parsing, WebCrypto
  HMAC offline restore, `users/<uid>/` Firestore scoping), SDK edge in `firebaseAuthAdapter.ts`.
  Verify: `npx tsx --test src/lib/auth/firebaseSession.test.ts`.
- Free-response auto-grader: `src/lib/exam/freeResponseGrader.ts` (MYP/AP/custom rubrics, PQ band centroids, Wilson
  confidence intervals, 64-bit SimHash plagiarism/collusion, teacher override hooks).
  Verify: `npx tsx --test src/lib/exam/freeResponseGrader.test.ts`.
- Live-session telemetry drawer: `src/components/TeacherLiveSessionDrawer.tsx` (active attempts, Firebase + PGlite
  health, FR confidence alerts, QTI 2.1 / LTI 1.3 export) shown under `/?preview=next-tier` in the Live session and
  FR grading tabs. Verify: `npm run dev` + the preview tabs, `npm run lint`.
- Modular blueprint library: `docs/modules/README.md` indexes six code-complete `.md` modules; barrel boundaries
  live in `src/lib/{auth,math,sync,exam,interop,curriculum}/index.ts` and `src/components/ui/index.ts`.
  Verify: `npx tsx scripts/check-module-cycles.ts src/lib src/components/ui`.
- DIF fairness + item compromise: `src/lib/math/itemFairness.ts` (Mantel-Haenszel alpha/delta/ETS A-B-C,
  logistic uniform/non-uniform DIF, EWMA + CUSUM leak monitor).
  Verify: `npx tsx --test src/lib/math/itemFairness.test.ts`.
- Live classroom SSE + co-authoring CRDT: `src/lib/sync/liveClassroomStream.ts` (delta-encoded <200 B frames,
  persisted frame log, deterministic reconnect) and `src/lib/sync/coAuthorCrdt.ts` (LWW map + RGA sequence,
  Merkle-DAG snapshots). Verify: `npx tsx --test src/lib/sync/liveClassroomStream.test.ts src/lib/sync/coAuthorCrdt.test.ts`.
- Proctoring console: `src/components/LiveProctoringConsole.tsx` (strictly pt-ui) under `/?preview=next-tier`
  in the Proctoring & DIF tab; blueprint `docs/modules/07-live-proctoring-and-dif-fairness.md`.
  Verify: `npm run dev` + the tab, Playwright 1440x900/390x844, `npm run lint`.
- Authenticated live SSE edge: `src/server/liveClassroomRoutes.ts` + `liveClassroomService.ts` behind
  `requireAuth`, durable frames in `src/lib/sync/liveClassroomStore.ts` (PGlite first, Firestore mirror and
  cold-start hydration via the `firebaseBridge.ts` FirestoreLike contract).
  Verify: `npx tsx --test src/lib/sync/liveClassroomStore.test.ts src/server/liveClassroomService.test.ts src/server/liveClassroomRoutes.test.ts`.
- Prerequisite remediation: `src/lib/math/knowledgeGraph.ts` (Tarjan SCC guard, BKT, exact/PCG64-sampled
  Shapley, remediation micro-quizzes). Verify: `npx tsx --test src/lib/math/knowledgeGraph.test.ts`.
- Printable booklet + OMR: `src/lib/print/examBookletEngine.ts` (PCG64-seeded booklet/OMR template) and
  `src/lib/print/omrDecoder.ts` (Otsu + homography bubble decoding, <50 ms budget). UI
  `LearningRecoveryConsole.tsx` in the `/?preview=next-tier` BKT & Print/OMR tab.
  Verify: `npx tsx --test src/lib/print/examBookletEngine.test.ts src/lib/print/omrDecoder.test.ts`.
- Module blueprint 08: `docs/modules/08-sse-edge-bkt-and-omr.md`.
- Subject-aware adaptivity: `src/lib/math/subjectAdaptivity.ts` (subject profiles, EAP/MAP 3PL estimation,
  GPCM partial credit, Fisher-information selection, BKT + Ebbinghaus review scheduling), wired into
  `src/lib/exam/adaptiveSession.ts` through the optional `subject` config.
  Verify: `npx tsx --test src/lib/math/subjectAdaptivity.test.ts src/lib/exam/adaptiveSession.test.ts`.
- Context-locked studio assets: `src/lib/stimuli/contextLock.ts` and `assetRegistry.ts` validate a
  stimulus/diagram against the question text, then version it; tables `stimulus_assets`/`diagram_assets`
  in `src/db/schema.ts` + `src/db/ddl.ts`; routes in `src/server/studioAssetRoutes.ts`
  (`POST/GET /api/studio/assets`). `DiagramStudio.tsx` blocks insert on a context mismatch.
  Verify: `npx tsx --test src/lib/stimuli/contextLock.test.ts src/server/studioAssetRoutes.test.ts`.
- Schema bootstrap + DB error surfacing: `SCHEMA_VERSION` marker in `src/db/index.ts` forces the idempotent
  `src/db/ddl.ts` once per version (advisory-locked, verified-core fallback); `src/db/dbErrorLog.ts` unwraps
  Drizzle causes into logs and `/api/health.lastDatabaseError`; assessment hydration degrades instead of
  failing the list. Verify: `npx tsx --test src/db/dbErrorLog.test.ts src/db/pgliteHarness.test.ts`.
- Perceptual palette engine + shared catalog: `src/lib/perceptualPalette.ts` (OKLCH, harmonies,
  colorblind-safe ramps, APCA repair), `src/lib/paletteCatalog.ts` (optimistic store, dual persistence),
  `src/lib/paletteServerSync.ts`, picker `src/components/PalettePicker.tsx`, table `user_palettes`,
  routes `src/server/paletteRoutes.ts` (`GET/POST/DELETE /api/palettes`).
  Verify: `npx tsx --test src/lib/perceptualPalette.test.ts src/lib/paletteCatalog.test.ts src/server/paletteRoutes.test.ts`.
- Real-time admin sync + diagnostics: `src/lib/sync/adminEventBus.ts`, `src/lib/adminRealtimeClient.ts`,
  `src/server/adminRealtimeRoutes.ts` (`POST/GET /api/admin/events`, SSE stream, `/api/admin/diagnostics`),
  table `admin_events`; `AdminWorkspace.tsx` shows the live-sync chip and DB/asset/TCC cards.
  Verify: `npx tsx --test src/lib/sync/adminEventBus.test.ts src/lib/adminRealtimeClient.test.ts src/server/adminRealtimeRoutes.test.ts`.
- Multidimensional adaptive measurement: `src/lib/math/mirtAdaptive.ts` (KL item selection, TCC, SEM),
  exposed at `/api/exam/adaptive/measurement-curve`. Verify:
  `npx tsx --test src/lib/math/mirtAdaptive.test.ts`.
- Sealed blind tests: `src/lib/security/blindTest.ts` (owner preview, unstarted-student metadata-only,
  admin blindness, strict metadata allowlist) enforced by `/api/admin/blind-tests` in
  `src/server/adminRealtimeRoutes.ts`, the Admin "Blind tests" tab and the Builder blind-test card.
  Verify: `npx tsx --test src/lib/security/blindTest.test.ts src/server/adminRealtimeRoutes.test.ts`.
- Variant rigor audit: `src/lib/variants/variantEquivalence.ts` (3PL a/b/c gates, TCC +/-2%, n-gram clone
  ceiling, diagram-value lock) blocks non-equivalent variants in `CustomExamGeneratorModal.tsx`.
  Verify: `npx tsx --test src/lib/variants/variantEquivalence.test.ts`.
- UI interaction layer: tactile transitions, focus rings, modal/skeleton motion and the blind/audit/admin
  styles appended to `src/styles.css`; audited with Playwright at 1440x900 and 390x844
  (`docs/visual-audit/ui-polish-*.png`, zero console errors, zero horizontal overflow).
- Embedded Postgres row mapping: `src/db/pgliteRuntime.ts` forwards Drizzle's `rowMode: 'array'` to PGlite; without
  it every column mapped to `undefined` and credential login always returned 401. Verify:
  `npx tsx --test src/db/pgliteRuntime.test.ts` plus a real register -> login round-trip.
- Smudge canvas stability: `src/components/SmudgeColorCanvas.tsx` keeps the parent extract callback in a ref and
  coalesces pointer moves with requestAnimationFrame, so a parent render can never wipe the painted block.
- Studio AI lifecycle: `src/lib/builder/studioAiClient.ts` enforces `STUDIO_REQUEST_TIMEOUT_MS` (25s) on
  `StudioRequestController`, exposes `didTimeOut`, and Diagram/Stimulus studios clear their busy state in `finally`.
  Verify: `npx tsx --test src/lib/builder/studioAiClient.test.ts`.
- Mark-aware prompts: `markAwareGenerationBrief` + `detectCommandTerm` in `src/lib/markBudgetValidator.ts` are injected
  into every question-studio generation and the main paper `material`; opt-in training anchors come from
  `QuestionBankTrainingPanel`. Verify: `npx tsx --test src/lib/markBudgetValidator.test.ts`.
- Adaptive bank + offline drafts: `src/lib/questionBank/{adaptiveBank,backgroundSynthesis}.ts`,
  `src/lib/offline/draftStore.ts`, `src/workers/draftSynthesis.worker.ts`, UI `QuestionBankTrainingPanel.tsx`
  (consent lives in `assessment.blueprintJson.question_bank_training`). Verify:
  `npx tsx --test "src/lib/questionBank/*.test.ts" src/lib/offline/draftStore.test.ts` and the Mark budget preview tab.
- Paper sync revision timeline: `src/lib/versions/{syncRevisionTimeline,syncRevisionClient}.ts`, table
  `paper_sync_revisions`, routes `/api/cloud/assessments/:id/revisions`, surfaced as the Cloud sync tab in
  `VersionHistoryDrawer.tsx`. Verify: `npx tsx --test src/lib/versions/syncRevisionTimeline.test.ts src/server/syncRevisionRoutes.test.ts`.
- Authenticated E2E: `e2e/{auth,palette,studio}.spec.ts` + `playwright.config.ts` sign up a fresh teacher through the
  real form, switch portals, persist a palette across reload, prove the AI busy state clears on failure, exercise
  the worker/IndexedDB draft tray, and synthesize a 12-mark extended rubric with a conserved mark sum.
  Verify: `npm run test:e2e` (7 tests).
- Semantic bank + MMR anchors: `src/lib/questionBank/adaptiveBank.ts` adds L2-normalized local embeddings,
  a centroid semantic index, joint posterior mass and consent-gated MMR anchor selection (returns [] without
  consent). Verify: `npx tsx --test src/lib/questionBank/adaptiveBank.test.ts`.
- Cloud draft refinement: `src/lib/offline/draftRefinement.ts` (state machine, idempotency key, backoff,
  mark-conservation gate), `draftRefinementRunner.ts` (online-event/periodic tick + cross-tab lease),
  `draftRefinementClient.ts` and `POST /api/ai/refine-draft` (server re-validates the rubric sum).
  Verify: `npx tsx --test src/lib/offline/draftRefinement*.test.ts`.
- Admin realtime auth failures are terminal: a 401/403 stops the poller instead of retrying forever.
  Verify: `npx tsx --test src/lib/adminRealtimeClient.test.ts`.
- Admin panel test teardown unmounts inside `act` before deleting the JSDOM globals, removing the post-test
  `window is not defined` race. Verify: 15 consecutive `npx tsx --test src/components/AdminRolesPanel.test.ts` runs.
- Mobile ergonomics layer (end of `src/styles.css`): `100dvh`, `env(safe-area-inset-*)`, 44x44 touch targets,
  16px mobile inputs (no iOS auto-zoom), overflow containment and mobile-only removal of backdrop blur/shadows.
  `index.html` uses `viewport-fit=cover` and non-blocking Google Fonts. Verify: `e2e/mobile.spec.ts` audits
  320/390/430px for overflow, tap sizes and input font size.
- Portal-level code splitting: `src/App.tsx` lazy-loads `TeacherPortal` and `StudentPortal` behind the existing
  loading screen, cutting the entry bundle from ~3,980 kB to ~1,848 kB. Verify: `npm run build` shows separate
  `TeacherPortal-*.js` / `StudentPortal-*.js` chunks.
- Tonal design system: `editorial-ink` palette (registered in `paperUtils.ts` and `storageUtils.ts`'s allowlist)
  plus theme-derived `--surface-{canvas,elevated,sunken}`, `--hairline` and `--ring-focus` tokens at the end of
  `styles.css`; component polish covers tabular numerals, tinted pill badges, MCQ accent states and the active
  bottom-nav pill.
- Print/PDF stylesheet: `@media print` at the end of `styles.css` sets A4 geometry, running header/footer margin
  boxes, exact color adjustment, break-safe question/rubric/code blocks, MCQ bubble/answer-key markers and
  overflow-safe tables. `src/lib/studentReportPdfEngine.ts` renders a self-contained A4 report document.
  Verify: `npx tsx --test src/lib/studentReportPdfEngine.test.ts` and `e2e/print.spec.ts`.
- Welcome tour overlap: `.qst-modal` is now the flex container, so `.qst-body` is the only scroll region
  (`flex: 1 1 auto; min-height: 0`) and the footer can never be covered by overflowing step content.
  Verify: the Skip button is the top element at 390px and `e2e/helpers.ts` clicks it natively.
- 3PL adaptive engine: `src/lib/psychometrics/irtAdaptiveEngine.ts` (3PL probability and Fisher information,
  61-point EAP grid, damped Newton refinement, MFI selection with TEKS content balancing and Sympson-Hetter
  exposure control). Verify: `npx tsx --test src/lib/psychometrics/irtAdaptiveEngine.test.ts`.
- BKT mastery HMM: `src/lib/psychometrics/bayesianKnowledgeTracing.ts` (four-parameter skill updates,
  exponential forgetting, TEKS mastery matrix and next high-leverage recommendation). Verify:
  `npx tsx --test src/lib/psychometrics/bayesianKnowledgeTracing.test.ts`.
- Offline attempt CRDT: `src/lib/psychometrics/examAttemptCrdt.ts` (LWW-map merge ordered by sequence then
  actor, tombstones, monotonic write-ahead log, compaction and an optional IndexedDB adapter). Verify:
  `npx tsx --test src/lib/psychometrics/examAttemptCrdt.test.ts`.
- Dual print modes: `src/lib/print/printMode.ts` reads `?print=student|answer-key|graded` into
  `data-print-mode`; the print stylesheet renders blank circles for student booklets and green checkmark
  badges plus rubric rationales for answer keys and graded attempts. Verify: `e2e/print.spec.ts`.
- Psychometrics lab: `PsychometricsLab.tsx` under the `3PL & BKT lab` tab of `/?preview=next-tier`
  demonstrates adaptive administration and TEKS retention updates. Verify: `e2e/mobile.spec.ts` at 390px.
- Structured stimulus documents: `src/lib/stimuli/stimulusDocument.ts` normalizes AI/legacy output into
  bounded typed blocks (paragraphs, lists, real tables, math, code, inline SVG diagrams, HTTPS-only figures),
  reorganizes markdown into blocks and never throws on hostile input; `stimulusPrompt.ts` teaches the exact
  `stimulus-document.v1` JSON contract; `StimulusDocumentView.tsx` renders it with KaTeX and the deterministic
  diagram engine. Verify: `npx tsx --test src/lib/stimuli/stimulusDocument.test.ts` and the Stimulus document tab.
- Eye-comfort contrast guard: `src/lib/theme/contrastGuard.ts` (WCAG relative luminance, HSL contrast repair,
  four low-strain presets, CSS-variable export, safe storage round-trip) surfaced by `EyeComfortThemePanel.tsx`.
  Verify: `npx tsx --test src/lib/theme/contrastGuard.test.ts`.
- Marks awareness engine: `src/lib/marks/marksEngine.ts` (hierarchical mark budget, parent/child validation,
  board pacing, markscheme step audit, mark-to-difficulty calibration, criterion balance and exact rebalancing).
  Verify: `npx tsx --test src/lib/marks/marksEngine.test.ts`.
- Math/currency sanitizer: `src/lib/mathSanitizer.ts` repairs bare `frac{}`/`sqrt()` commands, wraps contiguous
  LaTeX once, rewrites currency to `USD 50,000` and never touches fenced code or existing math. It runs inside
  `MathText`. Verify: `npx tsx --test src/lib/mathSanitizer.test.ts`.
- Choice normalization: `src/lib/questionOptions.ts` maps `mcq`/`multiple_choice`/`multi-select`/`true/false`
  aliases and string/object/newline option shapes; `StudentPortal` uses it so AI-emitted `{key,text}` options
  render instead of an empty question. Verify: `npx tsx --test src/lib/questionOptions.test.ts`.
- Structured stimuli in the exam: `StudentPortal` parses `stimulus_document`/JSON sources with
  `normalizeStimulusDocument` and renders `StimulusDocumentView` above the prompt. Verify: `npm run lint` and
  the authenticated student shell E2E.
- Stale-chunk recovery: `src/lib/preloadRecovery.ts` reloads once on Vite `vite:preloadError` (guarded by a
  60s session window), and `vercel.json` marks `/` and `/index.html` no-store while hashed assets stay
  immutable. This is what caused the jsPDF dynamic-import failure after a deployment.
  Verify: `npx tsx --test src/lib/preloadRecovery.test.ts`.
- MYP 4 syllabus guard: `src/lib/curriculum/mypSyllabusGuard.ts` blocks DP/CBSE-only topics, catches negative
  physical decay unless the boundary is requested, and audits Criterion B stage order + stage diagram; the
  scope contract is injected into `buildStimulusDocumentPrompt` for MYP 4.
  Verify: `npx tsx --test src/lib/curriculum/mypSyllabusGuard.test.ts`.
- Sub-part mark caps: `src/lib/marks/markCaps.ts` enforces 4 per sub-part, 8 per question (12 Criterion B),
  splits oversized blobs into several capped questions without losing marks, reconciles an exact paper budget
  and audits `[n]` tags. Verify: `npx tsx --test src/lib/marks/markCaps.test.ts`.
- Deterministic grading core: `src/lib/grading/answerEquivalence.ts` (fractions, decimals, percentages,
  repeating decimals, simplified surds, mixed numbers, unit variants), `markPointAudit.ts` (evidence-required
  point audit, ECF only after a lost dependency, total reconciliation), `rubricGating.ts` (MYP lower-band
  gating) and `deterministicGrading.ts` (bald-answer, keyword-soup, prompt-injection and carry-forward policy).
  `graderConsistency.test.ts` runs 29 adversarial fixtures and proves zero drift across repeated runs.
  Verify: `npx tsx --test "src/lib/grading/*.test.ts"`.
- Batch calibration: `src/lib/grading/batchCalibration.ts` compares anchor residuals (lenient/harsh, z-score,
  recommended offset) and detects per-batch distribution drift and monotonic strictness trends.
  Verify: `npx tsx --test src/lib/grading/batchCalibration.test.ts`.
- Strict AI grade reconciliation: `validateGradeResponse` can require a rationale per criterion, enforce
  criterion maxima and reject a total that contradicts its point sum; `GRADING_EVIDENCE_CONTRACT` is injected
  into the grading requests and a failed validation now retries with an explicit critique.
  Verify: `npx tsx --test src/lib/gradingResponseSchema.test.ts`.
- Markscheme audit UI: `MarkschemeAuditTable.tsx` renders point / max / awarded / evidence / why / how-to-earn
  and stacks into cards below 760px; reachable from the Grading audit tab in `/?preview=next-tier`.
- Browser PDF export: `e2e/pdf-export.spec.ts` dynamically imports the real jsPDF chunk in Chromium and asserts
  both student and teacher presets return a non-empty `%PDF-` file with zero console errors.
- Playwright MCP visual audit: `docs/visual-audit/mcp-{mobile,desktop}-*.png` at 375x812 and 1440x900 show zero
  horizontal overflow, zero console errors, no clipped SVG and no undersized mobile targets; the mobile
  grading table was restacked after the first pass found four clipped elements.
- Git push auth: the Windows credential manager held a stale token (HTTP 401). `gh` is authenticated, so a
  helper that reads `gh auth token` at push time works: `git push origin main` after
  `git config --local credential.helper "!f() { echo username=creatorofonlinestuff; echo \"password=\$(gh auth token)\"; }; f"`.
- Local learning-AI grading gateway: `src/lib/grading/learningAiHandler.ts` + `learningAiContract.ts` back
  `/api/ai-learning` for `grading_assist` and `grade_whole_paper` with temperature 0, strict point
  reconciliation, one critique retry and honest offline degradation. Verify:
  `npx tsx --test src/lib/grading/learningAi*.test.ts`.
- Real-world grounding: `src/lib/realWorld/dataSources.ts` adapters for World Bank, Open-Meteo, USGS and NASA
  POWER with retrieval timestamps, cache, HTTPS-only source validation and no fabricated fallbacks;
  `/api/real-world/data` in `src/server/realWorldRoutes.ts`; UI `RealWorldDataPanel.tsx`.
  Verify: `npx tsx --test src/lib/realWorld/dataSources.test.ts`.
- Live grading audit: `src/lib/grading/liveAudit.ts` builds evidence-labelled rows and the certainty flag
  (`High Certainty — Deterministic Match`, `Verified Rubric Match`, `Flagged for Teacher Review`);
  `GradingAuditDisclosure.tsx` renders it in the Student result and Teacher Grader screens.
  Verify: `npx tsx --test src/lib/grading/liveAudit.test.ts` and the Grading audit preview tab.
- Sandbox mode: `?sandbox=1&as=student|teacher` forces the isolated demo client even on configured deployments
  (`supabaseClient.ts`), auto-signs the demo account once (`AuthView.tsx`) and never touches production
  Supabase data. The seeded `TEA2026` paper supports the full join -> sit -> submit loop.
  Verify: `npx playwright test e2e/sandbox.spec.ts`.

- Production smoke gate: `playwright.prod.config.ts` pins `vite preview` to port 4187 (`PAPERTRAIL_PROD_PORT`
  moves it, `PLAYWRIGHT_BASE_URL` targets a deployment) with `reuseExistingServer: false`;
  `e2e-prod/production-smoke.spec.ts` asserts the hashed production module entry, non-empty `#root`, zero
  page/console errors, zero failed static assets and zero `vite:preloadError` on landing, student and teacher
  routes. Verify: `npm run test:prod` or `npm run verify:prod`.
- Class invite privacy engine: `src/lib/privacy/classInviteEngine.ts` (anonymous_code / institutional_email /
  adaptive_hybrid, salted join-code hashing, PII-free `redactRosterForRole`, certainty tiers and bulk release),
  `classInviteStore.ts`, `src/db/classInviteRepositories.ts`, tables `class_invites` / `class_roster_members`,
  routes `src/server/classInviteRoutes.ts` (`/api/classes/*`), console `ClassInvitePrivacyPanel.tsx` under
  `/?preview=next-tier`. Verify:
  `npx tsx --test src/lib/privacy/classInviteEngine.test.ts src/server/classInviteRoutes.test.ts`.
- PDF theme tokens: `src/lib/pdf/pdfThemeTokens.ts` (pt-ui Editorial Ink palette, page safe zones, certainty and
  badge tokens, per-preset `pdfContentPolicy`) is consumed by `assessmentPdfExport.ts`; renderers may not carry
  raw hex/RGB literals. Verify: `npx tsx --test src/lib/pdf/pdfThemeTokens.test.ts`.

- Unauthenticated palette hydration: `src/lib/paletteServerSync.ts` skips the optional `/api/palettes` read when
  no session header exists (no console 401) while writes still fail loudly. Verify:
  `npx tsx --test src/lib/paletteServerSync.test.ts`.
- Blind moderation engine: `src/lib/moderation/blindModerationEngine.ts` (states, policy matrix, three presets,
  deterministic trigger evaluation, cohort load simulation, allowlist projection, discrepancy reconciliation,
  release gate). Verify: `npx tsx --test src/lib/moderation/blindModerationEngine.test.ts`.
- Moderation persistence and routes: tables `moderation_policies` / `submission_moderation_records` in
  `src/db/schema.ts` + `src/db/ddl.ts` (schema version 7), `src/db/moderationRepository.ts`, routes
  `src/server/moderationRoutes.ts` (`/api/classes/:classId/moderation/*`). Existing class bulk release now
  withholds unresolved moderation states when the route receives a moderation store. Verify:
  `npx tsx --test src/server/moderationRoutes.test.ts src/server/classInviteRoutes.test.ts`.
- Classes & Invites in the main teacher nav: `TeacherPortal.tsx` renders `ClassInvitePrivacyPanel` +
  `BlindModerationQueue` (policy view = `ModerationThresholdTuner`) under the `classes` tab; the
  `/?preview=next-tier` console stays as a backward-compatible preview.
- Student class join: `src/components/JoinClassCard.tsx` in the Student Portal home (PT-XXXX-XXXX formatting,
  ambiguous-symbol rejection, local claim token, Candidate #NNNN, released/withheld status via
  `GET /api/classes/:classId/me`); batch minting and CSV/PDF invite slips come from
  `src/lib/pdf/classRosterSlipPdf.ts` in `ClassInvitePrivacyPanel.tsx`.
  Verify: `npx tsx --test src/lib/pdf/classRosterSlipPdf.test.ts`, `e2e/classPrivacy.spec.ts`.
- Join brute-force hardening: `src/lib/privacy/joinRateLimiter.ts` bounds per-IP and per-code attempts on
  `/api/classes/join`; digest comparison is constant-time (`constantTimeEqualHex`); `server.ts` warns when
  `PT_JOIN_CODE_SALT` is unset in production while keeping the `SESSION_SECRET` fallback.
  Verify: `npx tsx --test src/server/classInviteRoutes.test.ts src/lib/privacy/classInviteEngine.test.ts`.
- Production smoke coverage: `e2e-prod/production-smoke.spec.ts` now opens the teacher Classes & Invites
  workspace and the student Join Class dialog in sandbox mode with zero console/page errors and no unauthenticated
  `/api/classes/` probes. Verify: `npm run test:prod`.
- Board-aware figure director: `src/lib/figures/boardFigureDirector.ts` (IB MYP/DP, AP, IGCSE, A Level, CBSE
  profiles, figure-worthiness heuristics, kind selection across diagram/infographic/chart/flow/matrix/map,
  PCG64-seeded originality scenarios, per-paper dedupe, `boardOriginalityBrief` for paper generation).
  Verify: `npx tsx --test src/lib/figures/boardFigureDirector.test.ts`.
- Deterministic figure fallback: `src/lib/figures/fallbackFigure.ts` renders every figure kind as escaped,
  printable SVG (data URL) with no hosted provider. Verify:
  `npx tsx --test src/lib/figures/fallbackFigure.test.ts`.
- Embedded paper figures: `src/server/paperFigureService.ts` plans a paper once, generates with bounded
  concurrency and degrades per figure; route `POST /api/ai/paper-figures` in `advancedAiRoutes.ts`; Builder calls
  it after paper generation when `includeGeneratedMedia` is on and merges `image_data_url`/`media_caption` into
  questions that lack media. Verify: `npx tsx --test src/server/paperFigureService.test.ts`.
- Mark-by-mark justified rubrics: `auditRubricJustifications` in `src/lib/grading/markPointAudit.ts`
  (per-point tariff/code/how-to-earn/justification + exact rubric total), optional `requireJustification` in
  `auditMarkPoints`, and `MARKS_JUSTIFIED_RUBRIC_DIRECTIVE` in `src/lib/promptNuance.ts` injected into Builder
  paper generation and the question studio. Verify:
  `npx tsx --test src/lib/grading/markPointAudit.test.ts src/lib/figures/*.test.ts`.
- Student difficulty & pacing estimator: `src/lib/pacing/pacingEstimator.ts` (board minutes-per-mark profiles,
  four command-term tiers, stimulus reading, figure inspection and rubric-step overhead, difficulty index,
  fatigue curve, bottleneck flags) and `src/lib/pacing/translationPacingDiff.ts` (before/after board translation
  delta, target window fit, material question shifts, auto-fit mark trim). UI: `PacingStrip.tsx` in the Builder
  canvas header. Verify: `npx tsx --test src/lib/pacing/pacingEstimator.test.ts src/components/PacingStrip.test.ts`.
- Cipher performance guard: `polymorphicCipher.test.ts` now warms up WebCrypto, uses a generous absolute
  ceiling and a load-independent 4x-payload scaling assertion instead of a single tight wall-clock budget.
  Verify: `npx tsx --test src/lib/polymorphicCipher/polymorphicCipher.test.ts`.
- Strict grading loop: `src/lib/grading/strictGradingLoop.ts` enforces rubric-valid mark codes, tariffs,
  quoted evidence and concrete justifications around `auditMarkPoints({ requireJustification: true })`,
  strips unsubstantiated marks and reconciles totals in exact hundredths (`exactMarks.ts`); structured counters
  live in `gradingTelemetry.ts`. Wired into `deterministicGrading.ts`, `/api/ai-learning`
  (`learningAiHandler.ts`) and the comprehensive marking endpoint in `server.ts`.
  Verify: `npx tsx --test src/lib/grading/strictGradingLoop.test.ts src/lib/grading/learningAiHandler.test.ts`.
- Two-pass bulk calibration: `src/lib/grading/bulkCalibration.ts` (stratified 5-8 anchors, deterministic
  batches, blind anchor block, 1.5 SD drift guard) and `src/server/bulkGradingService.ts` (bounded pool,
  anchor injection, automatic re-audit of drifted batches); route `POST /api/ai/bulk-grade-calibrated`.
  Verify: `npx tsx --test src/lib/grading/bulkCalibration.test.ts src/server/bulkGradingService.test.ts`.
- Atomic teacher overrides: `src/lib/grading/gradebookOverride.ts` rewrites one audited row's justification
  and recomputes question/paper totals exactly; `GradingMatrix.tsx` sums criterion marks with `sumMarks` and
  `MarkschemeAuditTable.tsx` renders Mark code / Max / Earned / How to earn / Justification / Evidence.
  Verify: `npx tsx --test src/lib/grading/gradebookOverride.test.ts`.
- Multi-board sandbox: `src/lib/boards/boardMetaSchema.ts` (one validated `BoardProfile` for seven presets plus
  custom boards; mark families, command-term matrix, exact boundaries, compensatory floors),
  `src/lib/boards/gradeAggregator.ts` (exact-hundredths aggregation and cohort distribution) and
  `src/db/boardRepositories.ts` + `src/server/boardSandboxRoutes.ts` (`/api/boards`, `/api/boards/:id/simulate`),
  table `custom_boards` (schema v9). UI `BoardStudioPanel.tsx` under the Teacher Board Sandbox tab.
  Verify: `npx tsx --test src/lib/boards/boardMetaSchema.test.ts src/server/boardSandboxRoutes.test.ts`.
- Cross-board translator: `src/lib/boards/crossBoardTranslator.ts` (exact proportional mark rescaling with
  largest remainders, target mark-code taxonomy, command-term mapping, tariff splits, equivalence score,
  boundary remapping) exposed at `POST /api/ai/translate-board`.
  Verify: `npx tsx --test src/lib/boards/crossBoardTranslator.test.ts`.
- Unified PDF figures: `src/lib/pdf/pdfFigureUnifier.ts` normalises inline SVG/SVG data URLs/raster data
  URLs, strips active SVG content and teacher-only layers for student copies, aspect-fits print boxes, plans
  keep-together blocks and rasterizes SVG at 2x in the browser. The assessment PDF exporter embeds question
  figures through it. Verify: `npx tsx --test src/lib/pdf/pdfFigureUnifier.test.ts`.
- Blind peer review: `src/lib/peer/peerReviewEngine.ts` (balanced non-reciprocal blind assignment, student-safe
  rubric allowlist, calibration-weighted consensus with spread flags, EMA calibration, quorum decision).
  Verify: `npx tsx --test src/lib/peer/peerReviewEngine.test.ts`.
- `responses.audit_overrides` JSONB persists per-row override justifications (schema v9), written by
  `saveGradesForAttempt` and returned in the grading-matrix DTO.
  Verify: `npx tsx --test src/lib/grading/gradebookOverride.test.ts src/db/pgliteHarness.test.ts`.
- Peer-review pool end-to-end: table `peer_review_assignments` (schema v10), `src/lib/peer/peerReviewStore.ts`,
  `src/db/peerReviewRepositories.ts`, `src/server/peerReviewRoutes.ts`
  (`POST /api/assessments/:id/peer-pool`, `GET /api/peer-reviews/assigned`, `POST /api/peer-reviews/:id/submit`,
  `POST /api/peer-reviews/:id/moderate`, `GET /api/assessments/:id/peer-reviews`) and `PeerReviewStudio.tsx`
  under the Submissions matrix. Reviewer payloads are allowlisted (no author uid, name, email or submission id).
  Verify: `npx tsx --test src/server/peerReviewRoutes.test.ts`.
- AI prose rewrite for board translation: `POST /api/ai/translate-board` accepts `rewriteProse: true`, asks the
  gateway to adapt the prompt/descriptors, then keeps the rewrite only if the deterministic marks and the
  structural rubric audit still reconcile. Verify:
  `npx tsx --test src/server/boardSandboxRoutes.test.ts`.
- Export audit trail: `buildResponsesCsv` now emits the reconciled hundredths mark and the `Audit overrides`
  column (RFC 4180 quoted, formula-injection neutralized). Verify: `npx tsx --test src/lib/paperUtils.test.ts`.
- Permanent accessibility suite: `e2e/board-sandbox-translator.spec.ts` uses `@axe-core/playwright` on the board
  sandbox, translator and student join dialog at 1440x900 and 390x844. Verify: `npm run test:e2e`.
- Student peer drawer: `PeerReviewAssignedDrawer.tsx` in the Student peer tab consumes
  `GET /api/peer-reviews/assigned`, shows only neutral aliases plus the student-safe rubric, validates marks with
  `exactMarks.ts` and submits via `POST /api/peer-reviews/:id/submit`.
- PDF override trail: `assessmentPdfExport.ts` renders teacher `audit_overrides` as an "Adjusted by teacher"
  block in teacher copies only; student copies strip overrides, markschemes and rationales.
  Verify: `npx tsx --test src/lib/pdf/pdfFigureUnifier.test.ts`.
- Provider readiness: `/api/health` reports `ai` booleans from `aiProviderReadiness()` in `aiGateway.ts`
  (plus `imageGeneration`) and never a key, prefix or length. Verify:
  `npx tsx --test src/server/aiGateway.test.ts`.
- Zero-jargon UI policy: `src/lib/uiJargonGuard.ts` scans visible JSX text and user-facing attributes for banned
  internal terms; `uiJargonBaseline.json` freezes pre-existing copy so any new leak fails
  `src/lib/uiJargonGuard.test.ts`. Update the baseline only for pre-existing copy with
  `UPDATE_UI_JARGON_BASELINE=1`.

- Generation integrity: `src/lib/generation/paperIntegrity.ts` enforces the exact requested question
  count, semantic near-duplicate rejection, history/clone avoidance and an off-subject cliché guard;
  `normalizePaperQuestions` is applied in `/api/ai/generate-custom-exam` and
  `geminiClient.generateCustomExamPaper`. `CustomExamGeneratorModal` now has a Questions field.
  Verify: `npx tsx --test src/lib/generation/paperIntegrity.test.ts src/lib/customExamGeneratorEngine.test.ts`.
- One-line prompt expander: `src/server/promptExpander.ts` performs word-level intent analysis
  (difficulty, grade, board, subject, cognitive verbs) into a structured directive, exposed at
  `POST /api/ai/expand-prompt` and injected into custom paper generation; `expandPaletteMood` feeds
  concrete cues into `/api/ai/recommend-palettes`. Verify: `npx tsx --test src/server/promptExpander.test.ts`.
- Append-only restore: `appendRestoreVersion` in `src/lib/versions/testVersionHistory.ts` records a
  restore as a new head (`Restored from vN`) and never deletes versions in between; the
  `VersionHistoryDrawer` persists it before applying the old content.
  Verify: `npx tsx --test src/lib/versions/testVersionHistory.test.ts`.
- Locked exports: `src/lib/security/lockedExport.js` style module at `src/lib/security/lockedExport.ts`
  (AES-GCM-256 + PBKDF2-SHA256 in the browser, selectable export policy, unambiguous password
  generator, no password or hash stored). Teacher UI: `LockedExportDialog.tsx` in the Builder.
  Admin requests: table `export_access_requests` (schema v11), `src/db/exportAccessRepositories.ts`,
  routes `src/server/exportAccessRoutes.ts`, IT tab `ITOperationsPanel.tsx`. A decision is final for
  that admin; only a different admin can supersede it. Request spam is rate-limited per test and
  globally. Verify: `npx tsx --test src/lib/security/lockedExport.test.ts src/server/exportAccessRoutes.test.ts`.
- Mobile exam shell: the final CSS block keeps the question above the question rail on phones and
  pins the rail as a safe-area-aware jump strip; the nested exam `<main>` is now a labelled region.
  Verify: `npx playwright test e2e/mobile-exam.spec.ts` at 390x844, 360x800 and 412x915
  (above-the-fold, zero overflow, zero Axe violations).
- Diagram draft fallback: `src/lib/builder/diagramDraft.ts` turns a one-line description into an
  editable `DiagramSpec` when the AI planner is unavailable or returns a bad shape; `DiagramStudio`
  always ends with a usable figure. Verify: `npx tsx --test src/lib/builder/diagramDraft.test.ts`.
- Zero-jargon baseline is now empty (`src/lib/uiJargonBaseline.json` = `{}`); all previous legacy
  entries were rewritten in plain English. Verify: `npx tsx --test src/lib/uiJargonGuard.test.ts`.
- Playwright port override: `PAPERTRAIL_E2E_PORT` (or `PORT`) selects the E2E base URL so a second
  instance can run beside another dev server; default remains 3000.

- Psychometric balance and choice plausibility: `src/lib/generation/psychometricAudit.ts` scores each
  item's demand from marks, thinking level, command word and stimulus, flags difficulty cliffs,
  recall runs, repeated command words, giveaway/duplicate/absurd choices, length bias and fixed answer
  positions. `psychometricAuthoringDirective()` is injected into custom paper generation, and
  `GeneratedCustomExam.psychometrics` is persisted into the draft blueprint.
  Verify: `npx tsx --test src/lib/generation/psychometricAudit.test.ts`.
- Margin co-pilot: `src/lib/comments/marginComments.ts` holds per-question threads, replies,
  author-only editing, resolve/reopen, safe one-click suggestions, student projection (always empty),
  live presence merge and local persistence. `MarginCoPilot.tsx` renders inside each Builder question
  card and its notes are part of the version-history content, so a restore brings them back.
  Verify: `npx tsx --test src/lib/comments/marginComments.test.ts src/components/MarginCoPilot.test.ts`.
- Calibrated bulk grading is now the default path behind `GradingMatrix` "Grade all": it calls
  `POST /api/ai/bulk-grade-calibrated` per question across the selected scripts, persists the
  returned marks and justifications, shows a plain-English summary banner with flagged scripts,
  and falls back to the previous per-script loop if the endpoint is unavailable.
- Continuous measurement engine: `src/lib/psychometrics/irtEngine.ts` (3PL and GPCM response models,
  analytic Fisher information, Gauss-Hermite quadrature via Sturm bisection + Christoffel weights,
  test information, SEM precision bands, exact score distributions and plain-English coaching).
  `psychometricAudit.ts` now attaches the coaching summary as `measurement` on its report.
  Verify: `npx tsx --test src/lib/psychometrics/irtEngine.test.ts src/lib/generation/psychometricAudit.test.ts`.
- Exact paper assembly: `src/lib/generation/optimalPaperAssembler.ts` maximizes measurement information
  under an exact question count, exact marks (integer hundredths from `exactMarks.ts`), assessment-objective
  quotas, topic bounds and a near-duplicate cosine gate using branch and bound with admissible
  knapsack/cardinality relaxations. Verify: `npx tsx --test src/lib/generation/optimalPaperAssembler.test.ts`.
- Agreement and marker severity: `src/lib/psychometrics/raterAgreement.ts` (Krippendorff's alpha with
  nominal/ordinal/interval/ratio metrics and missing data, plus zero-sum marker offsets fitted by
  alternating conditional fitting and plain-English moderation alerts).
  Verify: `npx tsx --test src/lib/psychometrics/raterAgreement.test.ts`.
- Margin-comment persistence (schema v12): table `margin_comments`, `src/db/marginCommentRepositories.ts`,
  routes in `src/server/marginCommentRoutes.ts` (`GET/PUT/DELETE /api/cloud/assessments/:id/margin-comments`).
  The assessment scope comes from the URL and the owner from the session; the student projection is always
  empty. Verify: `npx tsx --test src/server/marginCommentRoutes.test.ts src/db/pgliteHarness.test.ts`.
- Live look-and-feel studio: `src/lib/theme/livePaletteStudio.ts` combines three accessible paper themes,
  an optional seed colour and three question voices into a deterministic before/after preview.
  UI `LivePaletteStudio.tsx` sits at the top of the AI Studio tab.
  Verify: `npx tsx --test src/lib/theme/livePaletteStudio.test.ts`.
- Authoring and grading E2E: `e2e/authoring-integrity.spec.ts` (exact generated question count with unique
  stems, v1 -> v2 -> v3 -> restore v1 -> v4 trail, margin note survives reload and stays out of the student
  preview, palette studio, overflow at 1440x900 and 390x844) and `e2e/grading-and-locked-export.spec.ts`
  (calibrated Grade all against a stubbed endpoint, password-locked export never persisted, Axe + overflow
  at both viewports). The GradingMatrix cell button now carries its visible status inside the accessible
  name. Verify: `npm run test:e2e`.
- Hierarchical moderation: `src/lib/psychometrics/moderationEngine.ts` splits the script-marker graph into
  connected islands, fits empirical-Bayes marker severity/scale with per-island zero-sum and unit-product
  constraints, projects de-biased marks, rounds to half marks with minimum distortion and queues wide-spread
  scripts. UI `ModerationPanel.tsx` is mounted in `GradingMatrix` (applies to the draft marks) and
  `PeerReviewStudio`. Verify: `npx tsx --test src/lib/psychometrics/moderationEngine.test.ts`.
- Adaptive measurement: `src/lib/psychometrics/adaptiveEngine.ts` (EAP/MAP with analytic likelihood
  gradient/Hessian, normal or Jeffreys prior, 2D compensatory-MIRT information with D/A-optimality, expected
  KL and MFI item selection, exposure control and topic quotas). Verify:
  `npx tsx --test src/lib/psychometrics/adaptiveEngine.test.ts`.
- Moderation persistence (schema v13): tables `moderation_runs` and `rater_scores`,
  `src/db/moderationRepositories.ts`, routes in `src/server/markerModerationRoutes.ts`
  (`POST /api/cloud/assessments/:id/moderation/{compute,apply,revert}`, `GET .../moderation`). Student views
  receive `{ moderation: null }` with no severities or deltas. Verify:
  `npx tsx --test src/server/markerModerationRoutes.test.ts src/db/pgliteHarness.test.ts`.
- Sandbox role pinning: `?sandbox=1&as=student|teacher` now selects that demo identity on every page load
  (`pinSandboxRole` in `demoSupabase.ts`), so a Playwright run can hand off from a student's submitted paper
  to the teacher's grading desk in one browser context. Verify: `e2e/student-to-teacher-lifecycle.spec.ts`.
- Lifecycle E2E: `e2e/student-to-teacher-lifecycle.spec.ts` sits the seeded paper as a student, submits it,
  re-enters as the teacher, grades the batch against a stubbed endpoint, checks the moderation panel and
  downloads both student and teacher PDFs; layout and serious accessibility faults are audited at
  1440x900 and 390x844. Verify: `npm run test:e2e`.

- Schema v14 adaptive practice: `item_calibration_params`, `adaptive_sessions` and `adaptive_responses`
  (owner-scoped, 2D posterior snapshot, exposure counters, quarantine flags) in `src/db/ddl.ts` +
  `src/db/schema.ts`; `src/db/adaptiveRepositories.ts`; pure domain `src/lib/adaptive/adaptivePractice.ts`
  (deterministic 2D EAP update, Fisher/KL selection, redacted student projection); routes
  `src/server/adaptivePracticeRoutes.ts` (`POST /api/adaptive/start`, `POST /api/adaptive/answer`,
  `GET /api/adaptive/:sessionId`, `GET /api/adaptive/teacher/:assessmentId`,
  `POST /api/calibration/recalibrate`). The server holds the answer key: the client only sends
  `selectedOptionIndex`. Runner `AdaptivePracticeRunner.tsx` + launcher `AdaptivePracticeLauncher.tsx`
  (Student Study lab). Verify:
  `npx tsx --test src/lib/adaptive/adaptivePractice.test.ts src/server/adaptivePracticeRoutes.test.ts src/components/AdaptivePracticeRunner.test.ts`.
- Item calibration, drift and DIF kernel: `src/lib/psychometrics/calibrationDriftEngine.ts` (analytic 3x3
  log-posterior gradient/Hessian for 2D MIRT, LM-damped Newton with line search, Z-score drift bands,
  logistic uniform/non-uniform DIF with ETS A/B/C and Mantel-Haenszel DIF). Verify:
  `npx tsx --test src/lib/psychometrics/calibrationDriftEngine.test.ts`.
- Reversible peer-review moderation: `peer_review_moderation_runs` snapshot table (Schema v14),
  `planPeerModeration` in `src/lib/peer/peerReviewModerationPatch.ts`, store methods `applyModeration` /
  `revertModeration`, routes `POST /api/assessments/:id/peer-reviews/moderation/{apply,revert}`, and
  `PeerReviewStudio` wires `ModerationPanel` apply/undo to them (no more notice-only). Verify:
  `npx tsx --test src/lib/peer/peerReviewModerationPatch.test.ts src/server/peerReviewRoutes.test.ts`.
- PDF text assertions: `e2e/helpers/pdfTextExtractor.ts` extracts real text with `pdfjs-dist` and a
  zero-dependency FlateDecode fallback; `e2e/student-to-teacher-lifecycle.spec.ts` asserts the teacher copy
  contains the mark scheme while the student copy excludes teacher-only and moderation strings.
  Verify: `npx playwright test e2e/student-to-teacher-lifecycle.spec.ts`.

- Schema v15 curriculum hierarchy: tables `academic_terms`, `curriculum_topics`, `unit_plan_resources`,
  `criterion_gradebook_entries`, `portfolio_artifacts`, `user_notifications` and `extension_api_tokens`, plus
  `users.is_admin` / `users.is_it_staff`, `assessments.term_id` / `curriculum_topic_id` and the scoped
  `item_calibration_params` columns, live in `src/db/ddl.ts` + `src/db/schema.ts` (SCHEMA_VERSION 15).
  Verify: `npx tsx --test src/db/pgliteHarness.test.ts`.
- Adaptive cold start: `src/lib/psychometrics/adaptiveBootstrap.ts` builds deterministic 2D MIRT priors and
  `src/db/adaptiveBootstrapRepository.ts` seeds `item_calibration_params` on the first adaptive start, so
  `AdaptivePracticeLauncher.tsx` no longer opens on "No calibrated items"; `/api/adaptive/start` also accepts
  `termId` / `topicId` to target the weakest term topics.
  Verify: `npx tsx --test src/lib/psychometrics/adaptiveBootstrap.test.ts src/server/adaptivePracticeRoutes.test.ts`.
- Term planning and progress reports: `src/lib/curriculum/termPlanner.ts` normalizes unit-plan topics, validates
  term headers/dates and projects longitudinal MYP criterion best fit.
  Verify: `npx tsx --test src/lib/curriculum/termPlanner.test.ts`.
- Curriculum, gradebook, portfolio and notification routes: `src/server/curriculumRoutes.ts`
  (`/api/curriculum/*`, `/api/notifications/*`) derive ownership from the session and force students onto their
  own gradebook/portfolio rows. Verify: `npx tsx --test src/server/curriculumRoutes.test.ts`.
- Chrome extension bridge: `src/server/extensionRoutes.ts` serves `/api/ext/v1/{context,clip,quick-drill}` with
  SHA-256 hashed `pt_ext_` bearer tokens and `/api/it/extension-tokens` for mint/list/revoke behind the reserved
  IT capability; drill payloads are projected to student-safe fields.
  Verify: `npx tsx --test src/server/extensionRoutes.test.ts`.
- Dual-portal access model: `src/lib/workspaceAccess.ts` gives every user Student + Teacher, reserves Admin for
  admins and IT for IT staff/admins, and honours sandbox overrides. UI: `src/components/shell/WorkspaceShell.tsx`,
  `SmartSuggestionsBar.tsx`, `src/components/it/ItDiagnosticsPanel.tsx` and `CurriculumTermPlanner.tsx`, reachable
  from `/?preview=next-tier` under the Dual portal, Curriculum terms and IT technicalities tabs.
  Verify: `npx tsx --test src/lib/workspaceAccess.test.ts`.
- Chrome extension package: `extension/` is a Manifest V3 popup (dual-role clipper, notification count, quick
  drill) built by `npm run build:ext` (`scripts/build-extension.mjs`) into `dist-extension/`; host access is
  limited to the Vercel deployment and localhost.
  Verify: `npx tsx --test src/lib/extension/extensionManifest.test.ts` and `npm run build:ext`.
- Dual-portal/term-planner/IT E2E: `e2e/curriculum-dual-portal.spec.ts` exercises portal switching, term/topic
  creation, criterion entry, artifact capture, token mint/revoke and zero serious/critical Axe findings at
  1440x900 and 390x844. Verify: `npx playwright test e2e/curriculum-dual-portal.spec.ts`.

- Polymorphic capability links (Schema v16): `src/lib/security/polymorphicLink.ts` seals an AES-256-GCM
  payload with a TTL, user/seat binding and nonce inside varied decoy `/c/...` paths; filler is cosmetic and
  tampering fails before any lookup. `src/db/capabilityLinkRepositories.ts` persists revocable rows in
  `capability_links` (SCHEMA_VERSION 16), and `src/server/capabilityLinkRoutes.ts` serves
  `POST/GET/DELETE /api/capability-links`, `GET /api/resolve-link` and the `/c/*` handoff with
  `no-store`, `no-referrer` and `noindex` headers plus a neutral 404.
  Verify: `npx tsx --test src/lib/security/polymorphicLink.test.ts src/lib/security/capabilityLinkStore.test.ts src/server/capabilityLinkRoutes.test.ts`.
- Protected-link UI: `src/components/ProtectedLinkPanel.tsx` + `src/lib/capabilityLinkClient.ts` are mounted in
  the assessment export modal (`AssessmentConfigExportModal.tsx`) and the IT personnel console
  (`ITOperationsPanel.tsx`); each mint shows the URL once and the list supports one-click revocation.
  Verify: `npm run lint` and `npx playwright test e2e/curriculum-dual-portal.spec.ts`.
- The `/c/*` handoff redirects into the SPA with `portal`/`assessmentId`/`termId`/`topicId`; `App.tsx` honours the
  `portal` override when resolving the initial workspace view. `vercel.json` rewrites `/c/*` to the serverless
  Express function and stamps `no-store`/`no-referrer`/`noindex` at the edge; without that rewrite decoy paths
  fall through to a static 404.

- Guest seat-locked handoffs (Schema v17): `src/lib/security/seatLockSession.ts` claims the first browser
  through a signed HttpOnly seat cookie plus a device fingerprint; `capability_links` gains
  `allow_guest_seat`/`seat_claimed_at`/`seat_id`/`seat_fingerprint_hash`/`seat_label`/`seat_generation`.
  A second device receives the same neutral 404, and `POST /api/capability-links/:id/reset-seat` (wired to
  "Reset seat" in `ProtectedLinkPanel.tsx`) releases the seat. `src/lib/security/examFlightRecorder.ts` is an
  append-only hash chain with paste-burst classification and deterministic reconciliation;
  `src/lib/sync/flightRecorderIdb.ts` persists it append-only in IndexedDB.
  Verify: `npx tsx --test src/lib/security/seatLockSession.test.ts src/lib/security/examFlightRecorder.test.ts src/server/capabilityLinkRoutes.test.ts`.
- Coupled BKT prerequisite graph (Schema v17): `src/lib/psychometrics/bktPrerequisiteGraph.ts` runs a BKT
  evidence update plus downward-only noisy-AND belief over a cycle-guarded DAG and reports the weakest
  ancestor. `curriculum_topics.prerequisite_topic_ids` stores the edges,
  `src/db/bktPrerequisiteRepository.ts` reads mastery from criterion evidence, and
  `/api/adaptive/start` pivots its pool to the root topic when `topicId` is supplied.
  Verify: `npx tsx --test src/lib/psychometrics/bktPrerequisiteGraph.test.ts`.
- Pairwise comparative judgment (Schema v17): `src/lib/psychometrics/pairwiseModeration.ts` fits
  Bradley-Terry-Luce with the MM algorithm, projects the cohort onto MYP 1-8, detects transitivity cycles and
  builds least-compared pairs; `PairwiseModerationStudio.tsx` supports `1`/`2` keyboard picks; comparisons
  persist in `pairwise_comparisons`. Verify:
  `npx tsx --test src/lib/psychometrics/pairwiseModeration.test.ts`.
- Command-term Rubric X-Ray (Schema v17): `src/lib/pedagogy/commandTermAnalyzer.ts` maps Describe/Analyze/
  Evaluate/Synthesize/Justify to required analytical moves and flags paragraphs missing them;
  `RubricXRayMargin.tsx` renders the margin dot with a one-sentence tip.
  Verify: `npx tsx --test src/lib/pedagogy/commandTermAnalyzer.test.ts`.
- Schema v17 UI is reachable from `/?preview=next-tier` under Root cause, Pairwise moderation and Rubric
  X-Ray, and the v15-v17 E2E now exercises guest-seat reset, the root-cause pill, eight pairwise picks and
  the X-Ray tip at both viewports. Verify: `npx playwright test e2e/curriculum-dual-portal.spec.ts`.

- Mobile hardening: `src/lib/mobile/visualViewport.ts` computes the keyboard inset and
  `useVisualViewportInset.ts` feeds a `--keyboard-inset` variable on the exam shell, so bottom-pinned exam
  controls lift above the iOS/Android software keyboard and the focused field scrolls into view.
  `RubricXRayMargin.tsx` swaps the margin dot for a 44px inline command-term coach below 768px, and
  `PairwiseModerationStudio.tsx` adds a sticky Script A | Script B | Side-by-side switch plus 48px thumb-zone
  Pick A / Skip / Pick B controls below 640px while keeping `1`/`2` on desktop.
  Verify: `npx tsx --test src/lib/mobile/visualViewport.test.ts` and `npx playwright test e2e/mobile-viewport-matrix.spec.ts`.
- Live flight recorder wiring: `src/lib/security/flightRecorderSession.ts` coalesces answer changes per
  question for 250 ms, drains before paste/visibility/submit events, and swallows storage failures;
  `src/components/exam/useExamFlightRecorder.ts` opens the append-only IndexedDB store and buffers events
  until it is ready. `StudentPortal.tsx` records question views, answer deltas, paste bursts, tab visibility
  and submission, and shows a compact attempt-log chip. `src/lib/security/sha256.ts` is a synchronous
  isomorphic SHA-256 so the chain runs in the browser (Web Crypto is async and `node:crypto` is stubbed).
  Verify: `npx tsx --test src/lib/security/sha256.test.ts src/lib/security/flightRecorderSession.test.ts`.
- Mobile performance: `NextTierPreview` is now `React.lazy` in `App.tsx`, keeping the dev-only studios out of
  the production entry chunk (entry fell from ~2.08 MB to ~1.54 MB, with a separate ~283 kB preview chunk).
  Verify: `npm run build` shows the `NextTierPreview-*.js` chunk.

- Server flight-chain sync: `src/lib/security/verifyFlightChain.ts` re-computes every SHA-256 link and
  recounts paste bursts, background switches and bounded clock skew; `src/server/flightChainRoutes.ts`
  (`POST/GET /api/attempts/:attemptId/flight-chain`) is scoped to the attempt student, assessment owner or an
  admin, is idempotent on the same head hash and refuses to overwrite a verified branch. Summaries persist on
  `attempts` (SCHEMA_VERSION 18, `src/db/flightChainRepository.ts`). Offline retry lives in
  `src/lib/flightRecorder/syncQueue.ts` + `src/lib/sync/flightSyncIdb.ts`, wired through
  `useExamFlightRecorder.syncChain()` on submit with online/visibility backoff.
  Verify: `npx tsx --test src/lib/security/verifyFlightChain.test.ts src/lib/flightRecorder/syncQueue.test.ts src/server/flightChainRoutes.test.ts`.
- Teacher flight badge: `src/components/teacher/FlightIntegrityBadge.tsx` shows verified events and paste
  bursts in the pairwise moderation header, with a 44px pill and an expandable details region.
- Isolated seat/integrity E2E: `scripts/e2e-seat-server.ts` runs the real capability and flight-chain
  routes over in-memory stores on port 4319 (test-only token endpoint, never deployed);
  `e2e/guest-seat-claim.spec.ts` proves first-device claim, HttpOnly/SameSite seat cookie, second-device
  neutral 404 with anti-leak headers, teacher reset, reclaim, and a verified chain upload the teacher can read.
  Verify: `npx playwright test e2e/guest-seat-claim.spec.ts`.
- Entry bundle budget: `MathText` now lazy-loads `MathTextRenderer.tsx` (KaTeX + markdown), the shared `UI`
  kit is split behind `ui/Button.tsx`, and `NextTierPreview`, `AIChatbot`, `ShortcutsHelpModal`, `AuthView`
  and the SEB views are lazy in `App.tsx`. The production entry is ~237 kB gzip (from 464 kB) with the
  heavy surfaces in separate chunks. Verify: `npm run build` lists `index-*.js` at < 300 kB gzip.

## Current open work

- Unique per-student variants, custom stakes and the teacher approval queue.
- Wiring auth/DB failover into every route.
- Parent/coordinator portals and the criterion gradebook.
- Figma design file `kFpJAhIFaHlSCXTwCduOhp` was created but remains empty: the Starter plan's Figma MCP
  call limit was reached before the frame could be drawn. Document designs in `docs/` until the quota resets.
