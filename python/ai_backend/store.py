"""Encrypted record stores.

Only sealed envelopes reach a store. Stores never see plaintext, so a file
dump, webhook body or memory snapshot is useless without ``PT_AI_LOG_SECRET``.
"""

from __future__ import annotations

import json
import os
import re
import tempfile
import urllib.request
from pathlib import Path
from typing import Any, Protocol

from .policy import BackendConfig

_RECORD_ID_RE = re.compile(r"^[A-Za-z0-9_-]{8,64}$")


class StoreError(Exception):
    pass


def valid_record_id(record_id: str) -> bool:
    return bool(_RECORD_ID_RE.match(str(record_id or "")))


class VaultStore(Protocol):
    def put(self, record_id: str, envelope: dict[str, Any]) -> None: ...
    def get(self, record_id: str) -> dict[str, Any] | None: ...
    def count(self) -> int: ...
    def describe(self) -> str: ...


class MemoryVaultStore:
    def __init__(self) -> None:
        self._records: dict[str, dict[str, Any]] = {}

    def put(self, record_id: str, envelope: dict[str, Any]) -> None:
        if not valid_record_id(record_id):
            raise StoreError("Invalid record id.")
        self._records[record_id] = envelope

    def get(self, record_id: str) -> dict[str, Any] | None:
        return self._records.get(record_id) if valid_record_id(record_id) else None

    def count(self) -> int:
        return len(self._records)

    def describe(self) -> str:
        return "memory"


class FileVaultStore:
    """Atomic, append-only encrypted envelopes on disk."""

    def __init__(self, directory: str | Path) -> None:
        self.directory = Path(directory)
        self.directory.mkdir(parents=True, exist_ok=True)

    def _path(self, record_id: str) -> Path:
        if not valid_record_id(record_id):
            raise StoreError("Invalid record id.")
        return self.directory / f"{record_id}.pte.json"

    def put(self, record_id: str, envelope: dict[str, Any]) -> None:
        target = self._path(record_id)
        fd, temp_name = tempfile.mkstemp(dir=self.directory, prefix=".tmp-", suffix=".json")
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as handle:
                json.dump(envelope, handle, ensure_ascii=False)
                handle.flush()
                os.fsync(handle.fileno())
            os.replace(temp_name, target)
        except Exception:
            if os.path.exists(temp_name):
                os.unlink(temp_name)
            raise

    def get(self, record_id: str) -> dict[str, Any] | None:
        path = self._path(record_id)
        if not path.exists():
            return None
        return json.loads(path.read_text(encoding="utf-8"))

    def count(self) -> int:
        return len(list(self.directory.glob("*.pte.json")))

    def describe(self) -> str:
        return f"file:{self.directory}"


class WebhookVaultStore:
    """Forwards sealed envelopes to a durable archive endpoint."""

    def __init__(self, url: str, timeout: float = 5.0) -> None:
        self.url = url
        self.timeout = timeout

    def put(self, record_id: str, envelope: dict[str, Any]) -> None:
        if not valid_record_id(record_id):
            raise StoreError("Invalid record id.")
        body = json.dumps({"recordId": record_id, "envelope": envelope}).encode("utf-8")
        request = urllib.request.Request(
            self.url,
            data=body,
            headers={"Content-Type": "application/json", "User-Agent": "papertrail-ai-backend/1.0"},
            method="POST",
        )
        try:
            with urllib.request.urlopen(request, timeout=self.timeout) as response:
                if response.status >= 300:
                    raise StoreError(f"Archive endpoint returned {response.status}.")
        except OSError as error:
            raise StoreError(f"Could not reach the archive endpoint: {error}") from error

    def get(self, record_id: str) -> dict[str, Any] | None:
        raise StoreError("The webhook archive is write-only; retrieve records from the archive service.")

    def count(self) -> int:
        return 0

    def describe(self) -> str:
        return "webhook"


def resolve_store(config: BackendConfig) -> VaultStore:
    if config.store_dir:
        return FileVaultStore(config.store_dir)
    if config.archive_url:
        return WebhookVaultStore(config.archive_url)
    if os.environ.get("VERCEL"):
        return FileVaultStore(Path(tempfile.gettempdir()) / "papertrail-ai-vault")
    return FileVaultStore(Path(".data") / "ai-request-vault")
