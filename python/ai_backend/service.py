"""Request orchestration: review, classify, encrypt, persist, retrieve."""

from __future__ import annotations

import os
import secrets
from dataclasses import asdict
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Mapping

from .classifier import classify_ai_task
from .crypto_vault import AiRequestVault, VaultError
from .ethics import review_request
from .policy import (
    BackendConfig,
    POLICY_VERSION,
    PURPOSE_RETENTION_DAYS,
    SERVICE_NAME,
    SERVICE_VERSION,
)
from .store import StoreError, VaultStore, resolve_store


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


def iso_utc(moment: datetime) -> str:
    return moment.replace(microsecond=0).isoformat().replace("+00:00", "Z")


def ensure_dev_secret(config: BackendConfig) -> str:
    """Production must provide PT_AI_LOG_SECRET. Development boots a local key file."""
    if config.log_secret:
        return config.log_secret
    if config.is_production:
        raise VaultError("no-key", "PT_AI_LOG_SECRET is required in production.")
    directory = Path(config.store_dir or (Path(".data") / "ai-request-vault"))
    directory.mkdir(parents=True, exist_ok=True)
    key_file = directory / ".dev-secret"
    if key_file.exists():
        return key_file.read_text(encoding="utf-8").strip()
    secret = secrets.token_urlsafe(32)
    key_file.write_text(secret, encoding="utf-8")
    try:
        os.chmod(key_file, 0o600)
    except OSError:
        pass
    return secret


class AiIntegrationService:
    def __init__(
        self,
        config: BackendConfig | None = None,
        store: VaultStore | None = None,
        vault: AiRequestVault | None = None,
    ) -> None:
        self.config = config or BackendConfig()
        self.store = store or resolve_store(self.config)
        self.vault = vault or AiRequestVault(ensure_dev_secret(self.config))

    def review(self, request: Any) -> tuple[int, dict[str, Any]]:
        review = review_request(request, self.config)
        plan = classify_ai_task(review.sanitized, review.purpose)
        body = {
            "allowed": review.allowed,
            "reasons": review.reasons,
            "redactions": review.redactions,
            "riskFlags": review.risk_flags,
            "purpose": review.purpose,
            "dataClassification": review.data_classification,
            "retentionDays": review.retention_days,
            "policyVersion": review.policy_version,
            "sanitizedPayload": review.sanitized,
            "plan": asdict(plan),
        }
        return (200 if review.allowed else 422), body

    def process(self, request: Any, now: datetime | None = None) -> tuple[int, dict[str, Any]]:
        status, review = self.review(request)
        if status != 200:
            return status, review

        created = now or utc_now()
        record_id = "req_" + secrets.token_hex(12)
        expires = created + timedelta(days=int(review["retentionDays"]))
        record = {
            "id": record_id,
            "receivedAt": iso_utc(created),
            "expiresAt": iso_utc(expires),
            "purpose": review["purpose"],
            "subjectRole": str((request or {}).get("subjectRole", "system"))[:40],
            "consent": (request or {}).get("consent") is True,
            "sourceApp": str((request or {}).get("sourceApp", "unknown"))[:80],
            "policyVersion": review["policyVersion"],
            "dataClassification": review["dataClassification"],
            "redactions": review["redactions"],
            "riskFlags": review["riskFlags"],
            "plan": review["plan"],
            "sanitizedPayload": review["sanitizedPayload"],
        }

        envelope = self.vault.seal(record, aad=f"ai-request:{record_id}")
        try:
            self.store.put(record_id, envelope)
        except StoreError as error:
            return 503, {"ok": False, "error": str(error), "id": record_id}

        plan = review["plan"]
        receipt = {
            "ok": True,
            "id": record_id,
            "stored": True,
            "encryption": "AES-256-GCM",
            "keyId": self.vault.key_id,
            "store": self.store.describe(),
            "policyVersion": review["policyVersion"],
            "retentionDays": review["retentionDays"],
            "expiresAt": record["expiresAt"],
            "purpose": review["purpose"],
            "task": plan["task"],
            "modelTier": plan["model_tier"],
            "requiresHumanReview": plan["requires_human_review"],
            "redactions": review["redactions"],
            "riskFlags": review["riskFlags"],
            "plan": plan,
            "sanitizedPayload": review["sanitizedPayload"],
            "encryptedRecord": envelope,
        }
        return 201, receipt

    def retrieve(self, record_id: str, admin_token: str) -> tuple[int, dict[str, Any]]:
        expected = self.config.admin_token
        if not expected or not secrets.compare_digest(str(admin_token or ""), expected):
            return 403, {"error": "A valid admin token is required to read stored requests."}
        try:
            envelope = self.store.get(record_id)
        except StoreError as error:
            return 400, {"error": str(error)}
        if not envelope:
            return 404, {"error": "Request record not found."}
        try:
            record = self.vault.open(envelope, aad=f"ai-request:{record_id}")
        except VaultError as error:
            return 409, {"error": str(error), "code": error.code}
        return 200, record

    def best_fit(self, body: Any) -> tuple[int, dict[str, Any]]:
        from .best_fit import best_fit, parse_bands, parse_points

        if not isinstance(body, dict):
            return 400, {"error": "Expected a JSON object with points and optional bands."}
        points = parse_points(body.get("points"))
        bands = parse_bands(body.get("bands"))
        if not points:
            return 422, {"error": "At least one valid evidence point is required."}
        try:
            window = max(1, int(body.get("window") or 3))
            min_evidence = max(1, int(body.get("minEvidence") or 2))
            consistency = max(0.01, min(1.0, float(body.get("consistencyRatio") or 0.6)))
            expected_nodes = body.get("expectedNodes")
            expected_nodes = int(expected_nodes) if expected_nodes not in (None, "") else None
        except (TypeError, ValueError):
            return 400, {"error": "window, minEvidence, consistencyRatio and expectedNodes must be numbers."}
        result = best_fit(
            points,
            bands,
            window=window,
            min_evidence=min_evidence,
            consistency_ratio=consistency,
            expected_nodes=expected_nodes,
        )
        return 200, {
            "ok": True,
            "framework": str(body.get("frameworkName") or "custom")[:150],
            "result": result.to_dict(),
        }

    def stats(self) -> dict[str, Any]:        return {
            "store": self.store.describe(),
            "storedRecords": self.store.count(),
            "policyVersion": POLICY_VERSION,
            "encryption": {"algorithm": "AES-256-GCM", "keyId": self.vault.key_id},
        }

    def health(self) -> dict[str, Any]:
        return {
            "ok": True,
            "service": SERVICE_NAME,
            "version": SERVICE_VERSION,
            "policyVersion": POLICY_VERSION,
            "environment": self.config.environment,
            "encryption": {
                "configured": True,
                "algorithm": "AES-256-GCM",
                "kdf": "HKDF-SHA-256",
                "keyId": self.vault.key_id,
                "scope": "papertrail.ai-request-log",
            },
            "store": self.store.describe(),
            "storedRecords": self.store.count(),
            "retentionDaysByPurpose": dict(PURPOSE_RETENTION_DAYS),
        }


def build_default_service(environ: Mapping[str, str] | None = None) -> AiIntegrationService:
    return AiIntegrationService(BackendConfig.from_env(environ))
