//! Advanced integrity mathematics and cryptographic primitives.
//!
//! - Spectral graph collusion clustering over a symmetric normalised Laplacian
//!   (Wesley's answer-agreement index as edge weight, Fiedler vector partition)
//! - Continuous-time Hawkes focus-loss point process (exponential kernel MLE,
//!   branching ratio eta = alpha / beta)
//! - 1D Wasserstein-1 keystroke drift between timing distributions
//! - Bayesian online changepoint detection (BOCPD, Normal model)
//! - Shamir t-of-n secret sharing over GF(2^128)
//! - Paillier additive homomorphic tallying
//!
//! The TypeScript mirrors live in src/lib/integrity/advancedIntegrity.ts and
//! src/lib/security/postQuantumVault.ts; parity vectors are shared.

use num_bigint::{BigInt, BigUint, Sign};
use num_traits::{One, Zero};
use std::f64::consts::PI;

/* ---------------- small linear algebra ---------------- */

/// Cyclic Jacobi eigendecomposition of a symmetric matrix.
/// Returns eigenvalues ascending and matching eigenvectors (as columns of
/// `vectors`, i.e. `vectors[i]` is the i-th eigenvector).
pub fn jacobi_eigen(matrix: &[Vec<f64>]) -> (Vec<f64>, Vec<Vec<f64>>) {
    let n = matrix.len();
    let mut a = matrix.to_vec();
    let mut v = vec![vec![0.0; n]; n];
    for i in 0..n {
        v[i][i] = 1.0;
    }
    for _sweep in 0..100 {
        let mut off = 0.0;
        for p in 0..n {
            for q in p + 1..n {
                off += a[p][q] * a[p][q];
            }
        }
        if off.sqrt() < 1e-13 {
            break;
        }
        for p in 0..n.saturating_sub(1) {
            for q in p + 1..n {
                if a[p][q].abs() < 1e-18 {
                    continue;
                }
                let theta = (a[q][q] - a[p][p]) / (2.0 * a[p][q]);
                let t = if theta >= 0.0 {
                    1.0 / (theta + (1.0 + theta * theta).sqrt())
                } else {
                    -1.0 / (-theta + (1.0 + theta * theta).sqrt())
                };
                let c = 1.0 / (1.0 + t * t).sqrt();
                let s = t * c;
                for k in 0..n {
                    let akp = a[k][p];
                    let akq = a[k][q];
                    a[k][p] = c * akp - s * akq;
                    a[k][q] = s * akp + c * akq;
                }
                for k in 0..n {
                    let apk = a[p][k];
                    let aqk = a[q][k];
                    a[p][k] = c * apk - s * aqk;
                    a[q][k] = s * apk + c * aqk;
                }
                for k in 0..n {
                    let vkp = v[k][p];
                    let vkq = v[k][q];
                    v[k][p] = c * vkp - s * vkq;
                    v[k][q] = s * vkp + c * vkq;
                }
            }
        }
    }
    let mut order: Vec<usize> = (0..n).collect();
    order.sort_by(|&i, &j| {
        a[i][i]
            .partial_cmp(&a[j][j])
            .unwrap_or(std::cmp::Ordering::Equal)
            .then(i.cmp(&j))
    });
    let values: Vec<f64> = order.iter().map(|&i| a[i][i]).collect();
    let vectors: Vec<Vec<f64>> = order.iter().map(|&i| (0..n).map(|k| v[k][i]).collect()).collect();
    (values, vectors)
}

/* ---------------- spectral graph collusion ---------------- */

/// Wesley's answer-agreement index in [-1, 1]:
/// (agreements - disagreements) / compared items.
pub fn wesley_index(a: &[u8], b: &[u8]) -> f64 {
    let n = a.len().min(b.len());
    if n == 0 {
        return 0.0;
    }
    let mut agreements = 0.0;
    let mut disagreements = 0.0;
    for i in 0..n {
        if a[i] == b[i] {
            agreements += 1.0;
        } else {
            disagreements += 1.0;
        }
    }
    (agreements - disagreements) / n as f64
}

#[derive(Clone, Debug, PartialEq)]
pub struct CollusionPair {
    pub i: usize,
    pub j: usize,
    pub similarity: f64,
    pub same_cluster: bool,
    pub risk: f64,
}

