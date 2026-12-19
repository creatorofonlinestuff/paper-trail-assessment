"""IB-style best-fit computation, served by the Python backend.

Best fit is a professional, holistic judgement against descriptors - not a
mean. This deterministic approximation:

1. keeps a recent evidence window,
2. maps each point to a rubric band,
3. picks the highest band that a consistency ratio of recent evidence supports,
4. refuses to over-trust thin evidence and says so in the diagnostics.

It is a decision aid; a teacher always makes the final award.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any


@dataclass(frozen=True)
class Band:
    id: str
    label: str
    min_pct: float
    max_pct: float

    def contains(self, pct: float) -> bool:
        return self.min_pct <= pct <= self.max_pct

    def midpoint(self) -> float:
        return (self.min_pct + self.max_pct) / 200.0


@dataclass(frozen=True)
class EvidencePoint:
    node_id: str
    normalized_score: float
    timestamp_ms: int = 0
    weight: float = 1.0


@dataclass
class BestFitResult:
    proficiency: float | None
    band: Band | None
    passed_evidence_sufficiency: bool
    consistency: float
    diagnostics: list[str] = field(default_factory=list)
    node_scores: dict[str, float] = field(default_factory=dict)
    evidence_count: int = 0

    def to_dict(self) -> dict[str, Any]:
        return {
            "proficiency": None if self.proficiency is None else round(self.proficiency, 4),
            "band": None if self.band is None else {
                "id": self.band.id,
                "label": self.band.label,
                "minPct": self.band.min_pct,
                "maxPct": self.band.max_pct,
            },
            "passedEvidenceSufficiency": self.passed_evidence_sufficiency,
            "consistency": round(self.consistency, 3),
            "diagnostics": self.diagnostics,
            "nodeScores": {key: round(value, 4) for key, value in self.node_scores.items()},
            "evidenceCount": self.evidence_count,
        }


def parse_bands(raw: Any) -> list[Band]:
    bands: list[Band] = []
    for index, item in enumerate(raw or []):
        if not isinstance(item, dict):
            continue
        try:
            min_pct = max(0.0, min(100.0, float(item.get("minPct", 0))))
            max_pct = max(0.0, min(100.0, float(item.get("maxPct", 100))))
        except (TypeError, ValueError):
            continue
        if min_pct > max_pct:
            continue
        bands.append(
            Band(
                id=str(item.get("id") or f"band_{index + 1}"),
                label=str(item.get("label") or f"Band {index + 1}"),
                min_pct=min_pct,
                max_pct=max_pct,
            )
        )
    return sorted(bands, key=lambda band: band.min_pct)


def parse_points(raw: Any) -> list[EvidencePoint]:
    points: list[EvidencePoint] = []
    for item in raw or []:
        if not isinstance(item, dict):
            continue
        try:
            score = float(item.get("normalizedScore"))
        except (TypeError, ValueError):
            continue
        if score != score:  # NaN
            continue
        points.append(
            EvidencePoint(
                node_id=str(item.get("nodeId") or "unmapped"),
                normalized_score=max(0.0, min(1.0, score)),
                timestamp_ms=int(item.get("timestampMs") or 0),
                weight=max(0.0001, float(item.get("weight") or 1)),
            )
        )
    return sorted(points, key=lambda point: point.timestamp_ms)


def map_score_to_band(score: float, bands: list[Band]) -> Band | None:
    if not bands:
        return None
    pct = max(0.0, min(100.0, score * 100))
    for band in bands:
        if band.contains(pct):
            return band
    return bands[-1] if pct >= bands[-1].max_pct else bands[0]


def _weighted_mean(values: list[tuple[float, float]]) -> float:
    total = sum(weight for _, weight in values)
    if total <= 0:
        return 0.0
    return sum(score * weight for score, weight in values) / total


def best_fit(
    points: list[EvidencePoint],
    bands: list[Band] | None = None,
    *,
    window: int = 3,
    min_evidence: int = 2,
    consistency_ratio: float = 0.6,
    expected_nodes: int | None = None,
) -> BestFitResult:
    bands = bands or []
    if not points:
        return BestFitResult(None, None, False, 0.0, ["No telemetry recorded"])

    recent = points[-max(1, window):]
    scores = [point.normalized_score for point in recent]

    node_groups: dict[str, list[tuple[float, float]]] = {}
    for point in points:
        node_groups.setdefault(point.node_id, []).append((point.normalized_score, point.weight))
    node_scores = {node: _weighted_mean(values) for node, values in node_groups.items()}

    diagnostics: list[str] = []
    sufficient = len(recent) >= max(1, min_evidence)
    if expected_nodes:
        missing = max(0, expected_nodes - len(node_scores))
        if missing:
            sufficient = False
            diagnostics.append(f"Waiting on evidence for {missing} competency node(s).")
    if not sufficient and not diagnostics:
        diagnostics.append("Insufficient evidence for a stable best fit.")

    mapped = [(map_score_to_band(score, bands), score) for score in scores]
    if bands:
        counts: dict[str, int] = {}
        band_by_id: dict[str, Band] = {}
        for band, _ in mapped:
            if band is None:
                continue
            counts[band.id] = counts.get(band.id, 0) + 1
            band_by_id[band.id] = band
        supported = sorted(
            ((band_by_id[band_id], count) for band_id, count in counts.items()),
            key=lambda pair: pair[0].min_pct,
            reverse=True,
        )
        needed = max(1, int(len(recent) * max(0.01, min(1.0, consistency_ratio)) + 0.999))
        chosen = next((pair for pair in supported if pair[1] >= needed), supported[0] if supported else None)
        if chosen:
            band, count = chosen
            consistency = count / len(recent)
            diagnostics.append(
                f'Best-fit band "{band.label}" supported by {count}/{len(recent)} recent evidence points.'
            )
            return BestFitResult(
                proficiency=band.midpoint(),
                band=band,
                passed_evidence_sufficiency=sufficient,
                consistency=consistency,
                diagnostics=diagnostics,
                node_scores=node_scores,
                evidence_count=len(points),
            )

    ordered = sorted(scores)
    middle = len(ordered) // 2
    median = ordered[middle] if len(ordered) % 2 else (ordered[middle - 1] + ordered[middle]) / 2
    diagnostics.append(f"No rubric bands supplied; using the median of {len(recent)} recent points.")
    return BestFitResult(
        proficiency=median,
        band=map_score_to_band(median, bands),
        passed_evidence_sufficiency=sufficient,
        consistency=0.0,
        diagnostics=diagnostics,
        node_scores=node_scores,
        evidence_count=len(points),
    )
