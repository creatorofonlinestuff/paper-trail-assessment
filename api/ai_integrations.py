"""Vercel Python function: Papertrail AI integration backend.

Vercel's Python runtime looks for a module-level ``handler`` class derived from
BaseHTTPRequestHandler. The class is defined literally here so entrypoint
detection is unambiguous; the implementation lives in ``python/ai_backend`` and
is imported lazily at request time (after dependencies are installed).
"""

import os
import sys
from http.server import BaseHTTPRequestHandler

_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
_PYTHON_DIR = os.path.join(_ROOT, "python")


class handler(BaseHTTPRequestHandler):  # noqa: N801 - required by Vercel
    server_version = "PapertrailAI/1.0"

    def do_GET(self) -> None:  # noqa: N802 - http.server API
        self._run("GET")

    def do_POST(self) -> None:  # noqa: N802 - http.server API
        self._run("POST")

    def _run(self, method: str) -> None:
        if _PYTHON_DIR not in sys.path:
            sys.path.insert(0, _PYTHON_DIR)
        try:
            from ai_backend.http_handler import dispatch_request
            from ai_backend.service import build_default_service

            service = build_default_service()
        except Exception:
            body = b'{"error":"AI integration backend is unavailable (missing dependency or PT_AI_LOG_SECRET)."}'
            self.send_response(503)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        dispatch_request(self, method, service)
