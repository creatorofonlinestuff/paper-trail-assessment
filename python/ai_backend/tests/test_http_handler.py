from __future__ import annotations

import json
import threading
import unittest
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer

from ai_backend.crypto_vault import AiRequestVault
from ai_backend.http_handler import AiIntegrationsHandler
from ai_backend.policy import BackendConfig
from ai_backend.service import AiIntegrationService
from ai_backend.store import MemoryVaultStore

SECRET = "http-test-secret-0123456789abcdef"
ADMIN = "http-admin-token"


class HttpHandlerTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        service = AiIntegrationService(
            BackendConfig(log_secret=SECRET, admin_token=ADMIN, environment="test"),
            store=MemoryVaultStore(),
            vault=AiRequestVault(SECRET),
        )
        AiIntegrationsHandler.service = service
        cls.server = ThreadingHTTPServer(("127.0.0.1", 0), AiIntegrationsHandler)
        cls.port = cls.server.server_address[1]
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()
        AiIntegrationsHandler.service = None

    def url(self, path):
        return f"http://127.0.0.1:{self.port}{path}"

    def request(self, method, path, body=None, headers=None):
        data = json.dumps(body).encode() if body is not None else None
        req = urllib.request.Request(self.url(path), data=data, method=method, headers=headers or {})
        if data is not None:
            req.add_header("Content-Type", "application/json")
        try:
            with urllib.request.urlopen(req, timeout=5) as response:
                return response.status, json.loads(response.read().decode())
        except urllib.error.HTTPError as error:
            return error.code, json.loads(error.read().decode())

    def test_health(self):
        status, body = self.request("GET", "/health")
        self.assertEqual(status, 200)
        self.assertTrue(body["ok"])
        self.assertEqual(body["encryption"]["algorithm"], "AES-256-GCM")

    def test_review_and_process(self):
        status, review = self.request(
            "POST", "/review", {"purpose": "grading", "subjectRole": "teacher", "payload": {"text": "mark this"}}
        )
        self.assertEqual(status, 200)
        self.assertEqual(review["plan"]["task"], "grading")

        status, receipt = self.request(
            "POST",
            "/requests",
            {"purpose": "grading", "subjectRole": "teacher", "payload": {"text": "mark this"}},
        )
        self.assertEqual(status, 201)
        self.assertTrue(receipt["stored"])

        status, record = self.request("GET", f"/requests/{receipt['id']}", headers={"Authorization": f"Bearer {ADMIN}"})
        self.assertEqual(status, 200)
        self.assertEqual(record["id"], receipt["id"])

        self.assertEqual(self.request("GET", f"/requests/{receipt['id']}")[0], 403)

    def test_denied_and_malformed_requests(self):
        status, body = self.request("POST", "/requests", {"purpose": "nope", "payload": {"x": 1}})
        self.assertEqual(status, 422)
        self.assertFalse(body["allowed"])

        status, _ = self.request("POST", "/review", None)
        self.assertEqual(status, 400)

        req = urllib.request.Request(self.url("/review"), data=b"not json", method="POST")
        with self.assertRaises(urllib.error.HTTPError) as caught:
            urllib.request.urlopen(req, timeout=5)
        self.assertEqual(caught.exception.code, 400)

    def test_action_query_selects_the_subroute(self):
        status, receipt = self.request(
            "POST",
            "/requests",
            {"purpose": "coaching", "subjectRole": "teacher", "payload": {"hint": "try a diagram"}},
        )
        self.assertEqual(status, 201)
        status, record = self.request(
            "GET", f"/?action=requests/{receipt['id']}", headers={"Authorization": f"Bearer {ADMIN}"}
        )
        self.assertEqual(status, 200)
        self.assertEqual(record["id"], receipt["id"])
        self.assertEqual(self.request("GET", f"/?action=requests/{receipt['id']}")[0], 403)

    def test_best_fit_endpoint(self):
        status, body = self.request(
            "POST",
            "/best-fit",
            {
                "frameworkName": "IB MYP",
                "bands": [
                    {"id": "b1", "label": "Limited", "minPct": 0, "maxPct": 34},
                    {"id": "b2", "label": "Adequate", "minPct": 35, "maxPct": 59},
                    {"id": "b3", "label": "Substantial", "minPct": 60, "maxPct": 82},
                ],
                "points": [
                    {"nodeId": "A", "normalizedScore": 0.62, "timestampMs": 1},
                    {"nodeId": "A", "normalizedScore": 0.7, "timestampMs": 2},
                    {"nodeId": "B", "normalizedScore": 0.66, "timestampMs": 3},
                ],
            },
        )
        self.assertEqual(status, 200)
        self.assertEqual(body["result"]["band"]["id"], "b3")
        self.assertEqual(body["framework"], "IB MYP")

        status, _ = self.request("POST", "/best-fit", {"points": []})
        self.assertEqual(status, 422)

    def test_unknown_routes_and_methods(self):
        self.assertEqual(self.request("GET", "/nope")[0], 404)
        self.assertEqual(self.request("GET", "/review")[0], 405)


if __name__ == "__main__":
    unittest.main()
