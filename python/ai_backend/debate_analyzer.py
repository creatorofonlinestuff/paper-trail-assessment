"""Structured debate analysis: fallacy detection, clash extraction, argument-graph scoring.

Pure and dependency-free so it runs identically in a Vercel Python function, a
local process, or the unittest/pytest suite.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Any

MAX_TEXT = 8000
MAX_ARGUMENTS = 120
ARGUMENT_KINDS = frozenset({"claim", "warrant", "impact", "rebuttal", "weigh", "response"})


@dataclass(frozen=True)
class FallacyHit:
    type: str
    quote: str
    start: int
    end: int
    explanation: str

    def to_dict(self) -> dict[str, Any]:
        return {
            "type": self.type,
            "quote": self.quote,
            "start": self.start,
            "end": self.end,
            "explanation": self.explanation,
        }


FALLACY_PATTERNS: list[tuple[str, re.Pattern[str], str]] = [
    ("false_dichotomy", re.compile(r"\b(either|only two (options|choices)|there are only)\b", re.I), "Presents two options as if they were the only ones."),
    ("straw_man", re.compile(r"\b(so you('| a)re saying|they basically want|what they really mean)\b", re.I), "Restates the opponent's position in a weaker form."),
    ("ad_hominem", re.compile(r"\b(you('| a)re (wrong|biased|too young)|your team|unqualified|obviously biased)\b", re.I), "Attacks the person rather than the argument."),
    ("slippery_slope", re.compile(r"\b(will inevitably|next thing|before we know it|leads to total)\b", re.I), "Assumes an extreme chain of events without support."),
    ("appeal_to_authority", re.compile(r"\b(experts say|everyone knows|scientists agree)\b", re.I), "Cites authority without evidence."),
    ("hasty_generalization", re.compile(r"\b(always|never|everyone|no one)\b", re.I), "Generalizes from limited evidence."),
    ("circular_reasoning", re.compile(r"\b(because it is|since it's) (obviously |clearly )?(true|right|good)\b", re.I), "Uses the conclusion as its own premise."),
    ("appeal_to_emotion", re.compile(r"\b(think of the children|how would you feel|disgusting|terrible people)\b", re.I), "Uses emotion in place of a reason."),
]


def detect_fallacies(text: str) -> list[FallacyHit]:
    cleaned = str(text or "")[:MAX_TEXT]
    hits: list[FallacyHit] = []
    for name, pattern, explanation in FALLACY_PATTERNS:
        for match in pattern.finditer(cleaned):
            hits.append(FallacyHit(name, match.group(0)[:120], match.start(), match.end(), explanation))
    return sorted(hits, key=lambda hit: (hit.start, hit.type))


def normalize_arguments(raw: Any) -> list[dict[str, Any]]:
    arguments: list[dict[str, Any]] = []
    for index, item in enumerate(raw or [] if isinstance(raw, list) else []):
        if not isinstance(item, dict):
            continue
        text = str(item.get("text") or "").strip()[:MAX_TEXT]
        if not text:
            continue
        side = "opposition" if str(item.get("side")) == "opposition" else "proposition"
        kind = str(item.get("kind") or "claim")
        if kind not in ARGUMENT_KINDS:
            kind = "claim"
        targets = [str(target)[:80] for target in (item.get("targets") or []) if str(target).strip()][:20]
        arguments.append(
            {
                "id": str(item.get("id") or f"arg_{index + 1}")[:80],
                "side": side,
                "kind": kind,
                "text": text,
                "targets": targets,
            }
        )
        if len(arguments) >= MAX_ARGUMENTS:
            break
    return arguments


def extract_clash_points(arguments: list[dict[str, Any]]) -> list[dict[str, Any]]:
    claims = [argument for argument in arguments if argument["kind"] == "claim"]
    rebuttals = [argument for argument in arguments if argument["kind"] in ("rebuttal", "response")]
    clashes: list[dict[str, Any]] = []
    for claim in claims:
        linked = [
            rebuttal
            for rebuttal in rebuttals
            if claim["id"] in rebuttal["targets"] and rebuttal["side"] != claim["side"]
        ]
        clashes.append(
            {
                "claimId": claim["id"],
                "claimText": claim["text"][:200],
                "claimSide": claim["side"],
                "rebuttalIds": [rebuttal["id"] for rebuttal in linked],
                "status": "answered" if linked else "dropped",
                "rebuttalWeight": sum(len(rebuttal["text"].split()) for rebuttal in linked),
            }
        )
    return clashes


def _score_node(argument: dict[str, Any], edges: list[dict[str, str]]) -> float:
    words = len(argument["text"].split())
    has_warrant = bool(re.search(r"\b(because|since|therefore|which means|as a result)\b", argument["text"], re.I))
    has_impact = bool(re.search(r"\b(impact|leads to|results in|harm|benefit|outweigh|consequence)\b", argument["text"], re.I))
    cwi = (1.0 if words >= 15 else 0.4) + (0.5 if has_warrant else 0) + (0.5 if has_impact else 0)
    inbound = sum(1 for edge in edges if edge["to"] == argument["id"])
    outbound = sum(1 for edge in edges if edge["from"] == argument["id"])
    fallacies = len(detect_fallacies(argument["text"]))
    raw = (cwi / 2.0) * 70 + min(15, outbound * 5) + min(10, inbound * 3) - fallacies * 8
    if argument["kind"] == "impact":
        raw += 5
    return round(max(0.0, min(100.0, raw)), 1)


def score_argument_graph(arguments: list[dict[str, Any]]) -> dict[str, Any]:
    ids = {argument["id"] for argument in arguments}
    edges = [
        {"from": argument["id"], "to": target}
        for argument in arguments
        for target in argument["targets"]
        if target in ids
    ]
    node_scores = {argument["id"]: _score_node(argument, edges) for argument in arguments}
    clashes = extract_clash_points(arguments)
    dropped = [clash for clash in clashes if clash["status"] == "dropped"]
    average = round(sum(node_scores.values()) / max(1, len(node_scores)), 1)
    fallacies = [
        {**hit.to_dict(), "argumentId": argument["id"]}
        for argument in arguments
        for hit in detect_fallacies(argument["text"])
    ][:50]
    return {
        "nodes": len(arguments),
        "edges": len(edges),
        "claims": len([argument for argument in arguments if argument["kind"] == "claim"]),
        "rebuttals": len([argument for argument in arguments if argument["kind"] in ("rebuttal", "response")]),
        "droppedClaims": len(dropped),
        "averageNodeScore": average,
        "weightedScore": round(average * 0.8 + (100 - min(100, len(dropped) * 20)) * 0.2, 1),
        "nodeScores": node_scores,
        "clashes": clashes,
        "fallacies": fallacies,
    }


def analyze_debate_payload(payload: Any) -> dict[str, Any]:
    source = payload if isinstance(payload, dict) else {}
    arguments = normalize_arguments(source.get("arguments"))
    graph = score_argument_graph(arguments)
    return {
        "ok": True,
        "engine": "python",
        "roundId": str(source.get("roundId") or "")[:120],
        "argumentCount": len(arguments),
        **graph,
    }
