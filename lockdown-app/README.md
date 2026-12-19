# PaperTrail Lockdown

Papertrail's own exam kiosk, an alternative to Safe Exam Browser (SEB remains an
option). A small Java controller starts a loopback-only exam shell, keeps the
session state in an AES-256-GCM encrypted vault, issues a signed device
handshake, and launches the installed browser in kiosk/fullscreen mode.

```
lockdown-app/
  pom.xml                     Maven build (Java 21, Gson, JUnit 5)
  exam-sample.json            Demo paper loaded into the vault
  web/                        Exam shell: index.html, styles.css, app.js
  web/vault.js                AES-256-GCM web vault (HKDF-SHA-256 + fresh IV)
  web/vault.test.mjs          node --test suite for the web vault
  src/main/java/...           Java controller, kiosk server, vault, handshake, guard
  src/test/java/...           JUnit suites for every security-critical class
  scripts/                    Toolchain setup, test runner, kiosk launcher
```

## Security model

- **Loopback only**: the exam shell binds `127.0.0.1` on an ephemeral port.
- **Signed handshake**: `ptd1.<payload>.<HMAC-SHA256>` device tokens, verified by
  both the Java kiosk and the Papertrail web app (`src/lib/lockdown/strategies.ts`).
- **AES-256-GCM at rest**: exam payload, answers, return metadata and proctor
  events are sealed by `ExamVault`. Each save uses a fresh salt/IV and the file
  is written atomically. Plaintext never touches disk.
- **AES-256-GCM in the browser**: `web/vault.js` seals the local answer cache and
  uses AAD to bind an envelope to its storage key.
- **Session nonce + origin check**: student API calls need `X-PT-Session`; a
  foreign `Origin` header is rejected. CSP blocks inline/remote scripts.
- **Lockdown guard**: focus exits are counted; the attempt locks at the policy
  limit until a teacher unlocks it.

The app is deterrence plus kiosk containment, not an OS kernel sandbox. Combine
it with managed devices and browser policies for high-stakes exams.

## Returning a paper with a custom timer

The return flow mirrors the Papertrail server: the pre-return answers are
snapshotted, the attempt reopens as `in_progress`, and `endsAt` becomes
`now + minutes` (clamped to 1-240). The exam shell polls the session and shows
the revision banner and countdown automatically.

```powershell
# with the kiosk running (teacher key printed at startup)
curl.exe -X POST http://127.0.0.1:PORT/api/teacher/return `
  -H "X-PT-Teacher-Key: <teacher key>" `
  -H "Content-Type: application/json" `
  -d '{"minutes":15,"note":"Fix Q2 units"}'
```

## Build and run

No admin rights are required: `setup-toolchain.ps1` downloads a portable JDK 21
and Maven into `lockdown-app/.toolchain` (gitignored).

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File lockdown-app/scripts/setup-toolchain.ps1
npm run lockdown:test    # Java JUnit + web vault tests
npm run lockdown:run     # builds the fat jar and opens kiosk mode
```

Useful flags: `--exam <file> --web <dir> --secret <value> --teacher-key <value>
--browser edge|chrome --no-launch`.

Environment variables `PT_LOCKDOWN_SECRET` and `PT_TEACHER_KEY` pin the secrets
instead of generating them per run.
