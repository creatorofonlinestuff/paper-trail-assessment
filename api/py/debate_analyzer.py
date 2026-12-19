import os
import sys
from http.server import BaseHTTPRequestHandler

_ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
_PYTHON_DIR = os.path.join(_ROOT, "python")
if _PYTHON_DIR not in sys.path:
    sys.path.insert(0, _PYTHON_DIR)

from ai_backend.debate_analyzer import analyze_debate_payload  # noqa: E402


class handler(BaseHTTPRequestHandler):  # noqa: N801 - required by Vercel
    """GET /api/py/debate_analyzer -> health; POST -> structured debate analysis."""

    server_version = "PapertrailPy/1.0"

    def do_GET(self) -> None:  # noqa: N802 - http.server API
        self._json(200, {"engine": "python", "ok": True, "module": "debate-analyzer"})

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
            import json

            payload = json.loads(self.rfile.read(length).decode("utf-8"))
        except Exception:
            return self._json(400, {"error": "Request body is not valid JSON."})
        if not isinstance(payload, dict):
            return self._json(400, {"error": "Expected a JSON object."})
        try:
            result = analyze_debate_payload(payload)
        except Exception:
            return self._json(500, {"error": "Could not analyze the debate payload."})
        return self._json(200, result)

    def _json(self, status: int, payload: dict) -> None:
        import json

        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, fmt: str, *args) -> None:
        sys.stderr.write(f"[py-debate] {self.command} {self.path}\n")
