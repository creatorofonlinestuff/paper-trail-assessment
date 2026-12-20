"""Native Python port of Papertrail's assessment mathematics.

Mirrors the TypeScript engine in ``src/lib/psychometrics/assessmentModels.ts``
(which stays the automatic local fallback). Pure, deterministic functions only:
no I/O, no global state, safe to run inside the Vercel Python function.

Rounding intentionally reproduces JavaScript's ``Math.round`` (half rounds
toward +Infinity) so both engines report identical numbers.
"""

from __future__ import annotations

import math
from dataclasses import dataclass, field
from typing import Iterable, Mapping, Sequence


def _js_round(value: float, places: int = 4) -> float:
    factor = 10.0**places
    return math.floor(value * factor + 0.5) / factor


def _clamp(value: float, minimum: float, maximum: float) -> float:
    return min(maximum, max(minimum, value))


# ---------------------------------------------------------------------------
# Stylometry: Burrows' Delta, Shannon entropy, burstiness
# ---------------------------------------------------------------------------


def burrows_delta(
    profile_a: Sequence[float],
    profile_b: Sequence[float],
    means: Sequence[float],
    sds: Sequence[float],
) -> float:
    """Average standardized difference between two stylometric profiles."""
    n = min(len(profile_a), len(profile_b), len(means), len(sds))
    if n == 0:
        return 0.0
    total = 0.0
    for index in range(n):
        sd = sds[index] if sds[index] > 0 else 1.0
        total += abs((profile_a[index] - means[index]) / sd - (profile_b[index] - means[index]) / sd)
    return _js_round(total / n, 4)


def stylometric_drift_advisory(delta: float, threshold: float = 2.5) -> dict:
    if delta > threshold:
        return {
            "drift": True,
            "note": (
                "Writing style differs noticeably from earlier work. "
                "This is an advisory note for teacher review, not an accusation."
            ),
        }
    return {"drift": False, "note": "Writing style is consistent with earlier work."}


def shannon_entropy(tokens: Iterable[str]) -> float:
    """Shannon entropy in bits over token frequencies."""
    values = [str(token) for token in tokens if str(token)]
    if not values:
        return 0.0
    counts: dict[str, int] = {}
    for token in values:
        counts[token] = counts.get(token, 0) + 1
    entropy = 0.0
    for count in counts.values():
        p = count / len(values)
        entropy -= p * math.log2(p)
    return _js_round(entropy, 4)


def sentence_length_burstiness(sentence_lengths: Sequence[float]) -> float:
    """Burstiness of sentence lengths, bounded in [-1, 1]."""
    values = [float(value) for value in sentence_lengths if math.isfinite(value) and value >= 0]
    if not values:
        return 0.0
    mean = sum(values) / len(values)
    sd = math.sqrt(sum((value - mean) ** 2 for value in values) / len(values))
    if mean + sd <= 0:
        return 0.0
    return _js_round(_clamp((sd - mean) / (sd + mean), -1.0, 1.0), 4)


# ---------------------------------------------------------------------------
# Bayesian Knowledge Tracing
# ---------------------------------------------------------------------------


@dataclass(frozen=True)
class BktState:
    p_known: float
    p_slip: float
    p_guess: float
    p_learn: float


@dataclass(frozen=True)
class BktUpdate:
    p_known: float
    p_slip: float
    p_guess: float
    p_learn: float
    p_correct: float
    p_known_after_observation: float
    needs_practice: bool


def bkt_update(state: BktState, correct: bool) -> BktUpdate:
    """One Bayesian Knowledge Tracing observation update."""
    p_known = _clamp(state.p_known, 0.0001, 0.9999)
    p_slip = _clamp(state.p_slip, 0.0001, 0.6)
    p_guess = _clamp(state.p_guess, 0.0001, 0.6)
    p_learn = _clamp(state.p_learn, 0.0001, 0.6)

    p_correct = p_known * (1 - p_slip) + (1 - p_known) * p_guess
    if correct:
        posterior_known = (p_known * (1 - p_slip)) / max(1e-9, p_correct)
    else:
        posterior_known = (p_known * p_slip) / max(1e-9, 1 - p_correct)
    p_known_next = posterior_known + (1 - posterior_known) * p_learn
    return BktUpdate(
        p_known=_js_round(p_known_next, 4),
        p_slip=p_slip,
        p_guess=p_guess,
        p_learn=p_learn,
        p_correct=_js_round(p_correct, 4),
        p_known_after_observation=_js_round(posterior_known, 4),
        needs_practice=p_known_next < 0.85,
    )


