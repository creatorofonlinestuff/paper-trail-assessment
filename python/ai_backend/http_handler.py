"""Framework-light HTTP handling used by Vercel and the local dev server."""

from __future__ import annotations

import json
import re
import sys
from http.server import BaseHTTPRequestHandler
from typing import Any
from urllib.parse import unquote, urlparse

from .crypto_vault import VaultError
from .service import AiIntegrationService, build_default_service

MAX_BODY_BYTES = 1_048_576
_RECORD_PATH_RE = re.compile(r"/requests/([A-Za-z0-9_-]{8,64})$")


def send_json(
    http: BaseHTTPRequestHandler,
    status: int,
    payload: dict[str, Any],
    headers: dict[str, str] | None = None,
) -> None:
    body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    http.send_response(status)
    for key, value in (headers or {}).items():
        http.send_header(key, value)
    http.send_header("Content-Type", "application/json; charset=utf-8")
    http.send_header("Cache-Control", "no-store")
    http.send_header("X-Content-Type-Options", "nosniff")
    http.send_header("Content-Length", str(len(body)))
    http.end_headers()
    http.wfile.write(body)


def read_json_body(http: BaseHTTPRequestHandler) -> Any | None:
    try:
        length = int(http.headers.get("Content-Length") or 0)
    except ValueError:
        length = 0
    if length <= 0:
        send_json(http, 400, {"error": "A JSON request body is required."})
        return None
    if length > MAX_BODY_BYTES:
        send_json(http, 413, {"error": "Request body is too large."})
        return None
    raw = http.rfile.read(length)
    try:
        return json.loads(raw.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError):
        send_json(http, 400, {"error": "Request body is not valid JSON."})
        return None


def _method_not_allowed(http: BaseHTTPRequestHandler, allowed: str) -> None:
    send_json(http, 405, {"error": f"Use {allowed} for this endpoint."}, headers={"Allow": allowed})


def dispatch_request(http: BaseHTTPRequestHandler, method: str, service: AiIntegrationService) -> None:
    """Routes: /health, /review, /requests, /requests/{id}, /stats.

    On Vercel the function is mounted at /api/ai_integrations, so a sub-route can
    also be chosen with ?action=review|requests|stats|health.
    """
    parsed = urlparse(http.path)
    path = parsed.path.rstrip("/") or "/"
    action = ""
    for pair in (parsed.query or "").split("&"):
        if pair.startswith("action="):
            action = unquote(pair[len("action="):])
            break
    if action:
        path = "/" + action

    try:
        if path.endswith("/health") or path in ("/api/ai-integrations", "/api/ai_integrations"):
            if method != "GET":
                return _method_not_allowed(http, "GET")
            return send_json(http, 200, service.health())
        if path.endswith("/stats"):
            if method != "GET":
                return _method_not_allowed(http, "GET")
            return send_json(http, 200, service.stats())
        if path.endswith("/review"):
            if method != "POST":
                return _method_not_allowed(http, "POST")
            body = read_json_body(http)
            if body is None:
                return
            status, payload = service.review(body)
            return send_json(http, status, payload)
        if path.endswith("/best-fit"):
            if method != "POST":
                return _method_not_allowed(http, "POST")
            body = read_json_body(http)
            if body is None:
                return
            status, payload = service.best_fit(body)
            return send_json(http, status, payload)
        if path.endswith("/requests"):
            if method != "POST":
                return _method_not_allowed(http, "POST")
            body = read_json_body(http)
            if body is None:
                return
            status, payload = service.process(body)
            return send_json(http, status, payload)
        record = _RECORD_PATH_RE.search(path)
        if record and method == "GET":
            authorization = http.headers.get("Authorization", "")
            token = authorization[7:].strip() if authorization.lower().startswith("bearer ") else ""
            status, payload = service.retrieve(record.group(1), token)
            return send_json(http, status, payload)
        return send_json(http, 404, {"error": "Not found."})
    except VaultError as error:
        return send_json(http, 503, {"error": str(error), "code": error.code})
    except Exception:  # never leak internals or payloads
        return send_json(http, 500, {"error": "Internal error while handling the AI integration request."})


class AiIntegrationsHandler(BaseHTTPRequestHandler):
    """Local/dev and Vercel entrypoint when the full implementation is importable."""

    service: AiIntegrationService | None = None
    server_version = "PapertrailAI/1.0"

    def do_GET(self) -> None:  # noqa: N802 - http.server API
        dispatch_request(self, "GET", self._get_service())

    def do_POST(self) -> None:  # noqa: N802 - http.server API
        dispatch_request(self, "POST", self._get_service())

    def _get_service(self) -> AiIntegrationService:
        if self.__class__.service is None:
            self.__class__.service = build_default_service()
        return self.__class__.service

    def log_message(self, fmt: str, *args: Any) -> None:
        # Log only method/path: never headers, bodies or secrets.
        sys.stderr.write(f"[ai-backend] {self.command} {urlparse(self.path).path}\n")
