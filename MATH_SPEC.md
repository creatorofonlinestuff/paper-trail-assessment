# MATH_SPEC.md - Papertrail Assessment Mathematics

Single source of truth for every statistical model shared by the TypeScript
engine (`src/lib/psychometrics/assessmentModels.ts`), the Go port
(`go/psychometrics/`), the Python port (`python/ai_backend/assessment_models.py`)
and the Rust port (`rust-integrity/src/lib.rs`).

## Global conventions

- **Parity tolerance:** `1e-9` for exact algebraic identities; `1e-4` where a
  value is rounded for display. Every native test asserts the same fixtures as
  `assessmentModels.test.ts`.
- **Rounding:** all reported values use JavaScript `Math.round` semantics
  (half rounds toward +Infinity), 4 decimal places unless stated. Python and Go
  reproduce this with `floor(x * 10^p + 0.5) / 10^p`; never use banker's rounding.
- **Determinism:** no randomness, clocks or I/O inside a model. `nowMs` is
  always an explicit input.
- **Empty input:** every model returns a documented neutral value (usually `0`,
  or an explicit empty result) instead of throwing.
- **Clamping:** probabilities are clamped to valid ranges; item parameters are
  clamped exactly where documented below.

## The 20 models

| # | Model | Equation | Native |
|---|---|---|---|
| 1 | 1PL Rasch | `P = 1 / (1 + e^-(θ - b))` | Go `IRT1PLProbability` |
| 2 | 2PL | `P = 1 / (1 + e^(-D a (θ - b)))`, `D = 1.702` | Go `IRT2PLProbability` |
| 3 | 3PL | `P = c + (1 - c) / (1 + e^(-D a (θ - b)))`, `c ∈ [0, 0.499]` | Go `IRT3PLProbability` |
| 4 | Samejima GRM | `P(k) = P*(k) - P*(k+1)`, `P*(k) = 1/(1+e^(-D a (θ - b_k)))`, thresholds sorted ascending | Go `GradedResponseProbabilities` |
| 5 | Item information / MFI | `I(θ) = D² a² (1-P)(P-c)² / (P(1-c)²)`; select `argmax_j I_j(θ)` over unadministered items | Go `ItemInformation`, `MFISelectItem` |
| 6 | EAP ability | posterior mean over `N ≥ 11` grid points on `[θmin, θmax]` (default `81`, `[-4, 4]`) with `N(0,1)` prior; never infinite | Go `EAPAbility` |
| 7 | Cronbach's α | `α = K/(K-1) · (1 - Σσ²_item / σ²_total)`; `K ≥ 2`, `≥ 2` rows; `α-if-deleted` recurses | Go `CronbachAlpha` |
| 8 | McDonald's ω | `ω = (Σλ)² / ((Σλ)² + Σψ)`, residual variances floored at 0 | Go `McDonaldOmega` |
| 9 | Point-biserial | corrected item-total `r_pbis = ((M1 - M0)/SD_rest)·√(p(1-p))` | Go `PointBiserial` |
| 10 | Mantel-Haenszel DIF | `α_MH = Σ(ad/n) / Σ(bc/n)`; `Δ_MH = -2.35 ln α_MH`; ETS `A |Δ|<1`, `B |Δ|<1.5`, else `C` | Go `MantelHaenszel` |
| 11 | Angoff / TCC | `TCC(θ) = Σ w_j P_j(θ)`; cut score at each mastery anchor, anchors sorted | Go `AngoffBoundaries` |
| 12 | Glicko-2 (one match) | `g = 1/√(1+3φ²/π²)`, `E = 1/(1+e^{-g(μ-μ_opp)})`, `φ' = 1/√(1/φ²+1/v)`, `μ' = μ + φ'² g (s - E)` | Go `Glicko2Update` |
| 13 | Burrows' Δ | `Δ = (1/n) Σ |(A_i - μ_i)/σ_i - (B_i - μ_i)/σ_i|`, `σ_i ≤ 0 → 1` | Python `burrows_delta` |
| 14 | Shannon entropy | `H = -Σ p log₂ p` over token frequencies (bits) | Python `shannon_entropy` |
| 15 | Burstiness | `(σ - μ)/(σ + μ)` of sentence lengths, clamped `[-1, 1]` | Python `sentence_length_burstiness` |
| 16 | Mahalanobis | `D_M = √(Δᵀ Σ⁻¹ Δ)` with a precomputed inverse covariance; 2×2 inversion returns `None` when `|det| < 1e-12` | Rust `mahalanobis_distance` |
| 17 | Merkle revision chain | leaves `SHA256("leaf:" + value)`, pairs `SHA256("node:" + L + ":" + R)`, odd node pairs with itself, empty tree `SHA256("")` | Rust `merkle_root` |
| 18 | Bayesian Knowledge Tracing | `P(correct) = L(1-s) + (1-L)g`; posterior then `L' = L* + (1-L*)t`; `needsPractice = L' < 0.85` | Python `bkt_update` |
| 19 | TF-IDF concept coverage | `idf = ln(N/df)`, `w = (1 + ln tf)·idf`, cosine similarity; concept covered when any term is a case-insensitive substring | Python `build_tfidf`, `concept_coverage` |
| 20 | Ebbinghaus + review | `R = e^(-Δt/S)`; `S' = S(1 + α·grade·e^(-βR))`; next review `now - S·ln(threshold)·86 400 000 ms` | Python `ebbinghaus_retention`, `schedule_next_review` |
| + | Distractor efficiency | normalized `H` of wrong-choice counts over `ln(K-1)`; flags `< 5%` share and a distractor `> 1.5×` the key | Python `distractor_efficiency` |
| + | Knapsack optimizer | greedy by `information / max(1, minutes)` under time and per-topic caps; reports every unmet target | Python `optimize_paper_balance` |