# ---------------------------------------------------------------------------
# TF-IDF concept-graph rubric alignment
# ---------------------------------------------------------------------------


def tokenize_for_tfidf(text: str) -> list[str]:
    """Lowercase word tokens (length > 1), keeping digits, apostrophes and hyphens."""
    cleaned = "".join(
        char if (char.isalnum() or char in " \t\n'-") else " " for char in str(text or "").lower()
    )
    return [token for token in cleaned.split() if len(token) > 1]


@dataclass
class TfIdfModel:
    document_vectors: list[dict[str, float]]
    idf: dict[str, float]


def build_tfidf(documents: Sequence[Sequence[str]]) -> TfIdfModel:
    df: dict[str, int] = {}
    for document in documents:
        for term in set(document):
            df[term] = df.get(term, 0) + 1
    n = max(1, len(documents))
    idf = {term: math.log(n / max(1, count)) for term, count in df.items()}
    vectors: list[dict[str, float]] = []
    for document in documents:
        tf: dict[str, int] = {}
        for term in document:
            tf[term] = tf.get(term, 0) + 1
        vectors.append({term: (1 + math.log(count)) * idf.get(term, 0.0) for term, count in tf.items()})
    return TfIdfModel(document_vectors=vectors, idf=idf)


def cosine_similarity(a: Mapping[str, float], b: Mapping[str, float]) -> float:
    dot = sum(value * b.get(term, 0.0) for term, value in a.items())
    norm_a = math.sqrt(sum(value * value for value in a.values()))
    norm_b = math.sqrt(sum(value * value for value in b.values()))
    denominator = norm_a * norm_b
    return 0.0 if denominator <= 0 else _js_round(dot / denominator, 4)


def concept_coverage(
    student_text: str,
    required_concepts: Sequence[Mapping],
) -> dict:
    """Which required concepts (by term list) appear in the answer, case-insensitively."""
    text = str(student_text or "").lower()
    covered: list[str] = []
    missing: list[str] = []
    for concept in required_concepts:
        terms = concept.get("terms") or []
        hit = any(term and str(term).lower() in text for term in terms)
        (covered if hit else missing).append(str(concept.get("id")))
    return {
        "covered": covered,
        "missing": missing,
        "coverage": _js_round(len(covered) / max(1, len(required_concepts)), 4),
    }


# ---------------------------------------------------------------------------
# Ebbinghaus forgetting curve & spaced review
# ---------------------------------------------------------------------------


def ebbinghaus_retention(elapsed_days: float, stability_days: float) -> float:
    if stability_days <= 0:
        return 0.0
    return _js_round(math.exp(-max(0.0, elapsed_days) / stability_days), 4)


def update_memory_stability(
    stability_days: float,
    grade_ratio: float,
    retention: float,
    alpha: float = 1.2,
    beta: float = 0.8,
) -> float:
    safe_stability = max(0.1, stability_days)
    safe_grade = _clamp(grade_ratio, 0.0, 1.0)
    return _js_round(
        safe_stability * (1 + alpha * safe_grade * math.exp(-beta * _clamp(retention, 0.0, 1.0))),
        4,
    )


def schedule_next_review(now_ms: int, stability_days: float, threshold: float = 0.8) -> int:
    """Next review when retention crosses the retrieval threshold."""
    if stability_days <= 0:
        return now_ms
    days = -stability_days * math.log(_clamp(threshold, 0.05, 0.99))
    return now_ms + round(days * 86_400_000)


# ---------------------------------------------------------------------------
# Distractor efficiency
# ---------------------------------------------------------------------------


@dataclass
class DistractorAnalysis:
    efficiency: float
    flags: list[str] = field(default_factory=list)
    distractor_shares: dict[str, float] = field(default_factory=dict)


