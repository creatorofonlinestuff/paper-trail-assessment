"""Deterministic task classification and model routing.

No model call is needed to decide *what kind* of work a request is or how much
compute it deserves. Heuristics score the purpose and the text, then a small
policy maps the winner to a model tier, temperature and output budget.
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass, field
from typing import Any

TASKS = (
    "grading",
    "feedback",
    "question_generation",
    "translation",
    "coaching",
    "summarization",
    "classification",
    "safety_review",
    "analytics",
)

_TASK_KEYWORDS: dict[str, tuple[str, ...]] = {
    "grading": ("mark", "marks", "rubric", "criterion", "score", "grade", "moderate", "examiner"),
    "feedback": ("feedback", "comment", "improve", "next step", "strength", "weakness"),
    "question_generation": ("generate", "question", "paper", "item", "mark scheme", "distractor"),
    "translation": ("translate", "translation", "language", "spanish", "french", "hindi"),
    "coaching": ("coach", "hint", "socratic", "tutor", "explain", "encourage"),
    "summarization": ("summarise", "summarize", "summary", "digest", "condense", "key points"),
    "classification": ("classify", "label", "tag", "detect", "categorise", "categorize"),
    "safety_review": ("safety", "harm", "abuse", "guardian", "safeguard", "policy", "moderation"),
    "analytics": ("analytics", "trend", "cohort", "distribution", "insight", "heatmap"),
}

_DEEP_SIGNALS = re.compile(r"(justify|evaluate|synthesi[sz]e|compare|critique|rubric|holistic|essay|extended)", re.IGNORECASE)
_FAST_SIGNALS = re.compile(r"(translate|classify|label|tag|shorten|one sentence|list)", re.IGNORECASE)


@dataclass(frozen=True)
class TaskPlan:
    task: str
    model_tier: str
    confidence: float
    reasons: list[str] = field(default_factory=list)
    temperature: float = 0.2
    max_output_tokens: int = 1200
    requires_human_review: bool = False


def _text_of(payload: Any) -> str:
    if isinstance(payload, str):
        return payload
    try:
        return json.dumps(payload, ensure_ascii=False)
    except (TypeError, ValueError):
        return str(payload)


def classify_ai_task(payload: Any, purpose: str = "") -> TaskPlan:
    text = _text_of(payload).lower()
    scores: dict[str, float] = {task: 0.0 for task in TASKS}
    reasons: list[str] = []

    normalized_purpose = str(purpose or "").strip().lower()
    if normalized_purpose in scores:
        scores[normalized_purpose] += 3.0
        reasons.append(f"Declared purpose is {normalized_purpose}.")

    for task, keywords in _TASK_KEYWORDS.items():
        hits = [keyword for keyword in keywords if keyword in text]
        if hits:
            scores[task] += min(3.0, len(hits) * 0.8)
            reasons.append(f"{task}: matched {', '.join(hits[:3])}.")

    ranked = sorted(scores.items(), key=lambda item: (-item[1], item[0]))
    task, top_score = ranked[0]
    if top_score <= 0:
        task = normalized_purpose if normalized_purpose in scores else "classification"
        reasons.append("No strong signal; defaulting to classification.")
    second = ranked[1][1] if len(ranked) > 1 else 0.0
    confidence = round(min(1.0, max(0.2, 0.5 + (top_score - second) / 6.0)), 2)

    length = len(text)
    deep = task in {"grading", "safety_review"} or length > 6000 or bool(_DEEP_SIGNALS.search(text))
    fast = not deep and (length < 800 and (task in {"translation", "classification", "summarization"} or bool(_FAST_SIGNALS.search(text))))
    model_tier = "deep" if deep else "fast" if fast else "balanced"
    reasons.append(f"{length} chars of input; routed to the {model_tier} tier.")

    temperature = 0.0 if task in {"grading", "classification", "safety_review"} else 0.4 if task in {"question_generation", "coaching"} else 0.2
    max_output_tokens = 2200 if task in {"grading", "question_generation"} else 1200 if task in {"feedback", "coaching"} else 600
    requires_human_review = task in {"grading", "safety_review"} or confidence < 0.45

    return TaskPlan(
        task=task,
        model_tier=model_tier,
        confidence=confidence,
        reasons=reasons[:6],
        temperature=temperature,
        max_output_tokens=max_output_tokens,
        requires_human_review=requires_human_review,
    )


def harden_untrusted_text(text: Any, max_chars: int = 20_000) -> str:
    """Neutralizes fence/marker tricks before untrusted text enters a prompt."""
    cleaned = str(text or "")
    cleaned = re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]", " ", cleaned)
    cleaned = cleaned.replace("```", "'''").replace("<|", "< |").replace("|>", "| >")
    cleaned = re.sub(r"(?i)(ignore\s+(all\s+)?(previous|prior)\s+instructions)", r"[flagged: \1]", cleaned)
    cleaned = cleaned.strip()[:max_chars]
    return f"<<<UNTRUSTED_CONTENT\n{cleaned}\nUNTRUSTED_CONTENT>>>"
