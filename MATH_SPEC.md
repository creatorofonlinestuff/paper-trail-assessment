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
             "angoff_boundaries", "glicko2", "mirt_map", "d_optimal",
             "sympson_hetter", "g_dina", "person_fit", "testlet", "kernel_equate"] }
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
  "models": ["assembly_anneal", "bkt_update", "burrows_delta", "concept_coverage",
             "continuous_bkt", "distractor_efficiency", "ebbinghaus_retention",
             "gltr_profile", "mfrm_calibrate", "optimize_paper_balance",
             "schedule_next_review", "sentence_burstiness", "shannon_entropy",
             "stylometric_fingerprint", "update_memory_stability", "zipf_mandelbrot"] }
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

## Advanced models (v2)

Implemented natively in Go (`go/psychometrics/advanced.go`), Python
(`python/ai_backend/assessment_models.py`), Rust
(`rust-integrity/src/advanced.rs`) and TypeScript
(`src/lib/psychometrics/advancedPsychometrics.ts`,
`src/lib/psychometrics/learningScience.ts`, `src/lib/integrity/advancedIntegrity.ts`).
Go, Rust and TypeScript are locked to `1e-9` parity by shared fixtures;
Python and TypeScript are locked to `1e-9` on rounded values. Java
(`java/psychometrics/`) mirrors IRT/MIRT, MFRM and Merkle proofs with JUnit 5.

### Multidimensional IRT (MIRT)

For item `j`, `η_j = a_jᵀ θ - d_j`, `p_j = c_j + (1 - c_j) σ(η_j)`, `σ(x) = 1/(1+e^-x)`.

MAP objective and Newton step:

- `θ̂ = argmax_θ  Σ_j [u_j ln p_j + (1-u_j) ln(1-p_j)] - ½ (θ-μ)ᵀ P (θ-μ)`
- `θ ← θ - H⁻¹ ∇`, where `H = Σ_j h_j a_j a_jᵀ - P`
- `h_j = p_j″(u_j-p_j)/(p_j q_j) - (p_j′)² [p_j q_j + (u_j-p_j)(q_j-p_j)] / (p_j q_j)²`
- Fisher information `I(θ) = Σ_j (p_j′)²/(p_j q_j) · a_j a_jᵀ`
- Standard errors `SE_k = √([(-H)⁻¹]_kk)` after convergence (`max |Δθ| < 1e-9`, ≤ 60 iterations).

### Adaptive testing

- **D-optimal selection:** `j* = argmax_j det(F + I_j)` with `F = I + Σ_{administered} I_j` (N(0, I) prior) and `I_j` the item Fisher matrix.
- **Sympson–Hetter exposure:** administer candidate `k` with probability `P_k = min(1, r_max / r_k)` for observed exposure `r_k` (default `r_max = 0.2`), considering candidates in D-optimal order. The shared 32-bit LCG (`x ← 1664525 x + 1013904223 mod 2³²`) makes draws reproducible.

### G-DINA cognitive diagnosis

- Attribute patterns `α_p ∈ {0,1}^K`, `η_jp = Π_k q_jk α_pk`
- `P(X_ij=1 | α_p) = g_j + (1 - s_j - g_j) η_jp`
- E-step `w_ip ∝ π_p Π_j P(x_ij | α_p)` (log-sum-exp)
- M-step `π_p = mean_i w_ip`, `s_j = 1 - Σ wx / Σ w` over `η=1`, `g_j = Σ wx / Σ w` over `η=0`
- Guards: `s_j, g_j ∈ [1e-4, 1-1e-4]`, `π_p ≥ 1e-12`, normalized; `AIC = -2ℓ + 2k`, `BIC = -2ℓ + k ln N`, `k = 2J + 2^K - 1`.

### Person fit

- `l_z = (ln L - E[ln L]) / √Var[ln L]`, `E[ln L] = Σ [p ln p + q ln q]`, `Var = Σ p q ln(p/q)²`
- `D_KL = Σ_j [u_j ln(u_j/p_j) + (1-u_j) ln((1-u_j)/(1-p_j))]` (terms with `u ∈ {0,1}`)
- Flag when `l_z < -2` (misfit) or `D_KL > 0.5`.

### Testlet response theory

`P(X=1|θ) = ∫ σ(D a (θ - b - γ)) φ(γ; 0, σ²) dγ` integrated with composite Simpson
over `[-5σ, 5σ]` (80 intervals). `σ = 0` reduces exactly to the 2PL.

### Kernel equating

`F_X(t) = Σ_s p_s Φ((t - s)/h_X)` with Silverman bandwidth
`h = 0.9 min(SD, IQR/1.34) n^(-1/5)`; equated score `y(x) = F_Y⁻¹(F_X(x))` by
bisection (`|Δ| < 1e-12`, ≤ 200 steps). `Φ` is the Abramowitz & Stegun 7.1.26
approximation, mirrored exactly in every language.

### Continuous-time BKT

Power-law forgetting `R(t) = (1 + t/τ)^(-d)` integrating the ODE
`dm/dt = -(d/τ) m / (1 + t/τ)`; then the Bayesian BKT update (slip/guess) and
the learning transition. `needsPractice = L′ < 0.6`; outputs rounded to 6 dp.

### MFRM + Sinkhorn–Knopp

`logit P = θ_student - δ_task - φ_rater` fitted by JMLE (25 rounds, step 0.35).
Rater drift from the optimal-transport shift
`Δφ_k = Σ_cd P_cd (d - c)` where `P = diag(u) K diag(v)`,
`K_cd = exp(-(c-d)²/ε)`, `ε = 0.5`, 60 Sinkhorn iterations matching the observed
and expected score histograms. Fit: `outfit = mean z²`, `infit = Σ z² / Σ pq`.

### Stylometrics

- **Zipf–Mandelbrot:** `f(r) = C/(r + q)^s` fitted by least squares over `q ∈ [0, 10]` in `0.01` steps; report `s`, `q`, `C`, `R²`.
- **GLTR:** `bucket(r) = ⌊B ln r / ln R_max⌋`, snapped within `1e-9` of an integer to keep bucket boundaries identical across languages; unseen tokens use `R_max`.

### Exam assembly (MOSA)

Multi-objective energy
`E = w_m ((M - M*)/max(1,M*))² + w_d (D - D*)² + w_t (max(0, T - T_max)/max(1,T_max))² + w_c Σ_s max(0, need_s - count_s)²`,
minimised by Metropolis annealing over item swaps (`T ← T · (T_f/T_0)^(1/N)`,
fixed seed, deterministic LCG).