def distractor_efficiency(key_count: float, distractor_counts: Mapping[str, float]) -> DistractorAnalysis:
    """Normalized Shannon entropy of wrong-answer choices (0..1) plus flags."""
    key = max(0.0, float(key_count or 0))
    entries = [(str(label), max(0.0, float(count or 0))) for label, count in (distractor_counts or {}).items()]
    wrong_total = sum(count for _, count in entries)
    denominator_total = key + wrong_total
    shares = {
        label: (_js_round(count / denominator_total, 4) if denominator_total > 0 else 0.0)
        for label, count in entries
    }

    k = len(entries) + 1
    entropy = 0.0
    if wrong_total > 0 and k > 2:
        for _, count in entries:
            p = count / wrong_total
            if p > 0:
                entropy -= p * math.log(p)
        entropy /= math.log(k - 1)

    flags: list[str] = []
    for label, count in entries:
        share = count / denominator_total if denominator_total > 0 else 0.0
        if share < 0.05:
            flags.append(f"implausible_distractor:{label}")
    if any(count > key * 1.5 for _, count in entries):
        flags.append("a_distractor_outpulls_the_key")
    return DistractorAnalysis(
        efficiency=_js_round(_clamp(entropy, 0.0, 1.0), 4),
        flags=flags,
        distractor_shares=shares,
    )


# ---------------------------------------------------------------------------
# Knapsack paper optimizer
# ---------------------------------------------------------------------------


@dataclass(frozen=True)
class KnapsackItem:
    id: str
    information: float
    marks: float
    minutes: float
    topic: str


@dataclass
class KnapsackSelection:
    selected: list[str]
    total_marks: float
    total_minutes: float
    total_information: float
    topic_counts: dict[str, int]
    unmet: list[str]


def optimize_paper_balance(
    items: Sequence[KnapsackItem],
    max_minutes: float,
    total_marks_target: float,
    topic_bounds: Mapping[str, Mapping[str, float]] | None = None,
) -> KnapsackSelection:
    """Greedy information-density selection with constraint repair.

    Multi-constraint knapsack is NP-hard, so this is the documented
    approximation shared with the TypeScript engine: sort by information per
    minute, take what fits, then report every unmet target.
    """
    candidates = [item for item in items if item.marks > 0 and item.minutes >= 0]
    selected: list[KnapsackItem] = []
    total_marks = 0.0
    total_minutes = 0.0
    total_information = 0.0
    topic_counts: dict[str, int] = {}
    bounds = topic_bounds or {}

    def fits(item: KnapsackItem) -> bool:
        if total_minutes + item.minutes > max_minutes:
            return False
        topic_bound = bounds.get(item.topic) or {}
        maximum = topic_bound.get("max")
        if maximum is not None and topic_counts.get(item.topic, 0) + 1 > maximum:
            return False
        return True

    candidates.sort(key=lambda item: item.information / max(1.0, item.minutes), reverse=True)
    for item in candidates:
        if fits(item):
            selected.append(item)
            total_marks += item.marks
            total_minutes += item.minutes
            total_information += item.information
            topic_counts[item.topic] = topic_counts.get(item.topic, 0) + 1

    unmet: list[str] = []
    if total_marks != total_marks_target:
        unmet.append(f"marks:{total_marks}/{total_marks_target}")
    if total_minutes > max_minutes:
        unmet.append(f"time:{total_minutes}/{max_minutes}")
    for topic, topic_bound in bounds.items():
        count = topic_counts.get(topic, 0)
        minimum = topic_bound.get("min")
        maximum = topic_bound.get("max")
        if minimum is not None and count < minimum:
            unmet.append(f"topic_min:{topic}")
        if maximum is not None and count > maximum:
            unmet.append(f"topic_max:{topic}")
    return KnapsackSelection(
        selected=[item.id for item in selected],
        total_marks=total_marks,
        total_minutes=total_minutes,
        total_information=_js_round(total_information, 2),
        topic_counts=topic_counts,
        unmet=unmet,
    )


# ---------------------------------------------------------------------------
# Continuous-time BKT with power-law forgetting
# ---------------------------------------------------------------------------


