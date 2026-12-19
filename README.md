# Papertrail · TEA Assessment Platform

A teacher-first assessment platform: unique paper variants, returnable tests with
custom revision timers, criterion-referenced analytics, a nuanced debate lab, an
AI integration backend and Papertrail's own exam lockdown kiosk.

## Stack

| Layer | Technology |
|---|---|
| Frontend | React 19 + Vite + TypeScript |
| Main API | Node/Express (`server.ts`) deployed as `api/index.mjs` |
| Data | PostgreSQL + Drizzle ORM (Supabase/Postgres adapters) |
| AI backend | Python (`api/ai_integrations.py`, `api/py/debate_analyzer.py`) |
| Lockdown kiosk | Java 21 + HTML/CSS/JS (`lockdown-app/`) |
| Grade aggregator | Go (`api/go/rubric-aggregator.go`) |
| Integrity engine | Rust → WebAssembly (`rust-integrity/`) with a TS fallback |

## Quick start

```bash
npm install
npm run dev          # Express + Vite on http://localhost:3000
```

Copy `.env.example` to `.env` and fill in the values you need. Never commit `.env`.

## Test every language

| Language | Command |
|---|---|
| TypeScript | `npm test` |
| Typecheck | `npm run lint` |
| Python | `npm run test:python` |
| Java + lockdown web | `npm run lockdown:test` |
| Go | `go test ./...` |
| Rust/Wasm | `cargo test --manifest-path rust-integrity/Cargo.toml` |

The Go toolchain and Rust toolchain are only needed for their own suites; the app
runs without them thanks to the TypeScript fallbacks.

## Polyglot layout

```
api/                          Vercel functions (Node, Python, Go)
  index.mjs                   Express app entrypoint
  ai_integrations.py          Python AI backend entrypoint
  py/debate_analyzer.py       Python debate analysis function
  go/rubric-aggregator.go     Go rubric aggregation function
go/rubricaggregator/          Go engine + tests
rust-integrity/               Rust crate (hash chain, paste-burst scoring)
src/lib/integrity/            TypeScript integrity fallback (+ parity tests)
python/ai_backend/            Python AI backend package + tests
lockdown-app/                 Java kiosk, web exam shell, AES-256 vaults
src/lib/debate/               Formats, round engine, flow, analytics, adjudication
src/lib/curriculum/           Framework meta-schema and aggregation
src/lib/resilience/           Auth/DB failover, circuit breaker, snapshots
docs/                         Architecture and API contracts
```

## Build & deploy

```bash
npm run build
vercel --prod
```

Production: https://paper-trail-assessmentvercelapp.vercel.app

## Environment variables

See `.env.example` for the full list. Key names only: `GEMINI_API_KEY`,
`OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `MISTRAL_API_KEY`, `OPENROUTER_API_KEY`,
`GROQ_API_KEY`, `DEEPSEEK_API_KEY`, `POSTGRES_URL`/`DATABASE_URL`, `SESSION_SECRET`,
`PT_AI_LOG_SECRET`, `PT_AI_LOG_ADMIN_TOKEN`, `PT_ABUSE_SALT`, `OWNER_EMAIL`,
`OWNER_USER_ID`, `PT_LOCKDOWN_SECRET`, `PT_TEACHER_KEY`, `DEBATE_REASONING_MODELS`.

Add them in Vercel with `vercel env add <NAME> production`.
