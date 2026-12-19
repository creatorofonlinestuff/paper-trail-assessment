from __future__ import annotations

import math
import unittest

from ai_backend.assessment_models import (
    BktState,
    KnapsackItem,
    bkt_update,
    burrows_delta,
    build_tfidf,
    concept_coverage,
    cosine_similarity,
    distractor_efficiency,
    ebbinghaus_retention,
    optimize_paper_balance,
    schedule_next_review,
    sentence_length_burstiness,
    shannon_entropy,
    stylometric_drift_advisory,
    update_memory_stability,
)


class StylometryTest(unittest.TestCase):
    def test_burrows_delta_is_zero_for_identical_profiles(self):
        means = [1, 2, 3]
        sds = [1, 1, 1]
        self.assertEqual(burrows_delta([1, 2, 3], [1, 2, 3], means, sds), 0)
        self.assertGreater(burrows_delta([1, 5, 3], [1, 2, 3], means, sds), 0)

    def test_drift_advisory_stays_non_accusatory(self):
        self.assertFalse(stylometric_drift_advisory(1)["drift"])
        self.assertTrue(stylometric_drift_advisory(3)["drift"])
        self.assertIn("advisory", stylometric_drift_advisory(3)["note"].lower())
        self.assertIn("not an accusation", stylometric_drift_advisory(3)["note"].lower())

    def test_shannon_entropy(self):
        self.assertEqual(shannon_entropy(["a", "a", "b", "b"]), 1)
        self.assertEqual(shannon_entropy(["a", "b", "c", "d"]), 2)
        self.assertEqual(shannon_entropy([]), 0)

    def test_sentence_burstiness(self):
        self.assertEqual(sentence_length_burstiness([10, 10, 10]), -1)
        bursty = sentence_length_burstiness([1, 2, 3, 4, 100])
        self.assertGreater(bursty, 0)
        self.assertLessEqual(bursty, 1)
        self.assertGreaterEqual(sentence_length_burstiness([1, 2]), -1)


class BktTest(unittest.TestCase):
    def test_correct_answers_raise_mastery(self):
        state = BktState(p_known=0.5, p_slip=0.1, p_guess=0.2, p_learn=0.15)
        correct = bkt_update(state, True)
        incorrect = bkt_update(state, False)
        self.assertGreater(correct.p_known, state.p_known)
        self.assertLess(incorrect.p_known, correct.p_known)
        self.assertLessEqual(correct.p_known, 1)
        self.assertGreaterEqual(incorrect.p_known, 0)
        self.assertEqual(correct.needs_practice, correct.p_known < 0.85)
        self.assertGreater(correct.p_correct, 0)
        self.assertLess(correct.p_correct, 1)


class TfIdfTest(unittest.TestCase):
    def test_cosine_and_concept_coverage(self):
        model = build_tfidf(
            [
                ["osmosis", "water", "membrane"],
                ["osmosis", "gradient", "water"],
                ["photosynthesis", "chloroplast", "light"],
                ["respiration", "mitochondria", "energy"],
            ]
        )
        self.assertEqual(cosine_similarity(model.document_vectors[0], model.document_vectors[0]), 1)
        self.assertGreater(cosine_similarity(model.document_vectors[0], model.document_vectors[1]), 0)

        coverage = concept_coverage(
            "Water moves by osmosis across the membrane.",
            [
                {"id": "premise", "terms": ["osmosis"]},
                {"id": "mechanism", "terms": ["membrane", "gradient"]},
                {"id": "conclusion", "terms": ["equilibrium"]},
            ],
        )
        self.assertEqual(coverage["covered"], ["premise", "mechanism"])
        self.assertEqual(coverage["missing"], ["conclusion"])
        self.assertGreater(coverage["coverage"], 0.6)
        self.assertLess(coverage["coverage"], 0.7)


class ForgettingCurveTest(unittest.TestCase):
    def test_retention_decays_and_reviews_fire_at_threshold(self):
        self.assertLess(ebbinghaus_retention(5, 10), ebbinghaus_retention(1, 10))
        self.assertAlmostEqual(ebbinghaus_retention(10 * math.log(1 / 0.8), 10), 0.8, places=3)
        self.assertEqual(ebbinghaus_retention(1, 0), 0)

        good = update_memory_stability(10, 1, 0.8)
        poor = update_memory_stability(10, 0.2, 0.8)
        self.assertGreater(good, 10)
        self.assertGreater(good, poor)

        now = 1_700_000_000_000
        self.assertGreater(schedule_next_review(now, 10), now)
        self.assertEqual(schedule_next_review(now, 0), now)


class DistractorTest(unittest.TestCase):
    def test_uniform_choices_beat_one_dominant_trap(self):
        uniform = distractor_efficiency(20, {"A": 10, "B": 10, "C": 10})
        dominant = distractor_efficiency(20, {"A": 55, "B": 2, "C": 1})
        self.assertGreater(uniform.efficiency, dominant.efficiency)
        self.assertLessEqual(uniform.efficiency, 1)
        self.assertGreaterEqual(uniform.efficiency, 0)
        self.assertTrue(any(flag.startswith("a_distractor_outpulls_the_key") for flag in dominant.flags))
        implausible = distractor_efficiency(50, {"A": 45, "B": 1})
        self.assertTrue(any("implausible_distractor:B" in flag for flag in implausible.flags))


class KnapsackTest(unittest.TestCase):
    def test_respects_time_and_topic_caps_and_reports_unmet_targets(self):
        items = [
            KnapsackItem(id="q1", information=3, marks=5, minutes=8, topic="algebra"),
            KnapsackItem(id="q2", information=5, marks=6, minutes=6, topic="algebra"),
            KnapsackItem(id="q3", information=4, marks=4, minutes=5, topic="geometry"),
            KnapsackItem(id="q4", information=2, marks=8, minutes=2, topic="geometry"),
        ]
        result = optimize_paper_balance(
            items,
            max_minutes=14,
            total_marks_target=10,
            topic_bounds={"algebra": {"max": 1}, "geometry": {"max": 1}},
        )
        self.assertLessEqual(result.total_minutes, 14)
        self.assertLessEqual(result.topic_counts.get("algebra", 0), 1)
        self.assertLessEqual(result.topic_counts.get("geometry", 0), 1)
        self.assertIn("q4", result.selected)
        self.assertGreater(len(result.unmet), 0)


if __name__ == "__main__":
    unittest.main()
