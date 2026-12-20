# CRYPTO_SPEC.md - Papertrail Post-Quantum Exam Vault

Design, test vectors and limits for the cryptographic primitives that protect
exam papers, answer snapshots, tallies and the admin audit ledger.

Implementation map:

| Primitive | Reference implementation | Ports |
|---|---|---|
| Hybrid KEM (ML-KEM-1024 + X25519) | `src/lib/security/postQuantumVault.ts` | WebCrypto in browser, Node and kiosk |
| Shamir `t`-of-`n` over GF(2^128) | `src/lib/security/postQuantumVault.ts` | `rust-integrity/src/advanced.rs` (parity vectors) |
| Paillier tallying | `src/lib/security/postQuantumVault.ts` | `rust-integrity/src/advanced.rs` (`num-bigint`) |
| Merkle audit ledger | `src/lib/auditLedger.ts` | `rust-integrity/src/advanced.rs`, `java/psychometrics/.../Merkle.java` |

## 1. Hybrid KEM: ML-KEM-1024 + X25519

```
recipient keys:  (ek_MLKEM, dk_MLKEM) <- ML-KEM-1024.KeyGen()
                 (pk_X, sk_X)         <- X25519.KeyGen()

encapsulation:
  (ct_MLKEM, ss_MLKEM) <- ML-KEM-1024.Encaps(ek_MLKEM)        # FIPS 203
  (esk, epk)          <- X25519.KeyGen()
  ss_X                <- X25519(esk, pk_X)                    # RFC 7748
  salt                <- SHA-256(ct_MLKEM || epk)
  K                   <- HKDF-SHA256(ikm = ss_MLKEM || ss_X,
                                     salt = salt,
                                     info = "papertrail-hybrid-kem-v1",
                                     L = 32)
  ciphertext          <- (ct_MLKEM, epk)

decapsulation:
  ss_MLKEM <- ML-KEM-1024.Decaps(dk_MLKEM, ct_MLKEM)
  ss_X     <- X25519(sk_X, epk)
  K        <- same HKDF combiner
```

**Why hybrid.** ML-KEM-1024 targets NIST category 5 and is believed secure
against quantum adversaries; X25519 remains the best-understood classical
leg. The HKDF combiner keeps the output IND-CCA secure as long as *either* leg
is secure, and binding both the ML-KEM ciphertext and the ephemeral X25519
public key into the salt prevents mix-and-match attacks on the transcript.

**Sizes.** ML-KEM-1024 encapsulation key `1568` bytes, ciphertext `1568` bytes,
shared secret `32` bytes; X25519 public key `32` bytes; combined secret `32`
bytes.

**Notes.** The implementation delegates the primitives to the platform
WebCrypto provider (`ML-KEM-1024`, `X25519`, `HKDF`), so it inherits the
provider's constant-time behaviour and FIPS 203 validation. The combiner itself
handles only public values and secrets already produced by those primitives.

## 2. Shamir secret sharing over GF(2^128)

Field: `GF(2)[x] / (x^128 + x^7 + x^2 + x + 1)` (the GCM polynomial, irreducible).
Elements are 128-bit values; addition is XOR; multiplication is carry-less
multiplication followed by reduction with `0x87`.

- Polynomial `f(x) = s + a_1 x + ... + a_{t-1} x^{t-1}` with random `a_i`.
- Share `i` is `(x_i, f(x_i))` for `x_i = 1..n`.
- Reconstruction at zero:
  `s = Σ_i y_i · Π_{j≠i} x_j / (x_j ⊕ x_i)` (subtraction is XOR in characteristic 2).
- Inverse via Fermat: `a⁻¹ = a^(2^128 - 2)` by square-and-multiply.

Security: any `t-1` shares reveal nothing about `s` (the remaining coefficient
is uniformly random); any `t` shares reconstruct exactly.

**Test vectors.**

```
gf128_mul(0x0123456789abcdef0123456789abcdef,
          0xfedcba9876543210fedcba9876543210)
  = 0x725cfee53719bb81d3fd5f4496b81a20

gf128_inv(0x2) = 0x80000000000000000000000000000043

secret       = 0x0badc0ffee1234567890abcdef
coefficients = [0x11112222333344445555666677778888,
                0x9999aaaabbbbccccddddeeeeffff0000]
t = 3, n = 5:
  (1, 181483928597643233144935199029124613479)
  (2,  90745425268029052152390421076487233009)
  (3, 272223817194688426260707746528686527865)
  (4, 294912769809796037877716351604085877616)
  (5, 113434377883137953250920828066312578040)
```

## 3. Paillier additive homomorphic tallying

- Key generation from primes `p, q`: `n = pq`, `g = n + 1`,
  `λ = lcm(p-1, q-1)`, `μ = (L(g^λ mod n²))⁻¹ mod n`, `L(x) = (x-1)/n`.
- Encryption: `E(m, r) = g^m · r^n mod n²` with `r` uniform in `Z_n*`.
- Homomorphism: `E(m1) · E(m2) mod n² = E(m1 + m2)`.
- Decryption: `m = L(c^λ mod n²) · μ mod n`.

This lets a tally server sum encrypted votes without seeing individual marks.
Because `r` must be coprime to `n` and uniformly random in production, the
vault samples it with the platform CSPRNG; the deterministic vectors below use
small values only for tests.

**Test vector.** `p = 61`, `q = 53` → `n = 3233`; `m = 3`, `r = 7` →
`c = 6416329`; `D(c) = 3`. Adding encrypted `3 + 4 + 5` with `r = 7, 11, 13`
decrypts to `12`.

**Threshold extension.** For a real deployment the private key `λ` is Shamir-shared
(see section 2) among tally trustees, so decryption requires `t` cooperating
trustees and no single operator can read individual ballots.

## 4. Merkle audit ledger

Every administrative action is hashed into an append-only chain:

```
entryHash_k = SHA-256(prevHash_k || ":" || canonicalPayload_k)
canonicalPayload = JSON([actorUid, actorRole, targetUid, action,
                         sorted(detail entries), createdAtMs])
root = pairwise SHA-256("node:" + L + ":" + R), odd node duplicated
```

The head hash commits to the whole history; the Merkle root is a compact
fingerprint for external anchoring. Verification recomputes the chain and
reports the first broken index. Editing, reordering or injecting an entry
changes every later hash.

**Test vector.** `merkleRoot(["rev1","rev2","rev3"]) =
7996e2f44af07d21c4042b3ed0fbdc8cc067498b934fdd89153c4b3e75c4db7b`; the empty
tree is `SHA-256("") = e3b0c442...b855`.

## 5. Threat model and non-goals

- **Protects against:** quantum-capable passive adversaries recording key exchanges (hybrid KEM), single-share compromise (Shamir), tally-server curiousity (Paillier), and undetected audit tampering (Merkle chain).
- **Not a substitute for:** authenticated session transport, OS-level key custody, or a hardware security module. Keys live in the platform keystore/session and must never be written to the repo or logs.
- **Constant-time:** the JS BigInt field/Paillier code is *not* guaranteed constant-time and is intended for the vault's offline/trusted contexts; the Rust ports are the path for hardening. Never log secrets or raw shares.
- **Randomness:** all keys, shares and Paillier `r` values must come from the platform CSPRNG, never the deterministic LCG used in test fixtures.