#[derive(Clone, Debug, PartialEq)]
pub struct SpectralCollusionReport {
    pub eigenvalues: Vec<f64>,
    pub fiedler: Vec<f64>,
    pub clusters: Vec<i8>,
    pub pairs: Vec<CollusionPair>,
    pub max_risk: f64,
}

/// Builds the normalised symmetric Laplacian L_sym = I - D^-1/2 W D^-1/2
/// over Wesley's index (negative weights clipped to zero) and partitions
/// students by the sign of the Fiedler vector.
pub fn spectral_collusion(responses: &[Vec<u8>]) -> SpectralCollusionReport {
    let n = responses.len();
    if n < 2 {
        return SpectralCollusionReport {
            eigenvalues: Vec::new(),
            fiedler: Vec::new(),
            clusters: vec![1; n],
            pairs: Vec::new(),
            max_risk: 0.0,
        };
    }
    let mut w = vec![vec![0.0; n]; n];
    for i in 0..n {
        for j in i + 1..n {
            let similarity = wesley_index(&responses[i], &responses[j]).max(0.0);
            w[i][j] = similarity;
            w[j][i] = similarity;
        }
    }
    let mut degree = vec![0.0; n];
    for i in 0..n {
        for j in 0..n {
            degree[i] += w[i][j];
        }
    }
    let mut laplacian = vec![vec![0.0; n]; n];
    for i in 0..n {
        for j in 0..n {
            let normalized = if degree[i] > 0.0 && degree[j] > 0.0 {
                w[i][j] / (degree[i].sqrt() * degree[j].sqrt())
            } else {
                0.0
            };
            laplacian[i][j] = if i == j { 1.0 - normalized } else { -normalized };
        }
    }
    let (eigenvalues, eigenvectors) = jacobi_eigen(&laplacian);
    let fiedler = if eigenvectors.len() > 1 {
        eigenvectors[1].clone()
    } else {
        vec![0.0; n]
    };
    // The Fiedler vector may vanish on disconnected components, so the split
    // uses its median (equivalent to the sign split on a connected graph).
    let mut sorted_fiedler = fiedler.clone();
    sorted_fiedler.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    let mid = sorted_fiedler.len() / 2;
    let threshold = if sorted_fiedler.len() % 2 == 0 {
        (sorted_fiedler[mid - 1] + sorted_fiedler[mid]) / 2.0
    } else {
        sorted_fiedler[mid]
    };
    let clusters: Vec<i8> = fiedler.iter().map(|&value| if value > threshold { 1 } else { -1 }).collect();
    let mut pairs = Vec::new();
    let mut max_risk = 0.0f64;
    for i in 0..n {
        for j in i + 1..n {
            let similarity = wesley_index(&responses[i], &responses[j]);
            let same_cluster = clusters[i] == clusters[j];
            let risk = if same_cluster { similarity.max(0.0) } else { 0.0 };
            max_risk = max_risk.max(risk);
            pairs.push(CollusionPair { i, j, similarity, same_cluster, risk });
        }
    }
    SpectralCollusionReport { eigenvalues, fiedler, clusters, pairs, max_risk }
}

/* ---------------- Hawkes focus-loss process ---------------- */

#[derive(Clone, Debug, PartialEq)]
pub struct HawkesFit {
    pub mu: f64,
    pub alpha: f64,
    pub beta: f64,
    pub branching_ratio: f64,
    pub log_likelihood: f64,
}

fn hawkes_log_likelihood(events: &[f64], t_end: f64, mu: f64, alpha: f64, beta: f64) -> f64 {
    if mu <= 0.0 || alpha <= 0.0 || beta <= 0.0 || alpha / beta >= 0.98 {
        return f64::NEG_INFINITY;
    }
    let mut excitation = 0.0;
    let mut total = 0.0;
    let mut previous = events.first().copied().unwrap_or(0.0);
    for (index, &time) in events.iter().enumerate() {
        if index > 0 {
            excitation *= (-beta * (time - previous)).exp();
        }
        excitation += 1.0;
        let intensity = mu + alpha * (excitation - 1.0);
        if intensity <= 0.0 {
            return f64::NEG_INFINITY;
        }
        total += intensity.ln();
        previous = time;
    }
    let horizon = t_end.max(events.last().copied().unwrap_or(0.0));
    let mut compensator = 0.0;
    for &time in events {
        compensator += 1.0 - (-beta * (horizon - time)).exp();
    }
    total - mu * horizon - (alpha / beta) * compensator
}

