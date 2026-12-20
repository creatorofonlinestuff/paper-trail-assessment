import json
import os
import sys
from http.server import BaseHTTPRequestHandler

_ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
_PYTHON_DIR = os.path.join(_ROOT, "python")
if _PYTHON_DIR not in sys.path:
    sys.path.insert(0, _PYTHON_DIR)

from ai_backend import assessment_models  # noqa: E402

MODELS = {
    "burrows_delta": lambda data: assessment_models.burrows_delta(
        data.get("profileA") or [], data.get("profileB") or [], data.get("means") or [], data.get("sds") or []
    ),
    "shannon_entropy": lambda data: assessment_models.shannon_entropy(data.get("tokens") or []),
    "sentence_burstiness": lambda data: assessment_models.sentence_length_burstiness(
        data.get("sentenceLengths") or []
    ),
    "bkt_update": lambda data: assessment_models.bkt_update(
        assessment_models.BktState(
            p_known=float(data.get("pKnown", 0.5)),
            p_slip=float(data.get("pSlip", 0.1)),
            p_guess=float(data.get("pGuess", 0.2)),
            p_learn=float(data.get("pLearn", 0.15)),
        ),
        bool(data.get("correct")),
    ).__dict__,
    "concept_coverage": lambda data: assessment_models.concept_coverage(
        data.get("studentText") or "", data.get("requiredConcepts") or []
    ),
    "ebbinghaus_retention": lambda data: assessment_models.ebbinghaus_retention(
        float(data.get("elapsedDays", 0)), float(data.get("stabilityDays", 0))
    ),
    "update_memory_stability": lambda data: assessment_models.update_memory_stability(
        float(data.get("stabilityDays", 0)),
        float(data.get("gradeRatio", 0)),
        float(data.get("retention", 0)),
    ),
    "schedule_next_review": lambda data: assessment_models.schedule_next_review(
        int(data.get("nowMs", 0)), float(data.get("stabilityDays", 0))
    ),
    "distractor_efficiency": lambda data: assessment_models.distractor_efficiency(
        float(data.get("keyCount", 0)), data.get("distractorCounts") or {}
    ).__dict__,
    "optimize_paper_balance": lambda data: assessment_models.optimize_paper_balance(
        [
            assessment_models.KnapsackItem(
                id=str(item.get("id")),
                information=float(item.get("information", 0)),
                marks=float(item.get("marks", 0)),
                minutes=float(item.get("minutes", 0)),
                topic=str(item.get("topic", "")),
            )
            for item in data.get("items") or []
        ],
        float(data.get("maxMinutes", 0)),
        float(data.get("totalMarks", 0)),
        data.get("topicBounds") or None,
    ).__dict__,
    "continuous_bkt": lambda data: assessment_models.continuous_bkt_update(
        assessment_models.ContinuousBktState(
            p_known=float(data.get("pKnown", 0.5)),
            p_slip=float(data.get("pSlip", 0.1)),
            p_guess=float(data.get("pGuess", 0.2)),
            p_learn=float(data.get("pLearn", 0.15)),
            tau_hours=float(data.get("tauHours", 24)),
            decay_exponent=float(data.get("decayExponent", 0.5)),
        ),
        bool(data.get("correct")),
        float(data.get("elapsedHours", 0)),
    ).__dict__,
    "mfrm_calibrate": lambda data: assessment_models.mfrm_calibrate(
        [
            assessment_models.FacetRecord(
                student=str(record.get("student", "")),
                task=str(record.get("task", "")),
                rater=str(record.get("rater", "")),
                score=float(record.get("score", 0)),
                max_score=float(record.get("maxScore", 1)),
            )
            for record in data.get("records") or []
        ],
        int(data.get("iterations", 25)),
    ).__dict__,
    "zipf_mandelbrot": lambda data: assessment_models.zipf_mandelbrot_fit(data.get("counts") or []),
    "gltr_profile": lambda data: assessment_models.gltr_profile(
        data.get("tokens") or [], data.get("referenceCounts") or {}, int(data.get("buckets", 10))
    ),
    "stylometric_fingerprint": lambda data: assessment_models.stylometric_fingerprint(
        data.get("tokens") or [], data.get("referenceCounts") or {}
    ),
    "assembly_anneal": lambda data: assessment_models.simulated_annealing_assemble(
        [
            assessment_models.AssemblyItem(
                id=str(item.get("id")),
                marks=float(item.get("marks", 0)),
                difficulty=float(item.get("difficulty", 0)),
                minutes=float(item.get("minutes", 0)),
                strand=str(item.get("strand", "")),
            )
            for item in data.get("items") or []
        ],
        assessment_models.AssemblyConstraints(
            item_count=int(data.get("itemCount", 1)),
            target_marks=float(data.get("targetMarks", 0)),
            target_difficulty=float(data.get("targetDifficulty", 0)),
            max_minutes=float(data.get("maxMinutes", 0)),
            required_strands=data.get("requiredStrands") or {},
            weights=data.get("weights") or {},
        ),
        seed=int(data.get("seed", 42)),
        iterations=int(data.get("iterations", 600)),
    ).__dict__,
}


class handler(BaseHTTPRequestHandler):  # noqa: N801 - required by Vercel
    """GET /api/py/assessment_models -> health; POST -> native Python model results."""

    server_version = "PapertrailPy/1.0"

    def do_GET(self) -> None:  # noqa: N802 - http.server API
        self._json(200, {"engine": "python", "ok": True, "module": "assessment-models", "models": sorted(MODELS)})

    def do_POST(self) -> None:  # noqa: N802 - http.server API
        try:
            length = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            length = 0
        if length <= 0:
            return self._json(400, {"error": "A JSON request body is required."})
        if length > 1_000_000:
            return self._json(413, {"error": "Request body is too large."})
        try:
            payload = json.loads(self.rfile.read(length).decode("utf-8"))
        except Exception:
            return self._json(400, {"error": "Request body is not valid JSON."})
        if not isinstance(payload, dict):
            return self._json(400, {"error": "Expected a JSON object."})
        model = str(payload.get("model") or "")
        compute = MODELS.get(model)
        if compute is None:
            return self._json(400, {"error": f"Unknown model: {model}"})
        data = payload.get("input") or {}
        if not isinstance(data, dict):
            return self._json(400, {"error": "input must be an object."})
        try:
            result = compute(data)
        except Exception:
            return self._json(400, {"error": "Invalid input for this model."})
        return self._json(200, {"model": model, "engine": "python", "result": result})

    def _json(self, status: int, payload: dict) -> None:
        body = json.dumps(payload, ensure_ascii=False, default=lambda value: value.__dict__).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, fmt: str, *args) -> None:
        sys.stderr.write(f"[py-assessment] {self.command} {self.path}\n")