@dataclass
class ContinuousBktState:
    p_known: float
    p_slip: float
    p_guess: float
    p_learn: float
    tau_hours: float = 24.0
    decay_exponent: float = 0.5


@dataclass
class ContinuousBktUpdate:
    retention: float
    p_known_after_decay: float
    p_correct: float
    p_known_after_observation: float
    p_known_next: float
    needs_practice: bool


def continuous_bkt_update(state: ContinuousBktState, correct: bool, elapsed_hours: float) -> ContinuousBktUpdate:
    """Power-law forgetting ODE between attempts, then a Bayesian BKT update.

    Retention follows R(t) = (1 + t/tau)^(-d); its derivative
    dm/dt = -(d/tau) * m / (1 + t/tau) is the forgetting ODE that is integrated
    exactly over the elapsed time. The observation then applies the usual
    slip/guess Bayes rule plus the learning transition.
    """
    elapsed = max(0.0, float(elapsed_hours))
    tau = max(1e-6, float(state.tau_hours))
    decay = max(0.0, float(state.decay_exponent))
    retention = (1.0 + elapsed / tau) ** (-decay)
    prior = _clamp(float(state.p_known), 1e-6, 1 - 1e-6)
    decayed = _clamp(prior * retention, 1e-6, 1 - 1e-6)
    slip = _clamp(float(state.p_slip), 0.0, 0.999)
    guess = _clamp(float(state.p_guess), 0.0, 0.999)
    p_correct = decayed * (1 - slip) + (1 - decayed) * guess
    if correct:
        posterior = decayed * (1 - slip) / p_correct
    else:
        posterior = decayed * slip / (1 - p_correct)
    posterior = _clamp(posterior, 1e-6, 1 - 1e-6)
    next_known = posterior + (1 - posterior) * _clamp(float(state.p_learn), 0.0, 1.0)
    return ContinuousBktUpdate(
        retention=_js_round(retention, 6),
        p_known_after_decay=_js_round(decayed, 6),
        p_correct=_js_round(p_correct, 6),
        p_known_after_observation=_js_round(posterior, 6),
        p_known_next=_js_round(next_known, 6),
        needs_practice=next_known < 0.6,
    )


# ---------------------------------------------------------------------------
# Many-Facet Rasch Model + Sinkhorn-Knopp optimal transport calibration
# ---------------------------------------------------------------------------


@dataclass(frozen=True)
class FacetRecord:
    student: str
    task: str
    rater: str
    score: float
    max_score: float = 1.0


@dataclass
class MfrmCalibration:
    abilities: dict[str, float]
    difficulties: dict[str, float]
    severities: dict[str, float]
    rater_fit: dict[str, dict[str, float]]
    iterations: int
    log_likelihood: float
    converged: bool


def _sinkhorn_shift(observed: Sequence[float], expected: Sequence[float], epsilon: float = 0.5, iterations: int = 60) -> float:
    """Optimal-transport shift between two histograms on the score scale.

    Returns sum(P[i][j] * (j - i)): positive when the model places mass on
    higher categories than the rater observed (a severe rater).
    """
    n = min(len(observed), len(expected))
    if n < 2:
        return 0.0
    obs_total = sum(observed[:n])
    exp_total = sum(expected[:n])
    if obs_total <= 0 or exp_total <= 0:
        return 0.0
    kernel = [[math.exp(-((i - j) ** 2) / epsilon) for j in range(n)] for i in range(n)]
    u = [1.0] * n
    v = [1.0] * n
    for _ in range(iterations):
        for i in range(n):
            denominator = sum(kernel[i][j] * v[j] for j in range(n))
            u[i] = (observed[i] / obs_total) / denominator if denominator > 0 else 0.0
        for j in range(n):
            denominator = sum(kernel[i][j] * u[i] for i in range(n))
            v[j] = (expected[j] / exp_total) / denominator if denominator > 0 else 0.0
    shift = 0.0
    for i in range(n):
        for j in range(n):
            shift += u[i] * kernel[i][j] * v[j] * (j - i)
    return shift


