from __future__ import annotations

import unittest

from ai_backend.best_fit import Band, EvidencePoint, best_fit, map_score_to_band, parse_bands, parse_points

BANDS = [
    {"id": "b1", "label": "Limited", "minPct": 0, "maxPct": 34},
    {"id": "b2", "label": "Adequate", "minPct": 35, "maxPct": 59},
    {"id": "b3", "label": "Substantial", "minPct": 60, "maxPct": 82},
    {"id": "b4", "label": "Excellent", "minPct": 83, "maxPct": 100},
]


def point(node: str, score: float, timestamp: int = 0) -> EvidencePoint:
    return EvidencePoint(node_id=node, normalized_score=score, timestamp_ms=timestamp)


class BestFitTest(unittest.TestCase):
    def test_parse_bands_sorts_clamps_and_skips_invalid(self):
        bands = parse_bands(
            [
                {"id": "high", "label": "High", "minPct": 90, "maxPct": 250},
                {"id": "low", "label": "Low", "minPct": -10, "maxPct": 40},
                {"id": "bad", "label": "Bad", "minPct": 80, "maxPct": 20},
                "not a band",
            ]
        )
        self.assertEqual([band.id for band in bands], ["low", "high"])
        self.assertEqual(bands[0].min_pct, 0)
        self.assertEqual(bands[1].max_pct, 100)

    def test_parse_points_clamps_sorts_and_skips_invalid(self):
        points = parse_points(
            [
                {"nodeId": "b", "normalizedScore": 1.7, "timestampMs": 20},
                {"nodeId": "a", "normalizedScore": -1, "timestampMs": 10},
                {"nodeId": "c", "normalizedScore": "nope"},
                {"nodeId": "d"},
            ]
        )
        self.assertEqual([p.node_id for p in points], ["a", "b"])
        self.assertEqual(points[0].normalized_score, 0.0)
        self.assertEqual(points[1].normalized_score, 1.0)

    def test_consistent_recent_evidence_selects_the_supported_band(self):
        points = [point("A", 0.30, 1), point("A", 0.68, 2), point("A", 0.72, 3), point("A", 0.70, 4)]
        result = best_fit(points, parse_bands(BANDS), window=3, min_evidence=2, consistency_ratio=0.6)
        self.assertEqual(result.band.id, "b3")
        self.assertAlmostEqual(result.proficiency, 0.71, places=2)
        self.assertTrue(result.passed_evidence_sufficiency)
        self.assertGreaterEqual(result.consistency, 0.99)
        self.assertIn("supported by 3/3", result.diagnostics[0])

    def test_insufficient_evidence_is_flagged_but_still_explained(self):
        result = best_fit([point("A", 0.5)], parse_bands(BANDS), min_evidence=3)
        self.assertFalse(result.passed_evidence_sufficiency)
        self.assertTrue(any("Insufficient" in line for line in result.diagnostics))

    def test_missing_expected_nodes_blocks_sufficiency(self):
        points = [point("A", 0.7), point("A", 0.75), point("A", 0.8)]
        result = best_fit(points, parse_bands(BANDS), expected_nodes=3)
        self.assertFalse(result.passed_evidence_sufficiency)
        self.assertTrue(any("Waiting on evidence" in line for line in result.diagnostics))

    def test_without_bands_it_falls_back_to_the_recent_median(self):
        result = best_fit([point("A", 0.2), point("A", 0.6), point("A", 0.9)], [], window=3)
        self.assertEqual(result.proficiency, 0.6)
        self.assertTrue(any("median" in line for line in result.diagnostics))

    def test_empty_evidence_returns_null(self):
        result = best_fit([])
        self.assertIsNone(result.proficiency)
        self.assertEqual(result.diagnostics, ["No telemetry recorded"])

    def test_map_score_to_band_handles_boundaries(self):
        bands = parse_bands(BANDS)
        self.assertEqual(map_score_to_band(0.0, bands).id, "b1")
        self.assertEqual(map_score_to_band(0.7, bands).id, "b3")
        self.assertEqual(map_score_to_band(1.0, bands).id, "b4")
        self.assertEqual(map_score_to_band(1.5, bands).id, "b4")
        self.assertIsNone(map_score_to_band(0.5, []))


if __name__ == "__main__":
    unittest.main()