## API schemas

### `GET /api/go/psychometrics`

```json
{ "engine": "go", "ok": true, "module": "psychometrics",
  "models": ["irt_1pl", "irt_2pl", "irt_3pl", "graded_response", "grm_expected",
             "item_information", "mfi_select", "eap_ability", "cronbach_alpha",
             "mcdonald_omega", "point_biserial", "mantel_haenszel", "tcc_expected",
             "angoff_boundaries", "glicko2"] }
```

### `POST /api/go/psychometrics`

```json
{ "model": "cronbach_alpha",
  "input": { "matrix": [[1, 1, 1], [2, 2, 2], [3, 3, 3], [4, 4, 4]] } }
```

Shared `input` fields: `theta`, `a`, `b`, `c`, `thresholds[]`, `items[]`
(`{id, a, b, c?}`), `administered[]`, `responses[]` (`{correct, a?, b, c?}`),
`options` (`{points?, minTheta?, maxTheta?}`), `matrix[][]`, `loadings[]`,
`residualVariances[]`, `itemScores[]`, `totalScores[]`, `strata[]`
(`{a, b, c, d}`), `weights[]`, `anchors[]`, `player` / `opponent`
(`{mu, phi}`), `score`.

Response: `{ "model": "...", "engine": "go", "result": ... }`; unknown model →
HTTP 400 `{ "error": "Unknown model: ..." }`.

### `GET /api/py/assessment_models`

```json
{ "engine": "python", "ok": true, "module": "assessment-models",
  "models": ["bkt_update", "burrows_delta", "concept_coverage",
             "distractor_efficiency", "ebbinghaus_retention",
             "optimize_paper_balance", "schedule_next_review",
             "sentence_burstiness", "shannon_entropy", "update_memory_stability"] }
```

### `POST /api/py/assessment_models`

```json
{ "model": "shannon_entropy", "input": { "tokens": ["a", "a", "b", "b"] } }
```

Input keys per model: `profileA`/`profileB`/`means`/`sds` (Burrows' Δ),
`tokens` (entropy), `sentenceLengths` (burstiness), `pKnown`/`pSlip`/`pGuess`/
`pLearn`/`correct` (BKT), `studentText`/`requiredConcepts` (coverage),
`elapsedDays`/`stabilityDays` (Ebbinghaus), `gradeRatio`/`retention`
(stability update), `nowMs` (review schedule), `keyCount`/`distractorCounts`
(distractors), `items[]`/`maxMinutes`/`totalMarks`/`topicBounds` (optimizer).

Response: `{ "model": "...", "engine": "python", "result": ... }`.

## Stability & convergence guards

- EAP: grid capped at `[11, ∞)` points; zero likelihood returns `θ = 0`.
- Newton-style iterative models must cap iterations and reject non-finite steps
  before updating state.
- Mahalanobis: singular covariance returns `None`; distance is floored at 0.
- BKT: every parameter clamped to `[0.0001, 0.9999]` (slip/guess/learn `≤ 0.6`);
  denominators floored at `1e-9`.
- Glicko: expected score guarded away from 0/1 by the logistic form.

## TypeScript fallback policy

The TypeScript engine always ships and always runs locally. The Go, Python and
Rust implementations are accelerators/hosted parity ports reached through their
API routes; when a native endpoint is unavailable the UI reports **Local mode**
and uses TypeScript. Any divergence between implementations is a bug: add the
fixture to every language's test suite.
