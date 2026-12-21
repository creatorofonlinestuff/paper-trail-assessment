# Papertrail Modular Blueprints

Self-contained, code-complete module references. Each file carries its purpose,
data flow, public contracts, the equations that govern it, the core production
code and the exact test invariants. Hand one `.md` file to an engineer or a new
AI session and it can understand, audit or port that module without scanning the
source tree.

## Modules

| # | Blueprint | Subsystem | Primary sources | Test command |
|---|---|---|---|---|
| 01 | [Builder & Studios](./01-builder-and-studios.md) | Question card lifecycle, Stimulus Studio, SVG diagrams, streaming AI | `src/lib/builder/`, `src/lib/stimuli/`, `src/lib/diagrams/` | `npx tsx --test "src/lib/builder/*.test.ts" src/lib/stimuli/stimulusStudio.test.ts src/lib/diagrams/technicalDiagram.test.ts` |
| 02 | [Adaptive Psychometrics & Math](./02-adaptive-psychometrics.md) | PCG64, Cuckoo filter, Glicko-2, 3PL/M-CIRT, DINA, OMP, Kalman, FSRS | `src/lib/math/` | `npx tsx --test "src/lib/math/*.test.ts"` |
| 03 | [Sync & Persistence](./03-sync-and-persistence.md) | Merkle-DAG, Rabin chunks, Delta-CRDT, IndexedDB, PGlite, Firestore | `src/lib/versions/`, `src/lib/sync/`, `src/db/` | `npx tsx --test src/lib/versions/testVersionHistory.test.ts src/lib/sync/*.test.ts src/db/*.test.ts` |
| 04 | [Exam Security & Grading](./04-exam-security-and-grading.md) | AES-GCM envelope, HMAC commitments, PQ + SimHash grader, grading pipeline | `src/lib/security/`, `src/lib/exam/freeResponseGrader.ts` | `npx tsx --test src/lib/security/examEnvelope.test.ts src/lib/security/gradingPipeline.test.ts src/lib/exam/freeResponseGrader.test.ts` |
| 05 | [Curriculum & Interop](./05-curriculum-and-interop.md) | MYP/DP/AP/IGCSE boards, CSR gradebooks, QTI 2.1, LTI 1.3 | `src/lib/curriculum/`, `src/lib/math/csrMatrix.ts`, `src/lib/interop/` | `npx tsx --test src/lib/curriculum/*.test.ts src/lib/math/csrMatrix.test.ts src/lib/interop/interop.test.ts` |
| 06 | [pt-ui Design System](./06-pt-ui-design-system.md) | Primitives, responsive invariants, accessibility | `src/components/ui/pt-ui.tsx`, `src/styles.css` | `npm run lint` + Playwright at 1440x900 / 390x844 |
| 07 | [Live Proctoring, DIF Fairness & Co-Authoring](./07-live-proctoring-and-dif-fairness.md) | SSE stream, Mantel-Haenszel/LR DIF, EWMA/CUSUM leak detection, CRDT co-authoring | `src/lib/math/itemFairness.ts`, `src/lib/sync/liveClassroomStream.ts`, `src/lib/sync/coAuthorCrdt.ts` | `npx tsx --test src/lib/math/itemFairness.test.ts src/lib/sync/liveClassroomStream.test.ts src/lib/sync/coAuthorCrdt.test.ts` |
| 08 | [SSE Edge, BKT Remediation & Printable OMR](./08-sse-edge-bkt-and-omr.md) | Authenticated SSE edge with PGlite/Firestore backing, prerequisite DAG + BKT + Shapley remediation, deterministic booklet/OMR | `src/server/liveClassroom*.ts`, `src/lib/sync/liveClassroomStore.ts`, `src/lib/math/knowledgeGraph.ts`, `src/lib/print/` | `npx tsx --test src/lib/sync/liveClassroomStore.test.ts src/server/liveClassroomService.test.ts src/server/liveClassroomRoutes.test.ts src/lib/math/knowledgeGraph.test.ts src/lib/print/examBookletEngine.test.ts src/lib/print/omrDecoder.test.ts` |

## Dependency direction

```
06 pt-ui ──► (presentational only)
01 builder/studios ──► 02 math (PCG64, PQ) ──► 03 sync (Rabin, Merkle)
04 exam security ──► 02 math (MIRT, DINA, Kalman, FSRS) + 05 interop types
05 curriculum/interop ──► 02 math (CSR)
03 sync/persistence ──► 02 math (PCG64 for ids)
```

Imports only ever point right/down this graph. `scripts/check-module-cycles.ts`
enforces it over `src/lib` and `src/components/ui` (348 modules, 0 runtime
cycles at the time of writing):

```bash
npx tsx scripts/check-module-cycles.ts src/lib src/components/ui
```

## Barrel boundaries

Each area exposes one public surface so callers never reach into internals:

| Barrel | Exports |
|---|---|
| `src/lib/math/index.ts` | PRNG, filters, CSR, psychometrics, sketches, PQ/SimHash, variants |
| `src/lib/sync/index.ts` | `IdbTransport`, `FirebaseBridge` |
| `src/lib/exam/index.ts` | Adaptive session, free-response grader |
| `src/lib/interop/index.ts` | QTI 2.1, LTI 1.3 |
| `src/lib/curriculum/index.ts` | Board engine, aggregation, frameworks, prompt compiler |
| `src/lib/auth/index.ts` | Firebase session, offline claims, scoped Firestore |
| `src/components/ui/index.ts` | All pt-ui primitives |

## Conventions every blueprint follows

1. **No secrets.** Environment variable *names* only; never values, prompt text or student data.
2. **Pure engines first.** Deterministic functions in `src/lib/*`, colocated `*.test.ts`, UI is a thin projection.
3. **One design system.** Every UI module composes `pt-ui`; adding shadcn or a second kit is forbidden.
4. **Tests are contracts.** `node:test` + `node:assert/strict`, run with `tsx --test`.
5. **Offline is a first-class state.** Every network path has a documented fallback and a test for the failure branch.

## Porting checklist

- Copy the code block from section 4 into a new `src/lib/<module>/`.
- Keep the public types from section 3 unchanged; adapt only the injected edges (storage, fetch, Firestore, query).
- Recreate the section 5 tests before changing behaviour.
- Run `npx tsc --noEmit`, `npm test`, `npm run build`.
