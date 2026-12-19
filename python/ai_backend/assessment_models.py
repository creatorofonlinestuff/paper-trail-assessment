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
