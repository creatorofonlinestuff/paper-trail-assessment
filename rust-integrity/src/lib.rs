//! Exam integrity primitives compiled to WebAssembly (with a native test path).
//!
//! - rolling SHA-256 hash chains over answer snapshots (tamper evidence)
//! - paste-burst and typing-cadence anomaly scoring (runs locally, no server CPU)

use sha2::{Digest, Sha256};

pub mod advanced;

pub const GENESIS_HASH: [u8; 32] = [0u8; 32];

/// One link of the chain: SHA-256(previous_state || snapshot).
pub fn chain_step(previous: &[u8; 32], snapshot: &[u8]) -> [u8; 32] {
    let mut hasher = Sha256::new();
    hasher.update(previous);
    hasher.update(snapshot);
    hasher.finalize().into()
}

pub fn to_hex(bytes: &[u8]) -> String {
    let mut out = String::with_capacity(bytes.len() * 2);
    for byte in bytes {
        out.push_str(&format!("{:02x}", byte));
    }
    out
}

/// Builds the full tamper-evident chain, one hex digest per snapshot.
pub fn build_chain(snapshots: &[Vec<u8>]) -> Vec<String> {
    let mut previous = GENESIS_HASH;
    let mut chain = Vec::with_capacity(snapshots.len());
    for snapshot in snapshots {
        previous = chain_step(&previous, snapshot);
        chain.push(to_hex(&previous));
    }
    chain
}

