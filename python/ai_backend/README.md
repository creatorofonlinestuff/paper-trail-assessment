# Papertrail AI Integration Backend (Python)

A deterministic-first AI integration service. Every request is ethically reviewed,
minimized and redacted before anything is stored, then sealed with an encryption
system that is completely separate from exam delivery.

```
request
  -> ethics.review_request      purpose limitation, consent, redaction, risk flags
  -> classifier.classify_ai_task task, model tier, temperature, human-review flag
  -> crypto_vault.AiRequestVault AES-256-GCM + HKDF-SHA-256 (separate key)
  -> store.VaultStore           encrypted envelope only (file / webhook / memory)
  -> receipt                    id, key fingerprint, retention, no secrets
```

## Why "smart by design"

The intelligence is not a single model call. It is the composition of small,
auditable decisions: what the request is for, whether it is allowed, what must be
removed, how long it may live, which model tier it deserves, and whether a human
must review it. AI then works *inside* those guardrails instead of inventing them.
Every step is a pure function that can be tested without a network.

## Ethical handling

- **Purpose limitation**: only the purposes in `policy.ALLOWED_PURPOSES` are accepted.
- **Consent**: student or personal data requires `"consent": true`.
- **Minimization**: secret-named keys are dropped, emails/phones/long IDs and API
  keys are redacted, strings are capped, nesting is bounded.
- **Risk surfacing**: prompt-injection attempts are flagged, never trusted.
- **Retention**: records expire per purpose (`PURPOSE_RETENTION_DAYS`).
- **No payload logging**: the HTTP handler logs only method and path.

## Separate encryption system

| | Exam delivery | AI request log |
|---|---|---|
| Secret | `PT_LOCKDOWN_SECRET` | `PT_AI_LOG_SECRET` |
| KDF context | exam-envelope specific | `papertrail.ai-request-log.aes-256-gcm.v1` |
| Envelope scope | exam vault | `papertrail.ai-request-log` |
| Storage | sealed exam bundles | encrypted request records |

AES-256-GCM, HKDF-SHA256, fresh 16-byte salt and 12-byte IV per record, header
bound as AAD. Records are written atomically and only as ciphertext.

## API

Local: `python -m ai_backend.dev_server` from `python/` (default port 8787).

| Method | Path | Purpose |
|---|---|---|
| GET | `/health` | Service, policy and encryption status (no secrets) |
| POST | `/review` | Ethical review + task plan, nothing stored |
| POST | `/requests` | Full processing, encryption and persistence |
| GET | `/requests/{id}` | Decrypt one record (`Authorization: Bearer <admin token>`) |
| GET | `/stats` | Store type and record count |

On Vercel the function is `/api/ai_integrations`; select sub-routes with
`?action=review|requests|stats|health` (pretty paths also work locally).

Example:

```bash
curl -X POST http://127.0.0.1:8787/requests \
  -H "Content-Type: application/json" \
  -d '{"purpose":"feedback","subjectRole":"student","consent":true,
       "payload":{"email":"kid@example.com","note":"I observed osmosis."}}'
```

## Environment

| Variable | Meaning |
|---|---|
| `PT_AI_LOG_SECRET` | Encryption + key id. Required in production. |
| `PT_AI_LOG_ADMIN_TOKEN` | Bearer token for reading stored records. |
| `PT_AI_LOG_DIR` | Encrypted record directory. |
| `PT_AI_ARCHIVE_URL` | Durable archive webhook (write-only store). |
| `PT_AI_MAX_PAYLOAD_CHARS` | Payload size cap (default 120000). |

In development, if `PT_AI_LOG_SECRET` is absent, a random secret is written once
to `.data/ai-request-vault/.dev-secret` (mode 600). Production refuses to start
without the real secret.

## Tests

```bash
python -m unittest discover -s python/ai_backend/tests -t python
```

39 tests cover ethics/redaction, classification and prompt hardening, the
encryption envelope, encrypted stores, the service and the HTTP handler.

## Deployment

`api/ai_integrations.py` is the Vercel Python entrypoint (a literal
`BaseHTTPRequestHandler` subclass so Vercel detects it; the real implementation
is imported lazily). Python functions under `/api` are auto-detected, so
`vercel.json` only configures the Node function. `api/requirements.txt` installs
`cryptography`.

Production: `https://paper-trail-assessment.vercel.app/api/ai_integrations`
(`?action=review|requests|stats|health`). `PT_AI_LOG_SECRET` and
`PT_AI_LOG_ADMIN_TOKEN` are configured as Vercel production secrets.

On Vercel the default store is `/tmp/papertrail-ai-vault`, which is per-instance
and ephemeral. For durable retention set `PT_AI_LOG_DIR` to a durable volume or
`PT_AI_ARCHIVE_URL` to an archive endpoint. The POST receipt includes the
encrypted envelope under `encryptedRecord`, so a caller can archive it durably
without ever seeing another party's plaintext.