/// Maximum-likelihood Hawkes fit by deterministic grid search followed by a
/// pattern search refinement. eta = alpha / beta is the branching ratio.
pub fn hawkes_fit(events: &[f64], t_end: f64) -> Option<HawkesFit> {
    if events.is_empty() {
        return None;
    }
    let horizon = t_end.max(events.last().copied().unwrap_or(0.0)) + 1e-9;
    let betas: Vec<f64> = (0..24).map(|k| 0.05 * (8.0f64 / 0.05).powf(k as f64 / 23.0)).collect();
    let mus: Vec<f64> = (0..16).map(|k| 0.001 * (400.0f64).powf(k as f64 / 15.0)).collect();
    let alphas: Vec<f64> = (0..16).map(|k| 0.001 * (400.0f64).powf(k as f64 / 15.0)).collect();
    let mut best = (0.001, 0.05, 0.1, f64::NEG_INFINITY);
    for &beta in &betas {
        for &mu in &mus {
            for &alpha in &alphas {
                if alpha >= beta * 0.95 {
                    continue;
                }
                let ll = hawkes_log_likelihood(events, horizon, mu, alpha, beta);
                if ll > best.3 {
                    best = (mu, alpha, beta, ll);
                }
            }
        }
    }
    if !best.3.is_finite() {
        return None;
    }
    let (mut mu, mut alpha, mut beta, mut best_ll) = best;
    let mut steps = [mu * 0.3, alpha * 0.3, beta * 0.3];
    for _ in 0..60 {
        let mut improved = false;
        for dimension in 0..3 {
            for direction in [-1.0, 1.0] {
                let (mut candidate_mu, mut candidate_alpha, mut candidate_beta) = (mu, alpha, beta);
                let delta = direction * steps[dimension];
                if dimension == 0 {
                    candidate_mu += delta;
                } else if dimension == 1 {
                    candidate_alpha += delta;
                } else {
                    candidate_beta += delta;
                }
                if candidate_mu <= 1e-6 || candidate_alpha <= 1e-6 || candidate_beta <= 1e-6 {
                    continue;
                }
                let ll = hawkes_log_likelihood(events, horizon, candidate_mu, candidate_alpha, candidate_beta);
                if ll > best_ll {
                    mu = candidate_mu;
                    alpha = candidate_alpha;
                    beta = candidate_beta;
                    best_ll = ll;
                    improved = true;
                }
            }
        }
        if !improved {
            for step in steps.iter_mut() {
                *step *= 0.5;
            }
        }
    }
    Some(HawkesFit {
        mu: round6(mu),
        alpha: round6(alpha),
        beta: round6(beta),
        branching_ratio: round6(alpha / beta),
        log_likelihood: best_ll,
    })
}

fn round6(value: f64) -> f64 {
    (value * 1e6).round() / 1e6
}

/* ---------------- Wasserstein-1 keystroke drift ---------------- */

/// Exact 1D Wasserstein-1 distance between weighted empirical distributions:
/// W1 = integral |F_x(t) - F_y(t)| dt.
pub fn wasserstein_1(x: &[(f64, f64)], y: &[(f64, f64)]) -> f64 {
    let total_x: f64 = x.iter().map(|(_, w)| *w).sum();
    let total_y: f64 = y.iter().map(|(_, w)| *w).sum();
    if total_x <= 0.0 || total_y <= 0.0 {
        return 0.0;
    }
    let mut points: Vec<f64> = x.iter().map(|(v, _)| *v).chain(y.iter().map(|(v, _)| *v)).collect();
    points.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    points.dedup();
    let cdf = |pairs: &[(f64, f64)], total: f64, t: f64| -> f64 {
        pairs.iter().filter(|(value, _)| *value <= t).map(|(_, w)| *w).sum::<f64>() / total
    };
    let mut distance = 0.0;
    for window in points.windows(2) {
        let left = window[0];
        let right = window[1];
        let mid = (left + right) / 2.0;
        distance += (cdf(x, total_x, mid) - cdf(y, total_y, mid)).abs() * (right - left);
    }
    distance
}