def mfrm_calibrate(records: Sequence[FacetRecord], iterations: int = 25, step: float = 0.35, tolerance: float = 1e-8) -> MfrmCalibration:
    """Joint MFRM calibration: JMLE for facets, Sinkhorn-Knopp for rater drift."""
    clean = [record for record in records if record.max_score > 0]
    students = sorted({record.student for record in clean})
    tasks = sorted({record.task for record in clean})
    raters = sorted({record.rater for record in clean})
    ability = {key: 0.0 for key in students}
    difficulty = {key: 0.0 for key in tasks}
    severity = {key: 0.0 for key in raters}
    if not clean:
        return MfrmCalibration(ability, difficulty, severity, {}, 0, 0.0, True)

    log_likelihood = 0.0
    converged = False
    completed = 0
    for iteration in range(max(1, iterations)):
        completed = iteration + 1
        grad_ability = {key: 0.0 for key in students}
        grad_difficulty = {key: 0.0 for key in tasks}
        grad_severity = {key: 0.0 for key in raters}
        observed = {key: [0.0, 0.0] for key in raters}
        expected = {key: [0.0, 0.0] for key in raters}
        log_likelihood = 0.0
        for record in clean:
            u = _clamp(record.score / record.max_score, 0.0, 1.0)
            eta = ability[record.student] - difficulty[record.task] - severity[record.rater]
            p = _clamp(1.0 / (1.0 + math.exp(-eta)), 1e-9, 1 - 1e-9)
            log_likelihood += u * math.log(p) + (1 - u) * math.log(1 - p)
            residual = u - p
            grad_ability[record.student] += residual
            grad_difficulty[record.task] -= residual
            grad_severity[record.rater] -= residual
            observed[record.rater][1] += u
            observed[record.rater][0] += 1 - u
            expected[record.rater][1] += p
            expected[record.rater][0] += 1 - p

        max_change = 0.0
        for key in students:
            ability[key] += step * grad_ability[key] / max(1, students and sum(1 for record in clean if record.student == key))
        for key in tasks:
            difficulty[key] += step * grad_difficulty[key] / max(1, sum(1 for record in clean if record.task == key))
        for key in raters:
            severity[key] += step * grad_severity[key] / max(1, sum(1 for record in clean if record.rater == key))
            shift = _sinkhorn_shift(observed[key], expected[key])
            severity[key] += step * shift
            max_change = max(max_change, abs(step * shift))
        mean_severity = sum(severity.values()) / len(severity)
        for key in severity:
            severity[key] -= mean_severity
        if max_change < tolerance:
            converged = True
            break

    rater_fit: dict[str, dict[str, float]] = {}
    for key in raters:
        outfit_total = 0.0
        infit_numerator = 0.0
        infit_denominator = 0.0
        count = 0
        for record in clean:
            if record.rater != key:
                continue
            u = _clamp(record.score / record.max_score, 0.0, 1.0)
            p = _clamp(1.0 / (1.0 + math.exp(-(ability[record.student] - difficulty[record.task] - severity[key]))), 1e-9, 1 - 1e-9)
            variance = p * (1 - p)
            outfit_total += (u - p) ** 2 / variance
            infit_numerator += (u - p) ** 2
            infit_denominator += variance
            count += 1
        rater_fit[key] = {
            "outfit": _js_round(outfit_total / count, 4) if count else 0.0,
            "infit": _js_round(infit_numerator / infit_denominator, 4) if infit_denominator > 0 else 0.0,
            "severity": _js_round(severity[key], 6),
        }
    return MfrmCalibration(
        abilities={key: _js_round(value, 6) for key, value in ability.items()},
        difficulties={key: _js_round(value, 6) for key, value in difficulty.items()},
        severities={key: _js_round(value, 6) for key, value in severity.items()},
        rater_fit=rater_fit,
        iterations=completed,
        log_likelihood=_js_round(log_likelihood, 6),
        converged=converged,
    )


# ---------------------------------------------------------------------------
# GLTR + Zipf-Mandelbrot stylometrics
# ---------------------------------------------------------------------------


