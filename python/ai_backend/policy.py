"""Central policy constants and environment-driven configuration."""

from __future__ import annotations

import os
from dataclasses import dataclass
from typing import Mapping

POLICY_VERSION = "ai-ethics-2026.1"
SERVICE_NAME = "papertrail-ai-integrations"
SERVICE_VERSION = "1.0.0"

# Purposes a request may declare. Anything else is rejected.
ALLOWED_PURPOSES = frozenset(
    {
        "grading",
        "feedback",
        "question_generation",
        "translation",
        "coaching",
        "summarization",
        "classification",
        "safety_review",
        "analytics",
    }
)

# Purpose limitation: how long each purpose's encrypted record may be kept.
PURPOSE_RETENTION_DAYS: Mapping[str, int] = {
    "grading": 90,
    "feedback": 60,
    "question_generation": 30,
    "translation": 14,
    "coaching": 30,
    "summarization": 30,
    "classification": 14,
    "safety_review": 180,
    "analytics": 30,
}
DEFAULT_RETENTION_DAYS = 30
MAX_PAYLOAD_CHARS = 120_000
MAX_FIELD_CHARS = 20_000
MAX_DEPTH = 8

# Subject roles recognized by the review.
SUBJECT_ROLES = frozenset({"student", "teacher", "system", "guardian"})


@dataclass(frozen=True)
class BackendConfig:
    """Runtime configuration. Secrets are never logged or returned."""

    log_secret: str = ""
    admin_token: str = ""
    store_dir: str = ""
    archive_url: str = ""
    environment: str = "development"
    max_payload_chars: int = MAX_PAYLOAD_CHARS
    policy_version: str = POLICY_VERSION

    @property
    def is_production(self) -> bool:
        return self.environment.lower() in {"production", "prod"} or bool(os.environ.get("VERCEL"))

    @classmethod
    def from_env(cls, environ: Mapping[str, str] | None = None) -> "BackendConfig":
        env = environ if environ is not None else os.environ
        return cls(
            log_secret=str(env.get("PT_AI_LOG_SECRET", "") or ""),
            admin_token=str(env.get("PT_AI_LOG_ADMIN_TOKEN", "") or ""),
            store_dir=str(env.get("PT_AI_LOG_DIR", "") or ""),
            archive_url=str(env.get("PT_AI_ARCHIVE_URL", "") or ""),
            environment=str(env.get("PT_ENV", "production" if env.get("VERCEL") else "development")),
            max_payload_chars=_positive_int(env.get("PT_AI_MAX_PAYLOAD_CHARS"), MAX_PAYLOAD_CHARS),
        )


def _positive_int(value: object, fallback: int) -> int:
    try:
        parsed = int(str(value))
    except (TypeError, ValueError):
        return fallback
    return parsed if parsed > 0 else fallback