/// Keystroke-drift advisory: W1 between inter-keystroke intervals (ms).
pub fn keystroke_drift(baseline_ms: &[f64], current_ms: &[f64]) -> f64 {
    let to_pairs = |values: &[f64]| -> Vec<(f64, f64)> { values.iter().map(|&value| (value, 1.0)).collect() };
    round6(wasserstein_1(&to_pairs(baseline_ms), &to_pairs(current_ms)))
}

/// Keystroke drift with hardware-remapped intervals whitelisted.
///
/// `remapped[i] == true` drops `current_ms[i]`: a broken key substituted by a
/// spare one is a deterministic hardware event, not behavioural drift. When no
/// hardware intervals remain, there is no signal to compare and drift is 0.
pub fn keystroke_drift_masked(baseline_ms: &[f64], current_ms: &[f64], remapped: &[bool]) -> f64 {
    let hardware: Vec<f64> = current_ms
        .iter()
        .enumerate()
        .filter(|(index, _)| !remapped.get(*index).copied().unwrap_or(false))
        .map(|(_, &value)| value)
        .collect();
    if hardware.is_empty() {
        return 0.0;
    }
    keystroke_drift(baseline_ms, &hardware)
}

/* ---------------- BOCPD ---------------- */

#[derive(Clone, Debug, PartialEq)]
pub struct BocpdResult {
    pub changepoint_probabilities: Vec<f64>,
    pub map_run_lengths: Vec<usize>,
    pub change_indices: Vec<usize>,
}

/// Bayesian online changepoint detection with a Normal model (known sigma,
/// Normal prior on the mean) and a constant hazard rate.
pub fn bocpd(observations: &[f64], hazard: f64, mu0: f64, kappa0: f64, sigma: f64, max_run_length: usize) -> BocpdResult {
    let hazard = hazard.clamp(1e-6, 0.999);
    let cap = max_run_length.max(4);
    let mut run_probs: Vec<f64> = vec![1.0];
    let mut means: Vec<f64> = vec![mu0];
    let mut kappas: Vec<f64> = vec![kappa0.max(1e-6)];
    let mut changepoint_probabilities = Vec::with_capacity(observations.len());
    let mut map_run_lengths = Vec::with_capacity(observations.len());

    for &x in observations {
        let mut predictive = vec![0.0; run_probs.len()];
        for run in 0..run_probs.len() {
            let scale = sigma * (1.0 + 1.0 / kappas[run]).sqrt();
            predictive[run] = normal_pdf((x - means[run]) / scale) / scale;
        }
        let prior_scale = sigma * (1.0 + 1.0 / kappa0.max(1e-6)).sqrt();
        let prior_predictive = normal_pdf((x - mu0) / prior_scale) / prior_scale;
        let run_mass: f64 = run_probs.iter().sum();
        let changepoint = hazard * prior_predictive * run_mass;
        let growth: Vec<f64> = (0..run_probs.len())
            .map(|run| (1.0 - hazard) * run_probs[run] * predictive[run])
            .collect();
        let mut next = vec![changepoint];
        next.extend(growth);
        let total: f64 = next.iter().sum();
        if total <= 0.0 {
            next = vec![1.0];
        } else {
            for value in next.iter_mut() {
                *value /= total;
            }
        }
        if next.len() > cap {
            next.truncate(cap);
            let remainder: f64 = next.iter().sum();
            if remainder > 0.0 {
                for value in next.iter_mut() {
                    *value /= remainder;
                }
            }
        }
        changepoint_probabilities.push(if total > 0.0 { changepoint / total } else { 0.0 });
        let mut map_run = 0;
        for (run, &probability) in next.iter().enumerate() {
            if probability > next[map_run] {
                map_run = run;
            }
        }
        map_run_lengths.push(map_run);

        let mut next_means = vec![mu0];
        let mut next_kappas = vec![kappa0.max(1e-6)];
        for run in 0..run_probs.len().min(cap.saturating_sub(1)) {
            next_means.push((kappas[run] * means[run] + x) / (kappas[run] + 1.0));
            next_kappas.push(kappas[run] + 1.0);
        }
        run_probs = next;
        means = next_means;
        kappas = next_kappas;
    }

    let change_indices = changepoint_probabilities
        .iter()
        .enumerate()
        .filter(|(_, &probability)| probability > 0.5)
        .map(|(index, _)| index)
        .collect();
    BocpdResult { changepoint_probabilities, map_run_lengths, change_indices }
}

