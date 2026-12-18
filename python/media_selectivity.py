#!/usr/bin/env python3
"""
Papertrail selective media policy.

Decides which generated questions should actually receive a diagram or a video.
Mock exams are strict: media is only attached when the question genuinely asks
for it. Study guides and practice may get one illustrative item each.

Contract: stdin JSON (MediaSelectivityInput) -> stdout JSON (MediaSelectivityResult).
Standard library only. Any malformed input raises, so the TypeScript caller falls
back to its own pure implementation.
"""

import json
import math
import re
import sys

DIAGRAM_REFERENCE = re.compile(
    r"\b(figure|diagram|graph|chart|image|photograph|map|circuit|table|shown below|as shown|illustrat\w*)\b",
    re.I,
)
VIDEO_REFERENCE = re.compile(
    r"\b(video|clip|watch|film|animation|documentary|listening|audio)\b",
    re.I,
)
NON_GRADABLE = re.compile(r"^(section|heading|content|instructions?|divider|page[-_]?break)$", re.I)
MODES = {"mock_exam", "study_guide", "practice"}


def text(value) -> str:
    return str(value or "").strip()


def number(value, default=0.0) -> float:
    try:
        parsed = float(value)
    except (TypeError, ValueError):
        return default
    return parsed if math.isfinite(parsed) else default


def clamp_cap(value, hard_max: int) -> int:
    return max(0, min(hard_max, int(number(value, 0))))


def round2(value: float) -> float:
    return round(float(value) * 100) / 100


def normalize_question(raw, index: int) -> dict:
    q = raw if isinstance(raw, dict) else {}
    return {
        "index": index,
        "marks": max(0.0, min(100.0, number(q.get("marks"), 0))),
        "questionType": text(q.get("questionType") or q.get("question_type")),
        "prompt": text(q.get("prompt")),
        "source": text(q.get("source")),
        "stimulusText": text(q.get("stimulusText") or q.get("stimulus_text")),
        "diagramTopic": text(q.get("diagramTopic") or q.get("diagram_topic")),
        "needsDiagram": q.get("needsDiagram") is True or q.get("needs_diagram") is True,
        "imagePrompt": text(q.get("imagePrompt") or q.get("image_prompt")),
        "youtubeUrl": text(q.get("youtubeUrl") or q.get("youtube_url")),
        "youtubeQuery": text(q.get("youtubeQuery") or q.get("youtube_search_query")),
    }


def is_gradable(q: dict) -> bool:
    if q["questionType"] and NON_GRADABLE.match(q["questionType"]):
        return False
    return bool(q["prompt"] or q["stimulusText"] or q["diagramTopic"] or q["imagePrompt"] or q["youtubeQuery"])


def all_text(q: dict) -> str:
    return " ".join(part for part in (q["prompt"], q["source"], q["stimulusText"]) if part)


