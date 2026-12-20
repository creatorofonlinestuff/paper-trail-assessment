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
| `npm run test:python` | Python AI backend tests (unittest) |
| `npm run test:lockdown:web` | Lockdown web-vault tests |
| `npm run lockdown:test` | Java JUnit + web vault tests |
| `npm run lockdown:run` | Build and launch the lockdown kiosk |
| `go test ./...` | Go rubric aggregator tests (Go toolchain required) |
| `cargo test --manifest-path rust-integrity/Cargo.toml` | Rust/Wasm integrity tests |
| `vercel --prod --yes` | Deploy to https://paper-trail-assessment.vercel.app |

## Architecture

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
- Database degradation: `/api/health` reports `database: ready|degraded`; `databaseConfigSummary()` names redacted
  env vars without values. `PORT` is env-driven. Verify: `npx tsx --test src/db/databaseConfig.test.ts`.
- Test version history + IT sync: `src/lib/versions/testVersionHistory.ts` (SHA-256 Merkle DAG, Rabin chunks,
  immutable restore, delta outbox merge/ack), UI `VersionHistoryDrawer.tsx`, wired into `Builder.tsx`.
  Verify: `npx tsx --test src/lib/versions/testVersionHistory.test.ts`.

## Current open work

- Unique per-student variants, custom stakes and the teacher approval queue.
- Wiring auth/DB failover into every route.
- Parent/coordinator portals and the criterion gradebook.
