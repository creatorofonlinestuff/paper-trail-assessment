from __future__ import annotations

import unittest
from datetime import datetime, timezone

from ai_backend.crypto_vault import AiRequestVault
from ai_backend.policy import BackendConfig
from ai_backend.service import AiIntegrationService
from ai_backend.store import MemoryVaultStore

SECRET = "service-test-secret-0123456789abcdef"
ADMIN = "admin-token-for-tests"


def make_service():
    store = MemoryVaultStore()
    service = AiIntegrationService(
        BackendConfig(log_secret=SECRET, admin_token=ADMIN, environment="test"),
        store=store,
        vault=AiRequestVault(SECRET),
    )
    return service, store


def request(**overrides):
    body = {
        "purpose": "feedback",
        "subjectRole": "student",
        "consent": True,
        "sourceApp": "papertrail",
        "payload": {"prompt": "Give feedback on this lab reflection.", "answer": "I observed osmosis."},
    }
    body.update(overrides)
    return body


class ServiceTest(unittest.TestCase):
    def test_process_encrypts_and_stores_a_receipt(self):
        service, store = make_service()
        status, receipt = service.process(request(), now=datetime(2026, 3, 1, tzinfo=timezone.utc))
        self.assertEqual(status, 201)
        self.assertTrue(receipt["ok"])
        self.assertTrue(receipt["stored"])
        self.assertEqual(receipt["encryption"], "AES-256-GCM")
        self.assertEqual(receipt["purpose"], "feedback")
        self.assertEqual(receipt["retentionDays"], 60)
        self.assertEqual(receipt["expiresAt"], "2026-04-30T00:00:00Z")
        self.assertEqual(store.count(), 1)
        envelope = store.get(receipt["id"])
        self.assertEqual(envelope["scope"], "papertrail.ai-request-log")
        self.assertNotIn("osmosis", str(envelope))
        self.assertEqual(receipt["encryptedRecord"]["scope"], "papertrail.ai-request-log")

    def test_retrieve_requires_the_admin_token(self):
        service, _ = make_service()
        _, receipt = service.process(request())
        status, record = service.retrieve(receipt["id"], ADMIN)
        self.assertEqual(status, 200)
        self.assertEqual(record["id"], receipt["id"])
        self.assertEqual(record["sanitizedPayload"]["answer"], "I observed osmosis.")

        self.assertEqual(service.retrieve(receipt["id"], "wrong")[0], 403)
        self.assertEqual(service.retrieve(receipt["id"], "")[0], 403)
        self.assertEqual(service.retrieve("req_missing000000", ADMIN)[0], 404)

    def test_denied_requests_are_not_persisted(self):
        service, store = make_service()
        status, review = service.process(request(consent=False))
        self.assertEqual(status, 422)
        self.assertFalse(review["allowed"])
        self.assertEqual(store.count(), 0)

    def test_redaction_happens_before_storage(self):
        service, _ = make_service()
        _, receipt = service.process(request(payload={"email": "ada@example.com", "note": "keep"}))
        self.assertGreaterEqual(receipt["redactions"], 1)
        _, record = service.retrieve(receipt["id"], ADMIN)
        self.assertEqual(record["sanitizedPayload"]["email"], "[REDACTED]")
        self.assertEqual(record["sanitizedPayload"]["note"], "keep")

    def test_a_tampered_envelope_is_reported_not_decrypted(self):
        service, store = make_service()
        _, receipt = service.process(request())
        envelope = dict(store.get(receipt["id"]))
        envelope["ciphertext_b64"] = "AAAA" + envelope["ciphertext_b64"][4:]
        store.put(receipt["id"], envelope)
        status, payload = service.retrieve(receipt["id"], ADMIN)
        self.assertEqual(status, 409)
        self.assertEqual(payload["code"], "tampered")

    def test_health_and_stats_never_expose_the_secret(self):
        service, _ = make_service()
        health = service.health()
        self.assertTrue(health["ok"])
        self.assertEqual(health["encryption"]["algorithm"], "AES-256-GCM")
        self.assertNotIn(SECRET, str(health))
        self.assertNotIn(SECRET, str(service.stats()))
        self.assertNotIn(ADMIN, str(health))

    def test_review_only_does_not_store(self):
        service, store = make_service()
        status, review = service.review(request(purpose="grading"))
        self.assertEqual(status, 200)
        self.assertEqual(review["plan"]["task"], "grading")
        self.assertEqual(store.count(), 0)


if __name__ == "__main__":
    unittest.main()
