from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path

from ai_backend.policy import BackendConfig
from ai_backend.store import (
    FileVaultStore,
    MemoryVaultStore,
    StoreError,
    WebhookVaultStore,
    resolve_store,
)

ENVELOPE = {"scope": "papertrail.ai-request-log", "v": 1, "ciphertext_b64": "AAAA"}


class StoreTest(unittest.TestCase):
    def test_memory_store_round_trip(self):
        store = MemoryVaultStore()
        store.put("req_abcdef123456", ENVELOPE)
        self.assertEqual(store.get("req_abcdef123456"), ENVELOPE)
        self.assertEqual(store.count(), 1)
        self.assertEqual(store.describe(), "memory")

    def test_file_store_is_atomic_and_never_plaintext(self):
        with tempfile.TemporaryDirectory() as directory:
            store = FileVaultStore(directory)
            store.put("req_abcdef123456", {**ENVELOPE, "note": "sealed"})
            self.assertEqual(store.get("req_abcdef123456")["note"], "sealed")
            self.assertEqual(store.count(), 1)
            self.assertEqual(list(Path(directory).glob(".tmp-*")), [])
            raw = (Path(directory) / "req_abcdef123456.pte.json").read_text(encoding="utf-8")
            self.assertEqual(json.loads(raw)["note"], "sealed")

    def test_record_ids_are_validated_against_traversal(self):
        with tempfile.TemporaryDirectory() as directory:
            store = FileVaultStore(directory)
            for bad in ("../escape", "..\\escape", "a/b", "", "short"):
                with self.assertRaises(StoreError):
                    store.put(bad, ENVELOPE)
                with self.assertRaises(StoreError):
                    store.get(bad)

    def test_resolve_store_prefers_directory_then_webhook(self):
        with tempfile.TemporaryDirectory() as directory:
            self.assertTrue(resolve_store(BackendConfig(store_dir=directory)).describe().startswith("file:"))
        webhook = resolve_store(BackendConfig(archive_url="https://example.com/archive"))
        self.assertIsInstance(webhook, WebhookVaultStore)
        self.assertEqual(webhook.describe(), "webhook")


if __name__ == "__main__":
    unittest.main()
