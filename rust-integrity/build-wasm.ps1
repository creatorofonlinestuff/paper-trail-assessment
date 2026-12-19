# Builds the Rust integrity engine to WebAssembly.
# Prerequisites: rustup target add wasm32-unknown-unknown ; cargo install wasm-pack
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Push-Location $root
try {
  if (-not (Get-Command wasm-pack -ErrorAction SilentlyContinue)) {
    throw 'wasm-pack is not installed. Run: cargo install wasm-pack'
  }
  wasm-pack build --target web --out-dir pkg -- --features wasm
  Write-Host 'Built rust-integrity/pkg - the app will load it automatically; the TS fallback remains otherwise.'
} finally {
  Pop-Location
}
