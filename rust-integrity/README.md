# rust-integrity

Client-side exam integrity primitives in Rust, compiled to WebAssembly.

- Rolling SHA-256 hash chain over answer snapshots (tamper evidence).
- Paste-burst and typing-cadence anomaly scoring (runs locally, no server CPU).

## Test (native)

```bash
cargo test --manifest-path rust-integrity/Cargo.toml
```

## Build the Wasm package (optional)

```powershell
rustup target add wasm32-unknown-unknown
cargo install wasm-pack
powershell -NoProfile -ExecutionPolicy Bypass -File rust-integrity/build-wasm.ps1
```

The app loads `rust-integrity/pkg/rust_integrity.js` when present and otherwise
uses the fully tested TypeScript fallback in `src/lib/integrity/`. Both
implementations are pinned to the same fixed hash vector in their tests.