def decide(payload: dict) -> dict:
    if not isinstance(payload, dict):
        raise ValueError("payload must be an object")
    mode = text(payload.get("mode"))
    if mode not in MODES:
        mode = "practice"
    include_diagrams = payload.get("includeDiagrams") is not False
    include_youtube = payload.get("includeYouTube") is not False
    max_diagrams = clamp_cap(payload.get("maxDiagrams"), 12) if include_diagrams else 0
    max_videos = clamp_cap(payload.get("maxVideos"), 8) if include_youtube else 0
    raw_questions = payload.get("questions")
    if not isinstance(raw_questions, list):
        raise ValueError("questions must be a list")
    questions = [normalize_question(raw, i) for i, raw in enumerate(raw_questions)]

    scored = []
    for q in questions:
        joined = all_text(q)
        diagram_explicit = q["needsDiagram"] or bool(q["diagramTopic"]) or bool(q["imagePrompt"])
        video_explicit = bool(q["youtubeUrl"]) or bool(q["youtubeQuery"])
        diagram_score = round2(
            (4 if q["needsDiagram"] else 0)
            + (2.5 if q["diagramTopic"] else 0)
            + (1.5 if q["imagePrompt"] else 0)
            + (3 if DIAGRAM_REFERENCE.search(joined) else 0)
            + (0.5 if q["stimulusText"] else 0)
            + min(q["marks"], 10) / 10
        )
        video_score = round2(
            (4 if q["youtubeUrl"] else 0)
            + (2.5 if q["youtubeQuery"] else 0)
            + (3 if VIDEO_REFERENCE.search(joined) else 0)
            + (0.5 if q["stimulusText"] else 0)
            + min(q["marks"], 10) / 10
        )
        scored.append(
            {
                "q": q,
                "text": joined,
                "diagramExplicit": diagram_explicit,
                "videoExplicit": video_explicit,
                "diagramScore": diagram_score,
                "videoScore": video_score,
            }
        )

    decisions = {}
    for item in scored:
        q = item["q"]
        if not is_gradable(q):
            decisions[q["index"]] = {
                "index": q["index"],
                "attachDiagram": False,
                "attachVideo": False,
                "diagramPriority": 0,
                "videoPriority": 0,
                "reason": "non-gradable row",
            }
            continue

        allow_diagram = False
        allow_video = False
        if mode == "mock_exam":
            allow_diagram = item["diagramExplicit"] and (
                q["needsDiagram"] or bool(DIAGRAM_REFERENCE.search(item["text"])) or q["marks"] >= 6
            )
            allow_video = bool(q["youtubeUrl"]) or (
                item["videoExplicit"] and (bool(VIDEO_REFERENCE.search(item["text"])) or q["marks"] >= 8)
            )
        elif mode == "study_guide":
            allow_diagram = (
                item["diagramExplicit"] or item["diagramScore"] >= 3.5 or bool(DIAGRAM_REFERENCE.search(item["text"]))
            )
            allow_video = (
                item["videoExplicit"] or item["videoScore"] >= 3.5 or bool(VIDEO_REFERENCE.search(item["text"]))
            )
        else:
            allow_diagram = item["diagramExplicit"] or item["diagramScore"] >= 4.5
            allow_video = item["videoExplicit"] or item["videoScore"] >= 4.5

        if allow_diagram and allow_video:
            if item["videoScore"] > item["diagramScore"]:
                allow_diagram = False
            else:
                allow_video = False

        decisions[q["index"]] = {
            "index": q["index"],
            "attachDiagram": bool(allow_diagram and max_diagrams > 0),
            "attachVideo": bool(allow_video and max_videos > 0),
            "diagramPriority": item["diagramScore"],
            "videoPriority": item["videoScore"],
            "reason": "no genuine media need" if not allow_diagram and not allow_video else "question-level media intent",
        }

    def apply_cap(kind: str, cap: int) -> None:
        if cap <= 0:
            return
        key = "attachDiagram" if kind == "diagram" else "attachVideo"
        priority = "diagramPriority" if kind == "diagram" else "videoPriority"
        attached = sorted(
            (d for d in decisions.values() if d[key]),
            key=lambda d: (-d[priority], d["index"]),
        )
        for extra in attached[cap:]:
            extra[key] = False
            extra["reason"] = "over media cap"

    apply_cap("diagram", max_diagrams)
    apply_cap("video", max_videos)

    used = {d["index"] for d in decisions.values() if d["attachDiagram"] or d["attachVideo"]}
    any_diagram = any(d["attachDiagram"] for d in decisions.values())
    any_video = any(d["attachVideo"] for d in decisions.values())
    force_diagram = None
    force_video = None
    if mode != "mock_exam":
        by_marks = sorted(
            (item for item in scored if is_gradable(item["q"])),
            key=lambda item: (-item["q"]["marks"], item["q"]["index"]),
        )
        if include_diagrams and max_diagrams > 0 and not any_diagram:
            pick = next((item for item in by_marks if item["q"]["index"] not in used), None)
            if pick:
                force_diagram = pick["q"]["index"]
                used.add(force_diagram)
        if include_youtube and max_videos > 0 and not any_video:
            pick = next((item for item in by_marks if item["q"]["index"] not in used), None)
            if pick:
                force_video = pick["q"]["index"]

    return {
        "version": 1,
        "mode": mode,
        "decisions": [decisions[i] for i in sorted(decisions)],
        "forceDiagramIndex": force_diagram,
        "forceVideoIndex": force_video,
    }


def main() -> int:
    raw = sys.stdin.read()
    payload = json.loads(raw) if raw.strip() else {}
    sys.stdout.write(json.dumps(decide(payload), separators=(",", ":")))
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except Exception as exc:  # noqa: BLE001 - report and let TS fall back
        sys.stderr.write(f"media_selectivity error: {exc}")
        raise SystemExit(1)
