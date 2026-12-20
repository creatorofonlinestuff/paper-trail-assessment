"""Parity tests for the learning-science models.

The same constants are asserted by the TypeScript mirror in
src/lib/psychometrics/learningScience.test.ts, so the Python service and the
local fallback can never drift apart.
"""

from __future__ import annotations

import unittest

from ai_backend.assessment_models import (
    AssemblyConstraints,
    AssemblyItem,
    ContinuousBktState,
    FacetRecord,
    continuous_bkt_update,
    gltr_profile,
    mfrm_calibrate,
    simulated_annealing_assemble,
    stylometric_fingerprint,
    zipf_mandelbrot_fit,
)

RECORDS = [
    FacetRecord("s1", "t1", "r1", 1),
    FacetRecord("s1", "t2", "r2", 0),
    FacetRecord("s1", "t3", "r3", 1),
    FacetRecord("s2", "t1", "r2", 1),
    FacetRecord("s2", "t2", "r3", 1),
    FacetRecord("s2", "t3", "r1", 0),
    FacetRecord("s3", "t1", "r3", 0),
    FacetRecord("s3", "t2", "r1", 1),
    FacetRecord("s3", "t3", "r2", 1),
    FacetRecord("s4", "t1", "r1", 1),
    FacetRecord("s4", "t2", "r2", 1),
    FacetRecord("s4", "t3", "r3", 0),
]

REFERENCE = {"the": 50, "of": 40, "and": 30, "water": 12, "cell": 10, "osmosis": 4, "membrane": 2, "gradient": 1}
TOKENS = "the water cell and the osmosis membrane of the cell gradient and water".split()

ASSEMBLY_ITEMS = [
    AssemblyItem(f"i{i}", float((i % 4) + 1), 0.2 + i * 0.05, 5.0 + i, ["algebra", "geometry", "stats"][i % 3])
    for i in range(1, 13)
]
ASSEMBLY_CONSTRAINTS = AssemblyConstraints(
    item_count=6,
    target_marks=15,
    target_difficulty=0.55,
    max_minutes=70,
    required_strands={"algebra": 2, "geometry": 2},
    weights={"marks": 1, "difficulty": 2, "time": 1, "coverage": 3},
)


class ContinuousBktTest(unittest.TestCase):
    def test_forgetting_ode_and_bayes_update(self):
        correct = continuous_bkt_update(ContinuousBktState(0.5, 0.1, 0.2, 0.1), True, 12)
        self.assertAlmostEqual(correct.retention, 0.816497, places=9)
        self.assertAlmostEqual(correct.p_known_after_decay, 0.408248, places=9)
        self.assertAlmostEqual(correct.p_correct, 0.485774, places=9)
        self.assertAlmostEqual(correct.p_known_after_observation, 0.756367, places=9)
        self.assertAlmostEqual(correct.p_known_next, 0.780731, places=9)
        self.assertFalse(correct.needs_practice)

        wrong = continuous_bkt_update(ContinuousBktState(0.5, 0.1, 0.2, 0.1), False, 120)
        self.assertAlmostEqual(wrong.retention, 0.408248, places=9)
        self.assertAlmostEqual(wrong.p_known_after_decay, 0.204124, places=9)
        self.assertAlmostEqual(wrong.p_correct, 0.342887, places=9)
        self.assertAlmostEqual(wrong.p_known_after_observation, 0.031064, places=9)
        self.assertAlmostEqual(wrong.p_known_next, 0.127957, places=9)
        self.assertTrue(wrong.needs_practice)


class MfrmTest(unittest.TestCase):
    def test_calibration_parity_and_monotone_severity(self):
        result = mfrm_calibrate(RECORDS)
        self.assertEqual(
            result.abilities, {"s1": 0.382183, "s2": 0.349013, "s3": 0.349013, "s4": 0.382183}
        )
        self.assertEqual(result.difficulties, {"t1": -0.62828, "t2": -0.62828, "t3": 0.159766})
        self.assertEqual(result.severities, {"r1": -0.307119, "r2": -0.307119, "r3": 0.614238})
        self.assertAlmostEqual(result.log_likelihood, -7.046997, places=9)
        self.assertEqual(result.iterations, 25)
        self.assertEqual(result.rater_fit["r1"]["outfit"], 0.6138)
        self.assertEqual(result.rater_fit["r2"]["infit"], 1.1609)

    def test_empty_input_is_safe(self):
        result = mfrm_calibrate([])
        self.assertEqual(result.severities, {})
        self.assertTrue(result.converged)


class StylometricsTest(unittest.TestCase):
    def test_zipf_mandelbrot_parity(self):
        fit = zipf_mandelbrot_fit([40, 21, 13, 9, 7, 5, 4, 3, 2, 2, 1, 1])
        self.assertAlmostEqual(fit["s"], 4.349195, places=9)
        self.assertAlmostEqual(fit["q"], 7.65, places=9)
        self.assertAlmostEqual(fit["c"], 426785.480317, places=9)
        self.assertAlmostEqual(fit["r_squared"], 0.989296, places=9)
        self.assertEqual(zipf_mandelbrot_fit([]), {"s": 0.0, "q": 0.0, "c": 0.0, "r_squared": 0.0})

    def test_gltr_decile_profile_parity(self):
        profile = gltr_profile(TOKENS, REFERENCE)
        self.assertEqual(profile["buckets"], [3, 0, 0, 1, 0, 2, 2, 2, 2, 1])
        self.assertAlmostEqual(profile["mean_bucket"], 4.923077, places=9)
        self.assertEqual(profile["tokens"], 13)
        self.assertLess(abs(sum(profile["fractions"]) - 1.0), 1e-3)

    def test_stylometric_fingerprint_parity(self):
        fingerprint = stylometric_fingerprint(TOKENS, REFERENCE)
        self.assertAlmostEqual(fingerprint["type_token_ratio"], 0.615385, places=9)
        self.assertAlmostEqual(fingerprint["hapax_fraction"], 0.5, places=9)
        self.assertAlmostEqual(fingerprint["entropy"], 2.8731, places=9)
        self.assertAlmostEqual(fingerprint["zipf_mandelbrot"]["s"], 1.097938, places=9)


class SimulatedAnnealingAssemblyTest(unittest.TestCase):
    def test_deterministic_selection_parity(self):
        result = simulated_annealing_assemble(ASSEMBLY_ITEMS, ASSEMBLY_CONSTRAINTS, seed=42, iterations=200, trace_every=25)
        self.assertEqual(result.selected, ["i1", "i10", "i11", "i4", "i6", "i9"])
        self.assertAlmostEqual(result.energy, 0.000343, places=9)
        self.assertEqual(result.accepted, 106)
        expected_trace = [0.034583, 0.019753, 0.040816, 0.024583, 0.003472, 0.019753, 0.006352, 0.003472]
        for actual, expected in zip(result.trace, expected_trace):
            self.assertAlmostEqual(actual, expected, places=9)

    def test_same_seed_same_result(self):
        first = simulated_annealing_assemble(ASSEMBLY_ITEMS, ASSEMBLY_CONSTRAINTS, seed=7, iterations=120)
        second = simulated_annealing_assemble(ASSEMBLY_ITEMS, ASSEMBLY_CONSTRAINTS, seed=7, iterations=120)
        self.assertEqual((first.selected, first.energy, first.accepted), (second.selected, second.energy, second.accepted))
        different = simulated_annealing_assemble(ASSEMBLY_ITEMS, ASSEMBLY_CONSTRAINTS, seed=8, iterations=120)
        self.assertNotEqual(first.selected, different.selected)


if __name__ == "__main__":
    unittest.main()
