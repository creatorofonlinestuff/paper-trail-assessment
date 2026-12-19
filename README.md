# Papertrail

**A teacher-first assessment platform for schools that take learning seriously.**

Papertrail combines an assessment studio, returnable and revision-aware tests, criterion-referenced analytics, a debate training lab, a language & literature unseen-paper studio and a self-hosted exam lockdown kiosk - with AI acting strictly as a co-pilot. Teachers approve every paper, grade and return.

---

## Why Papertrail

- **Teacher sovereignty** - AI recommends; a teacher decides. Every AI-marked response carries `teacherReviewRequired`.
- **Returnable tests** - a teacher can reopen a submitted paper with a custom revision timer. Papertrail snapshots the answers first and audits exactly what changed.
- **Real curriculum data** - frameworks are data, not code: IB, Cambridge, CBSE/NEP, AP or a school's own experimental board, with best-fit, hurdle, weighted and decaying aggregation.
- **Debate that is a simulation** - WSDC, British Parliamentary, Public Forum, World Scholar's Cup, MUN, Indian Parliament and custom formats with protected time, POIs, flowing, speech analytics and rubric adjudication.
- **Unseen texts, not AI filler** - line-numbered literary and non-literary passages, line-anchored questions and multi-strand marking guides with per-question mark schemes.
- **Security by construction** - AES-256-GCM exam vaults, CSPRNG credentials, HMAC-signed student codes with atomic single-use redemption, and Papertrail Lockdown for exam rooms.

## Feature map

| Area | What it does |
|---|---|
| Assessment Studio | Build, blueprint, publish and share papers with open codes or SEB delivery |
| Returnable tests | Custom revision windows, pre-return snapshots, revision diffs, objective regrade |
| Curriculum Boards | Framework meta-schema, competency trees, what-if simulator, AI prompt compiler |
| Debate Lab | Format-enforced rounds, POI buzzer, flow sheet, dropped-argument radar, speech analytics, adjudication |
| Lang & Lit | Prose, poetry, speech, satire, visual campaign and paired texts with line-anchored tasks |
| Security & vault | Password/passphrase/join-code generator, AES-256-GCM locked exams, PBKDF2 verifiers |
| Admin & Roles | Owner/admin/sub-admin/member hierarchy, granular permissions, appeal overrides, audit trail |
| Analytics | Criterion aggregation, cohort heatmaps, pacing and growth insights |
| Lockdown | Java kiosk + web exam shell with encrypted vaults and signed device handshakes |

## Stack

| Layer | Technology |
|---|---|
| Frontend | React 19, Vite, TypeScript |
| Main API | Node/Express (`server.ts`) deployed as `api/index.mjs` |
| Database | PostgreSQL + Drizzle ORM |
| Auth | Supabase/Firebase with cached-key and signed offline fallbacks |
| AI backend | Python (`api/ai_integrations.py`, `api/py/debate_analyzer.py`) |
| Lockdown | Java 21 + HTML/CSS/JS (`lockdown-app/`) |
| Grade aggregator | Go (`api/go/rubric-aggregator.go`) |
| Integrity engine | Rust → WebAssembly with a TypeScript fallback |

## Quick start

```bash
npm install
npm run dev      # http://localhost:3000
```

Copy `.env.example` to `.env` and fill in what you need. Real secrets never leave your machine or Vercel's environment settings.

## Testing

| Language | Command |
|---|---|
| TypeScript | `npm test` |
| Typecheck | `npm run lint` |
| Python | `npm run test:python` |
| Go | `npm run test:go` |
| Rust / Wasm | `npm run test:rust` |
| Java + lockdown web | `npm run lockdown:test` |

Every engine has a tested fallback, so the app runs even when an optional toolchain is absent.

## Project layout

```
api/                  Vercel functions (Node, Python, Go)
src/lib/              Pure engines: debate, curriculum, langLit, psychometrics,
                      security, resilience, integrity, contracts, storage
src/components/       React UI (Teacher Portal, Student Portal, studios)
src/db/               Drizzle schema, repositories and runtime DDL
python/ai_backend/    Python AI backend + tests
lockdown-app/         Java kiosk, web exam shell, AES-256 vaults
rust-integrity/       Rust/Wasm integrity crate
go/rubricaggregator/  Go rubric engine
docs/                 Architecture, failover and API contracts
```

## Security & privacy

- Exam content and AI request logs are sealed with **separate** AES-256-GCM keys.
- Guest IP/device signals are stored only as salted one-way hashes.
- The backend always sees a paper (it must grade and return it); the AI coach is teacher-gated and defaults to objectives-only.
- Join codes are signed and consumed atomically server-side - replay returns 409.
- No plaintext passwords are stored: only salted PBKDF2-SHA512 verifiers.

## Deployment

```bash
npm run build
vercel --prod
```

Production: <https://paper-trail-assessment.vercel.app>

Add secrets with `vercel env add <NAME> production`. See `.env.example` for every variable name.

---

Built with care for teachers, students, debaters and the schools that support them.
