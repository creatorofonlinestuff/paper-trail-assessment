# Papertrail Architecture & Failover

Status: foundation implemented (contracts, coach access policy, failover adapters,
debate reasoning engine). Sections marked **next** are designed but not yet wired
into every route.

## 1. Design principles

1. **Teacher sovereignty.** AI recommends; a teacher approves. No generated paper,
   grade or return reaches a student without a teacher action.
2. **Backend authority, coach restraint.** The backend always sees a paper
   (it serves, grades, audits and returns it). The student-facing AI coach is
   teacher-gated and defaults to objectives-only.
3. **Deterministic first.** Policy, redaction, routing and rubric math are pure
   functions. Models explain or generate inside those guardrails.
4. **Degrade, never crash.** Every dependency call has a timeout, a fallback and a
   structured result. API payloads are strict and bounded.

## 2. Layer map

```
┌──────────────────────────────────────────────────────────────────────┐
│ CURRICULUM LAYER       frameworks · versions · competency tree        │
│                        unit plans · ATL skills (next)                │
├──────────────────────────────────────────────────────────────────────┤
│ ASSESSMENT CORE        paper builder · unique variants · delivery     │
│                        returnable attempts · custom stakes           │
├──────────────────────────────────────────────────────────────────────┤
│ REASONING LAYER        strict contracts → ethical review →            │
│                        reasoning-model routing → teacher review      │
│                        debate grading · best-fit · recommendations   │
├──────────────────────────────────────────────────────────────────────┤
│ ANALYTICS LAYER        criterion aggregation · growth curves          │
│                        what-if board simulator · cohort heatmaps      │
├──────────────────────────────────────────────────────────────────────┤
│ GOVERNANCE LAYER       teacher/student/coordinator/parent portals     │
│                        report cards · audit trail · AI visibility     │
└──────────────────────────────────────────────────────────────────────┘
```

## 3. Runtime topology (Vercel)

```
                       https://paper-trail-assessment.vercel.app
                                     │
              ┌──────────────────────┼───────────────────────┐
              ▼                      ▼                       ▼
     Vite static SPA          Node function            Python function
     dist/ (React)            api/index.mjs             api/ai_integrations.py
              │               (Express app)             (AI backend)
              │                      │                       │
              └───────────┬──────────┴───────────┬───────────┘
                          ▼                      ▼
                 Primary PostgreSQL        Encrypted request log
                 (Drizzle, Supabase)       (separate AES-256-GCM key)
```

## 4. Auth failover

```
request ──► requireAuth
              │
              ▼
      ┌──────────────────┐   ok   ┌────────────────────────────┐
      │ 1. Primary auth   │───────►│ session: tier=primary      │
      │ Supabase/Firebase │        └────────────────────────────┘
      └────────┬─────────┘
               │ provider unreachable / verify error
               ▼
      ┌──────────────────┐   ok   ┌────────────────────────────┐
      │ 2. Cached JWKS    │───────►│ tier=cached_jwks (degraded) │
      │ public keys on disk│       └────────────────────────────┘
      └────────┬─────────┘
               │ keys missing / token invalid
               ▼
      ┌──────────────────┐   ok   ┌────────────────────────────┐
      │ 3. Offline token  │───────►│ tier=offline_session       │
      │ HMAC + HttpOnly   │        │ (never bypasses a healthy  │
      │ SameSite=Strict   │        │  primary provider)         │
      └────────┬─────────┘        └────────────────────────────┘
               │ all fail
               ▼
            401 (structured, no stack trace)
```

Implementation: `src/lib/resilience/authFailover.ts`,
`offlineSessionToken.ts`. Integration point: `src/middleware/auth.ts`.

## 5. Database failover

```
read/write ──► primary Postgres ──► ok ──► return
                    │
                    │ connection / query failure
                    ▼
        ┌──────────────────────────────────────┐
        │ Encrypted local snapshot (AES-256-GCM)│
        │ keyed per record · sealed index       │
        └──────────────────┬───────────────────┘
                           │ primary returns
                           ▼
                 planReconciliation(local, remote)
                 ├── push  : local is newer / only local
                 ├── pull  : remote is newer / only remote
                 └── review: same timestamp+version → teacher
```

Implementation: `src/lib/resilience/localSnapshotStore.ts`,
`databaseFailover.ts`. The existing Postgres pool already tries multiple
connection strings in order (`src/db/index.ts`).

## 6. AI request pipeline

```
client payload
  └─► strict contract validation (Zod)      src/lib/contracts/apiContracts.ts
        └─► ethical review + redaction     python/ai_backend/ethics.py
              └─► paper access policy      src/lib/aiPaperAccessPolicy.ts
                    └─► reasoning router   src/lib/debate/gradingEngine.ts
                          └─► structured JSON (schema-validated)
                                └─► TEACHER REVIEW (never auto-final)
                                      └─► return / publish / override
```

Every response that carries AI marks has `teacherReviewRequired: true`.

## 7. Paper visibility matrix

| Viewer | Full paper | Question text | Answer key | Other students |
|---|---|---|---|---|
| Backend (server, grading, audit) | always | always | always | as needed for grading |
| Teacher portal | yes | yes | yes | yes |
| AI coach - `full` | policy | yes | only if allowed | never |
| AI coach - `objectives_only` (default) | policy | no | no | never |
| AI coach - `none` | no | no | no | never |

## 8. Folder structure (new pieces)

```
docs/
  ARCHITECTURE_FAILOVER.md
  API_CONTRACTS.md
src/lib/
  aiPaperAccessPolicy.ts        backend vs coach visibility + guardrails
  contracts/apiContracts.ts     strict Zod payloads + safe validation
  debate/                       formats, round engine, flow, analytics, grading
  curriculum/                   framework meta-schema + aggregation
  resilience/
    authFailover.ts             primary → cached JWKS → offline session
    circuitBreaker.ts
    databaseFailover.ts         primary → encrypted snapshot → reconcile
    failoverChain.ts
    localSnapshotStore.ts
    offlineSessionToken.ts
python/ai_backend/              deployed AI integration backend
lockdown-app/                   PaperTrail Lockdown kiosk (Java + web)
```

## 9. Environment

| Variable | Purpose |
|---|---|
| `SESSION_SECRET` | Offline session + existing Papertrail token signing |
| `AUTH_CACHED_JWKS` | Cached public keys JSON for auth tier 2 |
| `DEBATE_REASONING_MODELS` | Ordered `provider:model` reasoning chain |
| `PT_AI_LOG_SECRET` | AI request log encryption (separate from exam vault) |
| `PT_AI_LOG_ADMIN_TOKEN` | Read access to stored AI requests |
| `PT_LOCKDOWN_SECRET` | PaperTrail Lockdown handshake/vault |

## 10. Next wiring steps

- Route-level adoption of `resolveAuthenticatedUser` in `requireAuth`.
- Snapshot writes for in-progress attempts in the delivery route.
- Teacher approval queue for recommendations and returned-paper revisions.
- Unit planner → assessment linking and criterion gradebook views.