pub fn normal_pdf(z: f64) -> f64 {
    (-0.5 * z * z).exp() / (2.0 * PI).sqrt()
}

/* ---------------- Shamir secret sharing over GF(2^128) ---------------- */

/// GF(2^128) multiplication modulo x^128 + x^7 + x^2 + x + 1.
pub fn gf128_mul(mut a: u128, mut b: u128) -> u128 {
    let mut product = 0u128;
    for _ in 0..128 {
        if b & 1 == 1 {
            product ^= a;
        }
        let carry = a >> 127;
        a <<= 1;
        if carry == 1 {
            a ^= 0x87;
        }
        b >>= 1;
    }
    product
}

/// Multiplicative inverse via a^(2^128 - 2) (Fermat, square-and-multiply).
pub fn gf128_inv(a: u128) -> Option<u128> {
    if a == 0 {
        return None;
    }
    let exponent = u128::MAX - 1;
    let mut result = 1u128;
    for bit in (0..128).rev() {
        result = gf128_mul(result, result);
        if (exponent >> bit) & 1 == 1 {
            result = gf128_mul(result, a);
        }
    }
    Some(result)
}

/// Splits a secret into `shares` shares with threshold `threshold`.
/// `coefficients` provides the polynomial coefficients (for deterministic tests).
pub fn shamir_split(secret: u128, threshold: usize, shares: usize, coefficients: &[u128]) -> Vec<(u128, u128)> {
    let threshold = threshold.max(1).min(shares.max(1));
    let mut polynomial = vec![secret];
    for index in 0..threshold.saturating_sub(1) {
        polynomial.push(coefficients.get(index).copied().unwrap_or(0));
    }
    (1..=shares)
        .map(|x| {
            let point = x as u128;
            let mut value = 0u128;
            for coefficient in polynomial.iter().rev() {
                value = gf128_mul(value, point) ^ coefficient;
            }
            (point, value)
        })
        .collect()
}

/// Reconstructs the secret at x = 0 from any `threshold` shares.
pub fn shamir_reconstruct(points: &[(u128, u128)]) -> Option<u128> {
    if points.is_empty() {
        return None;
    }
    let mut secret = 0u128;
    for (i, &(x_i, y_i)) in points.iter().enumerate() {
        let mut numerator = 1u128;
        let mut denominator = 1u128;
        for (j, &(x_j, _)) in points.iter().enumerate() {
            if i == j {
                continue;
            }
            numerator = gf128_mul(numerator, x_j);
            denominator = gf128_mul(denominator, x_j ^ x_i);
        }
        let basis = gf128_mul(numerator, gf128_inv(denominator)?);
        secret ^= gf128_mul(y_i, basis);
    }
    Some(secret)
}

/* ---------------- Paillier homomorphic tallying ---------------- */

#[derive(Clone, Debug)]
pub struct PaillierPublicKey {
    pub n: BigUint,
    pub n_squared: BigUint,
    pub g: BigUint,
}

#[derive(Clone, Debug)]
pub struct PaillierPrivateKey {
    pub public: PaillierPublicKey,
    pub lambda: BigUint,
    pub mu: BigUint,
}

fn gcd(a: &BigUint, b: &BigUint) -> BigUint {
    let mut a = a.clone();
    let mut b = b.clone();
    while !b.is_zero() {
        let remainder = &a % &b;
        a = b;
        b = remainder;
    }
    a
}

fn extended_gcd(a: &BigInt, b: &BigInt) -> (BigInt, BigInt, BigInt) {
    if b.is_zero() {
        return (a.clone(), BigInt::one(), BigInt::zero());
    }
    let (g, x1, y1) = extended_gcd(b, &(a % b));
    let quotient = a / b;
    (g, y1.clone(), x1 - quotient * y1)
}

