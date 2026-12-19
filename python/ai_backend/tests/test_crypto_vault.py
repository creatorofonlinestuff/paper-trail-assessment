from __future__ import annotations

import unittest

from ai_backend.crypto_vault import AiRequestVault, VaultError

SECRET = "ai-log-secret-for-tests-0123456789"


def flip_base64_byte(text: str, index: int = 0) -> str:
    import base64

    raw = bytearray(base64.b64decode(text))
    raw[index] ^= 0xFF
    return base64.b64encode(bytes(raw)).decode("ascii")


class AiRequestVaultTest(unittest.TestCase):
    def test_round_trips_json_with_a_separate_envelope(self):
        vault = AiRequestVault(SECRET)
        payload = {"id": "req_1", "answers": {"q1": "secret"}, "n": 3}
        sealed = vault.seal(payload, aad="ai-request:req_1")
        self.assertEqual(sealed["scope"], "papertrail.ai-request-log")
        self.assertEqual(sealed["alg"], "AES-256-GCM")
        self.assertEqual(sealed["kdf"], "HKDF-SHA-256")
        self.assertNotIn("secret", str(sealed.get("ciphertext_b64")))
        self.assertEqual(vault.open(sealed, aad="ai-request:req_1"), payload)

    def test_fresh_salt_and_iv_per_seal(self):
        vault = AiRequestVault(SECRET)
        first = vault.seal({"a": 1})
        second = vault.seal({"a": 1})
        self.assertNotEqual(first["salt_b64"], second["salt_b64"])
        self.assertNotEqual(first["iv_b64"], second["iv_b64"])
        self.assertNotEqual(first["ciphertext_b64"], second["ciphertext_b64"])

    def test_wrong_secret_and_tampering_fail(self):
        sealed = AiRequestVault(SECRET).seal({"answer": "locked"})
        with self.assertRaises(VaultError) as wrong:
            AiRequestVault("another-secret").open(sealed)
        self.assertEqual(wrong.exception.code, "tampered")

        tampered = dict(sealed)
        tampered["ciphertext_b64"] = flip_base64_byte(sealed["ciphertext_b64"], 2)
        with self.assertRaises(VaultError):
            AiRequestVault(SECRET).open(tampered)

    def test_aad_context_is_enforced(self):
        vault = AiRequestVault(SECRET)
        sealed = vault.seal({"a": 1}, aad="attempt:A")
        with self.assertRaises(VaultError):
            vault.open(sealed, aad="attempt:B")

    def test_rejects_malformed_envelopes_and_missing_secrets(self):
        with self.assertRaises(VaultError):
            AiRequestVault("")
        with self.assertRaises(VaultError) as malformed:
            AiRequestVault(SECRET).open({"v": 2})
        self.assertEqual(malformed.exception.code, "malformed")

    def test_key_id_is_stable_and_does_not_reveal_the_secret(self):
        first = AiRequestVault(SECRET)
        second = AiRequestVault(SECRET)
        self.assertEqual(first.key_id, second.key_id)
        self.assertNotIn(SECRET, first.key_id)
        self.assertNotEqual(first.key_id, AiRequestVault("other-secret").key_id)


if __name__ == "__main__":
    unittest.main()