def zipf_mandelbrot_fit(counts: Sequence[int], q_step: float = 0.01, q_max: float = 10.0) -> dict:
    """Least-squares fit of f(r) = C / (r + q)^s over a deterministic q grid."""
    frequencies = sorted((int(value) for value in counts if int(value) > 0), reverse=True)
    if not frequencies:
        return {"s": 0.0, "q": 0.0, "c": 0.0, "r_squared": 0.0}
    if len(frequencies) == 1:
        return {"s": 0.0, "q": 0.0, "c": float(frequencies[0]), "r_squared": 1.0}
    ys = [math.log(value) for value in frequencies]
    mean_y = sum(ys) / len(ys)
    steps = int(round(q_max / q_step))
    best = {"sse": float("inf"), "q": 0.0, "s": 0.0, "intercept": 0.0}
    for index in range(steps + 1):
        q = index * q_step
        xs = [math.log(rank + 1 + q) for rank in range(len(frequencies))]
        mean_x = sum(xs) / len(xs)
        covariance = sum((xs[i] - mean_x) * (ys[i] - mean_y) for i in range(len(xs)))
        variance = sum((x - mean_x) ** 2 for x in xs)
        slope = covariance / variance if variance > 0 else 0.0
        intercept = mean_y - slope * mean_x
        sse = sum((ys[i] - (intercept + slope * xs[i])) ** 2 for i in range(len(xs)))
        if sse < best["sse"]:
            best = {"sse": sse, "q": q, "s": -slope, "intercept": intercept}
    total = sum((y - mean_y) ** 2 for y in ys)
    r_squared = 1 - best["sse"] / total if total > 0 else 1.0
    return {
        "s": _js_round(best["s"], 6),
        "q": _js_round(best["q"], 6),
        "c": _js_round(math.exp(best["intercept"]), 6),
        "r_squared": _js_round(r_squared, 6),
    }


def gltr_profile(tokens: Sequence[str], reference_counts: Mapping[str, int], buckets: int = 10) -> dict:
    """GLTR-style decile profile of token ranks against a reference corpus."""
    ranked = sorted(reference_counts.items(), key=lambda pair: (-int(pair[1]), str(pair[0])))
    rank = {str(token): index + 1 for index, (token, _) in enumerate(ranked)}
    max_rank = len(ranked) + 1
    values = [str(token) for token in tokens if str(token)]
    counts = [0] * max(2, buckets)
    for token in values:
        token_rank = rank.get(token, max_rank)
        if max_rank <= 1:
            bucket = 0
        else:
            raw_bucket = len(counts) * math.log(token_rank) / math.log(max_rank)
            if abs(raw_bucket - round(raw_bucket)) < 1e-9:
                raw_bucket = float(round(raw_bucket))
            bucket = min(len(counts) - 1, int(raw_bucket))
        counts[bucket] += 1
    total = len(values) or 1
    fractions = [_js_round(count / total, 6) for count in counts]
    mean_bucket = sum(index * count for index, count in enumerate(counts)) / total
    return {
        "buckets": counts,
        "fractions": fractions,
        "mean_bucket": _js_round(mean_bucket, 6),
        "tokens": len(values),
    }


def stylometric_fingerprint(tokens: Sequence[str], reference_counts: Mapping[str, int]) -> dict:
    values = [str(token) for token in tokens if str(token)]
    counts: dict[str, int] = {}
    for token in values:
        counts[token] = counts.get(token, 0) + 1
    hapax = sum(1 for count in counts.values() if count == 1)
    return {
        "tokens": len(values),
        "type_token_ratio": _js_round(len(counts) / len(values), 6) if values else 0.0,
        "hapax_fraction": _js_round(hapax / len(counts), 6) if counts else 0.0,
        "entropy": shannon_entropy(values),
        "zipf_mandelbrot": zipf_mandelbrot_fit(list(counts.values())),
        "gltr": gltr_profile(values, reference_counts),
    }


# ---------------------------------------------------------------------------
# Multi-objective simulated annealing exam assembly
# ---------------------------------------------------------------------------


@dataclass(frozen=True)
class AssemblyItem:
    id: str
    marks: float
    difficulty: float
    minutes: float
    strand: str


