# Papertrail Psychometrics - Java 17 port

Enterprise port of the Papertrail assessment mathematics, mirroring
`src/lib/psychometrics/advancedPsychometrics.ts` and
`python/ai_backend/assessment_models.py`.

| Class | Contents |
|---|---|
| `Irt` | 1PL/2PL/3PL probabilities, item information, MIRT MAP (Newton-Raphson with the analytical Hessian and Fisher information) |
| `Mfrm` | Many-Facet Rasch measures with Sinkhorn-Knopp transport drift, infit/outfit MNSQ |
| `Merkle` | Revision-chain Merkle root, inclusion proofs and verification (matches the TS/Rust engines byte for byte) |

## Build & test

Requires JDK 17+ and Maven 3.9+.

```bash
cd java/psychometrics
mvn test
mvn -q package
```

JUnit 5 covers IRT invariants, the MFRM reference calibration and Merkle proof
round-trips (including tampered proofs and odd tree levels).