/// Recomputes the chain and compares it with the expected digests.
pub fn verify_chain(snapshots: &[Vec<u8>], expected: &[String]) -> bool {
    if snapshots.len() != expected.len() {
        return false;
    }
    build_chain(snapshots) == expected
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct KeystrokeSample {
    pub added_chars: u32,
    pub removed_chars: u32,
    pub elapsed_ms: u32,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct AnomalyReport {
    pub score: f64,
    pub paste_burst: bool,
    pub cadence_anomaly: bool,
    pub burst_ratio: f64,
    pub chars_per_second: f64,
}

/// Deterministic anomaly score (0-100).
///
/// A "paste burst" is a large insert in a tiny time window. Cadence anomaly is
/// a high coefficient of variation between inter-keystroke speeds.
pub fn score_anomaly(samples: &[KeystrokeSample]) -> AnomalyReport {
    let total_added: u64 = samples.iter().map(|s| s.added_chars as u64).sum();
    let total_ms: u64 = samples.iter().map(|s| s.elapsed_ms as u64).sum();
    if total_added == 0 {
        return AnomalyReport { score: 0.0, paste_burst: false, cadence_anomaly: false, burst_ratio: 0.0, chars_per_second: 0.0 };
    }
    let burst_chars: u64 = samples
        .iter()
        .filter(|s| s.added_chars >= 60 && s.elapsed_ms <= 250)
        .map(|s| s.added_chars as u64)
        .sum();
    let burst_ratio = burst_chars as f64 / total_added as f64;
    let paste_burst = burst_chars > 0;

    let speeds: Vec<f64> = samples
        .iter()
        .filter(|s| s.elapsed_ms > 50 && s.added_chars > 0)
        .map(|s| s.added_chars as f64 / (s.elapsed_ms as f64 / 1000.0))
        .collect();
    let cadence_anomaly = speeds.len() >= 4 && coefficient_of_variation(&speeds) > 1.8;
    let cadence_component = if speeds.len() >= 4 { (coefficient_of_variation(&speeds) * 10.0).min(30.0) } else { 0.0 };

    let score = ((burst_ratio * 100.0).min(70.0) + cadence_component).min(100.0);
    AnomalyReport {
        score: (score * 10.0).round() / 10.0,
        paste_burst,
        cadence_anomaly,
        burst_ratio: (burst_ratio * 1000.0).round() / 1000.0,
        chars_per_second: ((total_added as f64) / (total_ms.max(1) as f64 / 1000.0) * 100.0).round() / 100.0,
    }
}

fn coefficient_of_variation(values: &[f64]) -> f64 {
    if values.is_empty() {
        return 0.0;
    }
    let mean = values.iter().sum::<f64>() / values.len() as f64;
    if mean <= f64::EPSILON {
        return 0.0;
    }
    let variance = values.iter().map(|v| (v - mean).powi(2)).sum::<f64>() / values.len() as f64;
    variance.sqrt() / mean
}

/// Mahalanobis distance over a precomputed inverse covariance matrix.
///
/// Mirrors `mahalanobisDistance` in
/// `src/lib/psychometrics/assessmentModels.ts`: the TypeScript engine remains
/// the local fallback and this is the native/Wasm path.
pub fn mahalanobis_distance(x: &[f64], mu: &[f64], inverse_covariance: &[Vec<f64>]) -> f64 {
    let diff: Vec<f64> = x
        .iter()
        .enumerate()
        .map(|(index, value)| value - mu.get(index).copied().unwrap_or(0.0))
        .collect();
    let mut quadratic = 0.0;
    for row in 0..diff.len() {
        for column in 0..diff.len() {
            let covariance = inverse_covariance
                .get(row)
                .and_then(|values| values.get(column))
                .copied()
                .unwrap_or(0.0);
            quadratic += diff[row] * covariance * diff[column];
        }
    }
    (quadratic.max(0.0).sqrt() * 10_000.0).round() / 10_000.0
}

/// Inverts a 2x2 covariance [[a,b],[b,d]]; `None` when singular.
pub fn invert_2x2_covariance(a: f64, b: f64, d: f64) -> Option<[[f64; 2]; 2]> {
    let determinant = a * d - b * b;
    if determinant.abs() < 1e-12 {
        return None;
    }
    Some([
        [d / determinant, -b / determinant],
        [-b / determinant, a / determinant],
    ])
}

fn sha256_hex(text: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(text.as_bytes());
    to_hex(&hasher.finalize())
}

/// Merkle root over revision hashes, byte-identical to the TypeScript engine.
///
/// Leaves are hashed as `leaf:<value>` and pairs as `node:<left>:<right>`;
/// an odd node is paired with itself, and the empty tree is SHA-256("").
pub fn merkle_root(leaves: &[String]) -> String {
    if leaves.is_empty() {
        return sha256_hex("");
    }
    let mut level: Vec<String> = leaves.iter().map(|leaf| sha256_hex(&format!("leaf:{}", leaf))).collect();
    while level.len() > 1 {
        let mut next = Vec::with_capacity((level.len() + 1) / 2);
        let mut index = 0;
        while index < level.len() {
            let left = &level[index];
            let right = level.get(index + 1).unwrap_or(left);
            next.push(sha256_hex(&format!("node:{}:{}", left, right)));
            index += 2;
        }
        level = next;
    }
    level.remove(0)
}

#[cfg(feature = "wasm")]
mod wasm {
    use wasm_bindgen::prelude::*;
    use super::*;

    #[wasm_bindgen]
    pub fn build_chain_js(snapshots: Vec<String>) -> Vec<String> {
        let bytes: Vec<Vec<u8>> = snapshots.into_iter().map(|s| s.into_bytes()).collect();
        build_chain(&bytes)
    }

    #[wasm_bindgen]
    pub fn verify_chain_js(snapshots: Vec<String>, expected: Vec<String>) -> bool {
        let bytes: Vec<Vec<u8>> = snapshots.into_iter().map(|s| s.into_bytes()).collect();
        verify_chain(&bytes, &expected)
    }

    #[wasm_bindgen]
    pub fn score_anomaly_js(added: Vec<u32>, removed: Vec<u32>, elapsed: Vec<u32>) -> f64 {
        let samples: Vec<KeystrokeSample> = added
            .iter()
            .enumerate()
            .map(|(index, &added_chars)| KeystrokeSample {
                added_chars,
                removed_chars: *removed.get(index).unwrap_or(&0),
                elapsed_ms: *elapsed.get(index).unwrap_or(&0),
            })
            .collect();
        score_anomaly(&samples).score
    }

    #[wasm_bindgen]
    pub fn spectral_fiedler_js(responses: Vec<u8>, students: usize, items: usize) -> Vec<f64> {
        if students == 0 || items == 0 || responses.len() < students * items {
            return Vec::new();
        }
        let rows: Vec<Vec<u8>> = (0..students)
            .map(|student| responses[student * items..(student + 1) * items].to_vec())
            .collect();
        crate::advanced::spectral_collusion(&rows).fiedler
    }

    #[wasm_bindgen]
    pub fn hawkes_fit_js(events: Vec<f64>, t_end: f64) -> Vec<f64> {
        match crate::advanced::hawkes_fit(&events, t_end) {
            Some(fit) => vec![fit.mu, fit.alpha, fit.beta, fit.branching_ratio, fit.log_likelihood],
            None => Vec::new(),
        }
    }

    #[wasm_bindgen]
    pub fn wasserstein_1_js(x_values: Vec<f64>, x_weights: Vec<f64>, y_values: Vec<f64>, y_weights: Vec<f64>) -> f64 {
        let to_pairs = |values: &[f64], weights: &[f64]| -> Vec<(f64, f64)> {
            values
                .iter()
                .enumerate()
                .map(|(index, &value)| (value, weights.get(index).copied().unwrap_or(1.0)))
                .collect()
        };
        crate::advanced::wasserstein_1(&to_pairs(&x_values, &x_weights), &to_pairs(&y_values, &y_weights))
    }

    #[wasm_bindgen]
    pub fn bocpd_js(observations: Vec<f64>, hazard: f64, mu0: f64, kappa0: f64, sigma: f64, max_run_length: usize) -> Vec<f64> {
        crate::advanced::bocpd(&observations, hazard, mu0, kappa0, sigma, max_run_length).changepoint_probabilities
    }

    #[wasm_bindgen]
    pub fn gf128_mul_js(a_hex: String, b_hex: String) -> String {
        let a = u128::from_str_radix(a_hex.trim_start_matches("0x"), 16).unwrap_or(0);
        let b = u128::from_str_radix(b_hex.trim_start_matches("0x"), 16).unwrap_or(0);
        format!("{:032x}", crate::advanced::gf128_mul(a, b))
    }

    #[wasm_bindgen]
    pub fn shamir_split_js(secret_hex: String, threshold: usize, shares: usize, coefficient_hex: Vec<String>) -> Vec<String> {
        let secret = u128::from_str_radix(secret_hex.trim_start_matches("0x"), 16).unwrap_or(0);
        let coefficients: Vec<u128> = coefficient_hex
            .iter()
            .map(|value| u128::from_str_radix(value.trim_start_matches("0x"), 16).unwrap_or(0))
            .collect();
        crate::advanced::shamir_split(secret, threshold, shares, &coefficients)
            .into_iter()
            .map(|(x, y)| format!("{:x}:{:032x}", x, y))
            .collect()
    }

    #[wasm_bindgen]
    pub fn shamir_reconstruct_js(points: Vec<String>) -> String {
        let parsed: Vec<(u128, u128)> = points
            .iter()
            .filter_map(|point| {
                let (x, y) = point.split_once(':')?;
                Some((u128::from_str_radix(x, 16).ok()?, u128::from_str_radix(y, 16).ok()?))
            })
            .collect();
        match crate::advanced::shamir_reconstruct(&parsed) {
            Some(secret) => format!("{:032x}", secret),
            None => String::new(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn snapshots() -> Vec<Vec<u8>> {
        vec![b"Q1: osmosis".to_vec(), b"Q1: osmosis moves water".to_vec(), b"Q2: active transport".to_vec()]
    }

    #[test]
    fn chain_is_deterministic_and_verifiable() {
        let chain = build_chain(&snapshots());
        assert_eq!(chain.len(), 3);
        assert_eq!(chain, build_chain(&snapshots()));
        assert!(verify_chain(&snapshots(), &chain));
        assert_eq!(chain[0], "c0e32d230c0e78721a778e50ff363984a8fc9d367e215b068ab9cf042d6b6145");
    }

    #[test]
    fn tampering_breaks_verification() {
        let mut chain = build_chain(&snapshots());
        let mut altered = snapshots();
        altered[1] = b"Q1: osmosis is fake".to_vec();
        assert!(!verify_chain(&altered, &chain));
        chain.push("extra".to_string());
        assert!(!verify_chain(&snapshots(), &chain));
    }

    #[test]
    fn paste_bursts_score_high() {
        let pasted = vec![
            KeystrokeSample { added_chars: 4, removed_chars: 0, elapsed_ms: 900 },
            KeystrokeSample { added_chars: 800, removed_chars: 0, elapsed_ms: 120 },
        ];
        let report = score_anomaly(&pasted);
        assert!(report.paste_burst);
        assert!(report.score >= 60.0, "{:?}", report);
        assert!(report.burst_ratio > 0.9);
    }

    #[test]
    fn natural_typing_scores_low_and_empty_is_safe() {
        let typed: Vec<KeystrokeSample> = (0..12)
            .map(|index| KeystrokeSample { added_chars: 1, removed_chars: 0, elapsed_ms: 180 + (index % 3) * 20 })
            .collect();
        let report = score_anomaly(&typed);
        assert!(!report.paste_burst);
        assert!(report.score < 30.0, "{:?}", report);
        assert_eq!(score_anomaly(&[]).score, 0.0);
    }

    #[test]
    fn erratic_cadence_is_flagged() {
        let erratic = vec![
            KeystrokeSample { added_chars: 1, removed_chars: 0, elapsed_ms: 1000 },
            KeystrokeSample { added_chars: 1, removed_chars: 0, elapsed_ms: 1000 },
            KeystrokeSample { added_chars: 1, removed_chars: 0, elapsed_ms: 1000 },
            KeystrokeSample { added_chars: 1, removed_chars: 0, elapsed_ms: 1000 },
            KeystrokeSample { added_chars: 30, removed_chars: 0, elapsed_ms: 100 },
        ];
        assert!(score_anomaly(&erratic).cadence_anomaly);
    }

    #[test]
    fn mahalanobis_matches_euclidean_under_identity_covariance() {
        let identity = vec![vec![1.0, 0.0], vec![0.0, 1.0]];
        assert!((mahalanobis_distance(&[3.0, 4.0], &[0.0, 0.0], &identity) - 5.0).abs() < 1e-6);
        assert_eq!(mahalanobis_distance(&[2.0, 2.0], &[2.0, 2.0], &identity), 0.0);
        let inverse = invert_2x2_covariance(4.0, 1.0, 3.0).expect("non-singular");
        let matrix: Vec<Vec<f64>> = inverse.iter().map(|row| row.to_vec()).collect();
        assert!(mahalanobis_distance(&[1.0, 1.0], &[0.0, 0.0], &matrix) > 0.0);
        assert!(invert_2x2_covariance(1.0, 1.0, 1.0).is_none());
    }

    #[test]
    fn merkle_root_is_deterministic_order_sensitive_and_tamper_evident() {
        assert_eq!(merkle_root(&[]), "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
        let leaves = vec!["rev1".to_string(), "rev2".to_string(), "rev3".to_string()];
        let first = merkle_root(&leaves);
        assert_eq!(first, merkle_root(&leaves));
        assert_ne!(
            first,
            merkle_root(&["rev2".to_string(), "rev1".to_string(), "rev3".to_string()])
        );
        assert_ne!(
            first,
            merkle_root(&["rev1".to_string(), "rev2".to_string(), "rev3-edited".to_string()])
        );
        assert_ne!(merkle_root(&["a".to_string()]), merkle_root(&["b".to_string()]));
    }
}
