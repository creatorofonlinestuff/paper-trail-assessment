"""Ethical review and minimization for every AI request.

The review is deterministic and runs before any model call or storage:

* purpose limitation (only declared, allowed purposes)
* explicit consent for personal/student data
* redaction of secrets and direct identifiers
* size and depth limits
* prompt-injection risk flags (never trusted, only surfaced)
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass, field
from typing import Any

from .policy import (
    ALLOWED_PURPOSES,
    DEFAULT_RETENTION_DAYS,
    MAX_DEPTH,
    MAX_FIELD_CHARS,
    POLICY_VERSION,
    PURPOSE_RETENTION_DAYS,
    SUBJECT_ROLES,
    BackendConfig,
)

REDACTED = "[REDACTED]"

_SECRET_PATTERNS = [
    re.compile(r"\bsk-[A-Za-z0-9_-]{16,}\b"),
    re.compile(r"\b(?:api[_-]?key|secret|token|password)\s*[:=]\s*[^\s,;]{6,}", re.IGNORECASE),
    re.compile(r"\bBearer\s+[A-Za-z0-9._~+/=-]{10,}", re.IGNORECASE),
    re.compile(r"-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]+?-----END [A-Z ]*PRIVATE KEY-----"),
]
_EMAIL_RE = re.compile(r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b")
_PHONE_RE = re.compile(r"(?<!\w)\+?\d[\d\s().-]{7,}\d(?!\w)")
_LONG_ID_RE = re.compile(r"\b\d{9,}\b")
_SECRET_KEY_NAMES = re.compile(
    r"(password|passphrase|secret|api[_-]?key|token|authorization|cookie|private[_-]?key|access[_-]?key)",
    re.IGNORECASE,
)

_INJECTION_PATTERNS = [
    re.compile(r"ignore\s+(all\s+)?(previous|prior|above)\s+instructions", re.IGNORECASE),
    re.compile(r"(reveal|show|print)\s+(the\s+)?(system\s+prompt|hidden\s+instructions)", re.IGNORECASE),
    re.compile(r"you\s+are\s+now\s+(dan|developer|unrestricted)", re.IGNORECASE),
    re.compile(r"<\|\s*im_start\s*\|>", re.IGNORECASE),
    re.compile(r"developer\s+message", re.IGNORECASE),
]

_SENSITIVE_TOPICS = re.compile(
    r"(disabilit|special needs|medical|diagnos|mental health|misconduct|safeguard|abuse|grade appeal)",
    re.IGNORECASE,
)


@dataclass
class ReviewResult:
    allowed: bool
    reasons: list[str] = field(default_factory=list)
    redactions: int = 0
    risk_flags: list[str] = field(default_factory=list)
    purpose: str = ""
    data_classification: str = "internal"
    retention_days: int = DEFAULT_RETENTION_DAYS
    sanitized: dict[str, Any] = field(default_factory=dict)
    policy_version: str = POLICY_VERSION


def _walk_strings(value: Any) -> list[str]:
    if isinstance(value, str):
        return [value]
    if isinstance(value, dict):
        return [text for item in value.values() for text in _walk_strings(item)]
    if isinstance(value, (list, tuple)):
        return [text for item in value for text in _walk_strings(item)]
    return []


def contains_personal_data(value: Any) -> bool:
    text = "\n".join(_walk_strings(value))
    return bool(_EMAIL_RE.search(text) or _PHONE_RE.search(text) or _LONG_ID_RE.search(text))


def _contains_sensitive_topic(value: Any) -> bool:
    return bool(_SENSITIVE_TOPICS.search("\n".join(_walk_strings(value))))


def redact_text(text: str) -> tuple[str, int]:
    """Redacts secrets before identifiers. Returns (clean text, redaction count)."""
    redactions = 0
    cleaned = text
    for pattern in _SECRET_PATTERNS:
        cleaned, count = pattern.subn(REDACTED, cleaned)
        redactions += count
    cleaned, count = _EMAIL_RE.subn(REDACTED, cleaned)
    redactions += count
    cleaned, count = _PHONE_RE.subn(REDACTED, cleaned)
    redactions += count
    cleaned, count = _LONG_ID_RE.subn(REDACTED, cleaned)
    redactions += count
    return cleaned, redactions


def sanitize_value(value: Any, *, key: str = "", depth: int = 0, max_field_chars: int = MAX_FIELD_CHARS) -> tuple[Any, int]:
    """Drops secret-named keys, redacts strings, caps depth/size. Returns (value, redactions)."""
    if depth > MAX_DEPTH:
        return "[TRUNCATED: nesting limit]", 0
    if isinstance(value, dict):
        result: dict[str, Any] = {}
        redactions = 0
        for raw_key, item in value.items():
            child_key = str(raw_key)[:120]
            if _SECRET_KEY_NAMES.search(child_key):
                result[child_key] = REDACTED
                redactions += 1
                continue
            cleaned, count = sanitize_value(item, key=child_key, depth=depth + 1, max_field_chars=max_field_chars)
            result[child_key] = cleaned
            redactions += count
        return result, redactions
    if isinstance(value, (list, tuple)):
        items = []
        redactions = 0
        for item in value[:500]:
            cleaned, count = sanitize_value(item, key=key, depth=depth + 1, max_field_chars=max_field_chars)
            items.append(cleaned)
            redactions += count
        return items, redactions
    if isinstance(value, str):
        text, count = redact_text(value)
        return text[:max_field_chars], count
    if isinstance(value, (int, float, bool)) or value is None:
        return value, 0
    text, count = redact_text(str(value))
    return text[:max_field_chars], count


def detect_prompt_injection(value: Any) -> list[str]:
    text = "\n".join(_walk_strings(value))
    flags = []
    for pattern in _INJECTION_PATTERNS:
        if pattern.search(text):
            flags.append(f"prompt_injection:{pattern.pattern[:40]}")
    return flags


def review_request(request: Any, config: BackendConfig | None = None) -> ReviewResult:
    config = config or BackendConfig()
    reasons: list[str] = []
    risk_flags: list[str] = []

    if not isinstance(request, dict):
        return ReviewResult(allowed=False, reasons=["Request body must be a JSON object."])

    purpose = str(request.get("purpose", "") or "").strip().lower()
    if not purpose:
        reasons.append("A purpose is required (purpose limitation).")
    elif purpose not in ALLOWED_PURPOSES:
        reasons.append(f'Purpose "{purpose}" is not allowed. Allowed: {", ".join(sorted(ALLOWED_PURPOSES))}.')

    subject_role = str(request.get("subjectRole", "system") or "system").strip().lower()
    if subject_role not in SUBJECT_ROLES:
        reasons.append(f'Unknown subjectRole "{subject_role}".')

    payload = request.get("payload")
    if not isinstance(payload, dict) or not payload:
        reasons.append("A non-empty JSON object payload is required.")
        payload = {}

    consent = request.get("consent") is True
    personal = contains_personal_data(payload)
    if (subject_role == "student" or personal) and not consent:
        reasons.append("Explicit consent is required before processing student or personal data.")

    sanitized, redactions = sanitize_value(payload, max_field_chars=MAX_FIELD_CHARS)
    serialized = json.dumps(sanitized, ensure_ascii=False)
    if len(serialized) > config.max_payload_chars:
        reasons.append(
            f"Payload is too large ({len(serialized)} chars > {config.max_payload_chars}). Trim it before sending."
        )

    risk_flags.extend(detect_prompt_injection(payload))
    if personal:
        risk_flags.append("personal_data_present")

    if _contains_sensitive_topic(payload):
        classification = "sensitive"
    elif personal:
        classification = "personal"
    else:
        classification = "internal"

    retention = PURPOSE_RETENTION_DAYS.get(purpose, DEFAULT_RETENTION_DAYS)

    return ReviewResult(
        allowed=not reasons,
        reasons=reasons,
        redactions=redactions,
        risk_flags=risk_flags,
        purpose=purpose,
        data_classification=classification,
        retention_days=retention,
        sanitized=sanitized if isinstance(sanitized, dict) else {},
        policy_version=config.policy_version,
    )