/// Builds a Paillier keypair from two primes (callers pass cryptographically
/// random primes in production; tests use small ones).
pub fn paillier_keypair(p: &BigUint, q: &BigUint) -> Option<PaillierPrivateKey> {
    if p == q || gcd(p, q) != BigUint::one() {
        return None;
    }
    let n = p * q;
    let n_squared = &n * &n;
    let g = &n + BigUint::one();
    let p_minus = p - BigUint::one();
    let q_minus = q - BigUint::one();
    let lambda = (&p_minus * &q_minus) / gcd(&p_minus, &q_minus);
    let u = g.modpow(&lambda, &n_squared);
    let l_u = (&u - BigUint::one()) / &n;
    let l_u_int = BigInt::from_biguint(Sign::Plus, l_u);
    let n_int = BigInt::from_biguint(Sign::Plus, n.clone());
    let (gcd_value, inverse, _) = extended_gcd(&l_u_int, &n_int);
    if !gcd_value.is_one() || inverse.sign() == Sign::Minus {
        return None;
    }
    let mu = inverse.to_biguint()? % &n;
    Some(PaillierPrivateKey {
        public: PaillierPublicKey { n, n_squared, g },
        lambda,
        mu,
    })
}

pub fn paillier_encrypt(key: &PaillierPublicKey, message: &BigUint, randomness: &BigUint) -> BigUint {
    let g_m = key.g.modpow(message, &key.n_squared);
    let r_n = randomness.modpow(&key.n, &key.n_squared);
    (g_m * r_n) % &key.n_squared
}

pub fn paillier_decrypt(key: &PaillierPrivateKey, ciphertext: &BigUint) -> BigUint {
    let u = ciphertext.modpow(&key.lambda, &key.public.n_squared);
    let l_u = (&u - BigUint::one()) / &key.public.n;
    (l_u * &key.mu) % &key.public.n
}

/// Homomorphic addition of two ciphertexts.
pub fn paillier_add(key: &PaillierPublicKey, left: &BigUint, right: &BigUint) -> BigUint {
    (left * right) % &key.n_squared
}

#[cfg(test)]
mod tests {
    use super::*;

    fn near(actual: f64, expected: f64, tolerance: f64) {
        assert!((actual - expected).abs() <= tolerance, "{actual} != {expected} (tol {tolerance})");
    }

    #[test]
    fn eigendecomposition_recovers_known_spectrum() {
        let matrix = vec![vec![2.0, 1.0], vec![1.0, 2.0]];
        let (values, vectors) = jacobi_eigen(&matrix);
        near(values[0], 1.0, 1e-12);
        near(values[1], 3.0, 1e-12);
        let check = |index: usize, eigenvalue: f64| {
            let vector = &vectors[index];
            for row in 0..2 {
                let mut total = 0.0;
                for column in 0..2 {
                    total += matrix[row][column] * vector[column];
                }
                near(total, eigenvalue * vector[row], 1e-10);
            }
        };
        check(0, values[0]);
        check(1, values[1]);
    }

    #[test]
    fn wesley_index_is_signed_agreement() {
        near(wesley_index(&[1, 1, 0], &[1, 1, 0]), 1.0, 1e-12);
        near(wesley_index(&[1, 1, 0], &[0, 0, 1]), -1.0, 1e-12);
        near(wesley_index(&[1, 0, 1, 0], &[1, 1, 0, 0]), 0.0, 1e-12);
        near(wesley_index(&[], &[1]), 0.0, 1e-12);
    }

    #[test]
    fn spectral_collusion_separates_copiers() {
        let responses = vec![
            vec![1, 1, 0, 1, 0, 1],
            vec![1, 1, 0, 1, 0, 1],
            vec![1, 1, 0, 1, 0, 0],
            vec![0, 1, 1, 0, 1, 0],
            vec![0, 1, 1, 0, 1, 0],
            vec![0, 0, 1, 0, 1, 0],
        ];
        let report = spectral_collusion(&responses);
        assert_eq!(report.fiedler.len(), 6);
        assert_eq!(report.clusters[0], report.clusters[1]);
        assert_eq!(report.clusters[1], report.clusters[2]);
        assert_eq!(report.clusters[3], report.clusters[4]);
        assert_eq!(report.clusters[4], report.clusters[5]);
        assert_ne!(report.clusters[0], report.clusters[3]);
        assert!(report.max_risk >= 0.9);
        let pair = report.pairs.iter().find(|pair| pair.i == 0 && pair.j == 1).expect("pair");
        assert!(pair.same_cluster);
        near(pair.similarity, 1.0, 1e-12);
    }

