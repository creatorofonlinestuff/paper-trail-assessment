//! Exam integrity primitives compiled to WebAssembly (with a native test path).
//!
//! - rolling SHA-256 hash chains over answer snapshots (tamper evidence)
//! - paste-burst and typing-cadence anomaly scoring (runs locally, no server CPU)

use sha2::{Digest, Sha256};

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
}