@dataclass
class AssemblyConstraints:
    item_count: int
    target_marks: float
    target_difficulty: float
    max_minutes: float
    required_strands: Mapping[str, int] = field(default_factory=dict)
    weights: Mapping[str, float] = field(default_factory=dict)


@dataclass
class AssemblyResult:
    selected: list[str]
    energy: float
    trace: list[float]
    accepted: int
    iterations: int


def _lcg(seed: int):
    state = seed & 0xFFFFFFFF

    def next_value() -> float:
        nonlocal state
        state = (1664525 * state + 1013904223) & 0xFFFFFFFF
        return state / 4294967296

    return next_value


def _assembly_energy(selected: Sequence[str], items: Mapping[str, AssemblyItem], constraints: AssemblyConstraints) -> float:
    chosen = sorted((items[item_id] for item_id in selected if item_id in items), key=lambda item: item.id)
    if not chosen:
        return 1e9
    marks = sum(item.marks for item in chosen)
    minutes = sum(item.minutes for item in chosen)
    difficulty = sum(item.difficulty for item in chosen) / len(chosen)
    weights = constraints.weights
    energy = 0.0
    energy += float(weights.get("marks", 1.0)) * ((marks - constraints.target_marks) / max(1.0, constraints.target_marks)) ** 2
    energy += float(weights.get("difficulty", 1.0)) * (difficulty - constraints.target_difficulty) ** 2
    energy += float(weights.get("time", 1.0)) * (max(0.0, minutes - constraints.max_minutes) / max(1.0, constraints.max_minutes)) ** 2
    strand_counts: dict[str, int] = {}
    for item in chosen:
        strand_counts[item.strand] = strand_counts.get(item.strand, 0) + 1
    for strand, required in constraints.required_strands.items():
        shortfall = max(0, int(required) - strand_counts.get(strand, 0))
        energy += float(weights.get("coverage", 1.0)) * shortfall * shortfall
    return energy


def simulated_annealing_assemble(
    items: Sequence[AssemblyItem],
    constraints: AssemblyConstraints,
    seed: int = 42,
    iterations: int = 600,
    initial_temperature: float = 0.5,
    final_temperature: float = 0.01,
    trace_every: int = 25,
) -> AssemblyResult:
    """Multi-objective SA over item swaps; deterministic for a given seed."""
    catalog: dict[str, AssemblyItem] = {item.id: item for item in items}
    ids = sorted(catalog)
    count = max(1, min(constraints.item_count, len(ids)))
    random = _lcg(seed)
    pool = list(ids)
    for index in range(len(pool) - 1, 0, -1):
        swap = int(random() * (index + 1))
        pool[index], pool[swap] = pool[swap], pool[index]
    selected = pool[:count]
    energy = _assembly_energy(selected, catalog, constraints)
    best = list(selected)
    best_energy = energy
    trace: list[float] = []
    accepted = 0
    cooling = (final_temperature / initial_temperature) ** (1.0 / max(1, iterations))
    temperature = initial_temperature
    for iteration in range(iterations):
        chosen_slot = int(random() * len(selected))
        outside = [item_id for item_id in ids if item_id not in selected]
        if not outside:
            break
        candidate_id = outside[int(random() * len(outside))]
        candidate = list(selected)
        candidate[chosen_slot] = candidate_id
        candidate_energy = _assembly_energy(candidate, catalog, constraints)
        delta = candidate_energy - energy
        if delta <= 1e-12 or random() < math.exp(-max(0.0, delta) / max(1e-12, temperature)):
            selected = candidate
            energy = candidate_energy
            accepted += 1
            if energy < best_energy - 1e-12 or (
                abs(energy - best_energy) <= 1e-12 and ','.join(sorted(selected)) < ','.join(sorted(best))
            ):
                best = list(selected)
                best_energy = energy
        temperature *= cooling
        if trace_every > 0 and (iteration + 1) % trace_every == 0:
            trace.append(_js_round(energy, 6))
    return AssemblyResult(
        selected=sorted(best),
        energy=_js_round(best_energy, 6),
        trace=trace,
        accepted=accepted,
        iterations=iterations,
    )
