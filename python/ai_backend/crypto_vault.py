"""Separate encryption system for AI request records.

This intentionally shares nothing with the exam delivery vault:

* different secret: ``PT_AI_LOG_SECRET`` (never ``PT_LOCKDOWN_SECRET``)
* different key derivation context: ``papertrail.ai-request-log.aes-256-gcm.v1``
* different envelope scope and storage location

AES-256-GCM with HKDF-SHA256, a fresh 16-byte salt and 12-byte IV per seal, and
the envelope header bound as AAD.
"""

from __future__ import annotations

import base64
import hashlib
import json
import os
from typing import Any

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.hkdf import HKDF

SCOPE = "papertrail.ai-request-log"
KEY_INFO = b"papertrail.ai-request-log.aes-256-gcm.v1"
ALGORITHM = "AES-256-GCM"
KDF = "HKDF-SHA-256"


class VaultError(Exception):
    """Raised when a record cannot be sealed or opened."""

    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code


def _b64(bytes_value: bytes) -> str:
    return base64.b64encode(bytes_value).decode("ascii")


def _unb64(text: str) -> bytes:
    return base64.b64decode(str(text), validate=True)


class AiRequestVault:
    """Seals JSON records with a key that is separate from exam delivery keys."""

    def __init__(self, secret: str, key_id: str | None = None) -> None:
        if not secret:
            raise VaultError("no-key", "PT_AI_LOG_SECRET is required for the AI request vault.")
        self._secret = str(secret).encode("utf-8")
        self.key_id = key_id or hashlib.sha256(b"papertrail.ai-request-log|" + self._secret).hexdigest()[:12]

    def _derive_key(self, salt: bytes) -> bytes:
        return HKDF(algorithm=hashes.SHA256(), length=32, salt=salt, info=KEY_INFO).derive(self._secret)

    @staticmethod
    def _header_aad(header: dict[str, Any]) -> str:
        return "|".join(
            [str(header["scope"]), str(header["v"]), str(header["alg"]), str(header["kdf"]),
             str(header["key_id"]), str(header["salt_b64"]), str(header["iv_b64"]), str(header["aad"])]
        )

    def seal(self, payload: Any, aad: str = "") -> dict[str, Any]:
        salt = os.urandom(16)
        iv = os.urandom(12)
        header: dict[str, Any] = {
            "scope": SCOPE,
            "v": 1,
            "alg": ALGORITHM,
            "kdf": KDF,
            "key_id": self.key_id,
            "salt_b64": _b64(salt),
            "iv_b64": _b64(iv),
            "aad": str(aad),
        }
        key = self._derive_key(salt)
        plaintext = json.dumps(payload, ensure_ascii=False, sort_keys=True).encode("utf-8")
        ciphertext = AESGCM(key).encrypt(iv, plaintext, self._header_aad(header).encode("utf-8"))
        return {**header, "ciphertext_b64": _b64(ciphertext)}

    def open(self, envelope: dict[str, Any], aad: str = "") -> Any:
        if not isinstance(envelope, dict):
            raise VaultError("malformed", "Encrypted record is malformed.")
        required = ("scope", "v", "alg", "kdf", "key_id", "salt_b64", "iv_b64", "aad", "ciphertext_b64")
        for field in required:
            value = envelope.get(field)
            if value is None or (field != "aad" and value == ""):
                raise VaultError("malformed", "Encrypted record is missing envelope fields.")
        if envelope.get("scope") != SCOPE or envelope.get("v") != 1 or envelope.get("alg") != ALGORITHM:
            raise VaultError("malformed", "Encrypted record uses an unsupported envelope format.")
        if str(envelope.get("aad", "")) != str(aad):
            raise VaultError("tampered", "Encrypted record was bound to a different context.")
        try:
            salt = _unb64(envelope["salt_b64"])
            iv = _unb64(envelope["iv_b64"])
            ciphertext = _unb64(envelope["ciphertext_b64"])
        except (ValueError, TypeError) as error:
            raise VaultError("malformed", "Encrypted record has invalid base64 fields.") from error
        key = self._derive_key(salt)
        try:
            plaintext = AESGCM(key).decrypt(iv, ciphertext, self._header_aad(envelope).encode("utf-8"))
        except InvalidTag as error:
            raise VaultError("tampered", "Encrypted record failed authentication (wrong key or tampered).") from error
        try:
            return json.loads(plaintext.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError) as error:
            raise VaultError("malformed", "Decrypted record is not valid JSON.") from error