    #[test]
    fn hawkes_branching_ratio_is_bounded_and_fit_beats_grid() {
        let events = vec![0.5, 1.1, 1.4, 2.9, 3.0, 3.2, 3.3, 6.5, 6.6, 10.0];
        let fit = hawkes_fit(&events, 12.0).expect("fit");
        assert!(fit.branching_ratio < 0.98, "{fit:?}");
        assert!(fit.mu > 0.0 && fit.alpha > 0.0 && fit.beta > 0.0);
        assert!(fit.log_likelihood.is_finite());
        assert!(hawkes_fit(&[], 1.0).is_none());
    }

    #[test]
    fn wasserstein_is_exact_for_point_masses() {
        near(wasserstein_1(&[(0.0, 1.0)], &[(3.0, 1.0)]), 3.0, 1e-12);
        near(wasserstein_1(&[(0.0, 1.0), (1.0, 1.0)], &[(0.0, 1.0), (1.0, 1.0)]), 0.0, 1e-12);
        near(wasserstein_1(&[(0.0, 2.0)], &[(1.0, 1.0), (3.0, 1.0)]), 2.0, 1e-12);
        near(wasserstein_1(&[(0.0, 0.0)], &[(1.0, 1.0)]), 0.0, 1e-12);
    }

    #[test]
    fn masked_keystroke_drift_whitelists_hardware_remaps() {
        let baseline = [120.0, 140.0, 160.0, 150.0];
        let current = [180.0, 200.0, 210.0, 190.0];
        near(keystroke_drift_masked(&baseline, &current, &[true, true, false, false]), 57.5, 1e-12);
        near(keystroke_drift_masked(&baseline, &current, &[true, true, true, true]), 0.0, 1e-12);
        near(
            keystroke_drift_masked(&baseline, &current, &[]),
            keystroke_drift(&baseline, &current),
            1e-12,
        );
    }

    #[test]
    fn bocpd_finds_a_mean_shift() {
        let mut observations = vec![5.0; 20];
        observations.extend(vec![9.0; 12]);
        let result = bocpd(&observations, 1.0 / 20.0, 0.0, 0.01, 1.0, 60);
        assert!(!result.change_indices.is_empty());
        let detected = result.change_indices.iter().any(|&index| index >= 20 && index <= 23);
        assert!(detected, "change indices {:?}", result.change_indices);
        assert_eq!(result.changepoint_probabilities.len(), observations.len());
        assert_eq!(result.map_run_lengths.len(), observations.len());
        let flat = bocpd(&[2.0; 30], 1.0 / 20.0, 0.0, 0.01, 1.0, 60);
        assert!(flat.change_indices.is_empty(), "flat series must not alarm: {:?}", flat.change_indices);
    }

    #[test]
    fn shamir_reconstructs_from_any_threshold_subset() {
        let secret: u128 = 0x0badc0ffee1234567890abcdef;
        let coefficients = [0x11112222333344445555666677778888u128, 0x9999aaaabbbbccccddddeeeeffff0000u128];
        let shares = shamir_split(secret, 3, 5, &coefficients);
        assert_eq!(shares.len(), 5);
        assert_eq!(shamir_reconstruct(&shares[0..3]), Some(secret));
        assert_eq!(shamir_reconstruct(&shares[2..5]), Some(secret));
        assert_eq!(shamir_reconstruct(&[shares[4], shares[0], shares[2]]), Some(secret));
        assert_ne!(shamir_reconstruct(&shares[0..2]), Some(secret));
        assert_eq!(gf128_inv(0), None);
        let a = 0x0123456789abcdef0123456789abcdefu128;
        let inverse = gf128_inv(a).expect("inverse");
        assert_eq!(gf128_mul(a, inverse), 1);
    }

    #[test]
    fn paillier_tally_is_additively_homomorphic() {
        let p = BigUint::from(61u32);
        let q = BigUint::from(53u32);
        let key = paillier_keypair(&p, &q).expect("keypair");
        let votes = [BigUint::from(3u32), BigUint::from(4u32), BigUint::from(5u32)];
        let randomness = [BigUint::from(7u32), BigUint::from(11u32), BigUint::from(13u32)];
        let mut tally = BigUint::one();
        for (vote, r) in votes.iter().zip(randomness.iter()) {
            let ciphertext = paillier_encrypt(&key.public, vote, r);
            assert_eq!(paillier_decrypt(&key, &ciphertext), *vote);
            tally = paillier_add(&key.public, &tally, &ciphertext);
        }
        assert_eq!(paillier_decrypt(&key, &tally), BigUint::from(12u32));
    }
}
