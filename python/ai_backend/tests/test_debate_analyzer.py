from __future__ import annotations

import unittest

from ai_backend.debate_analyzer import (
    analyze_debate_payload,
    detect_fallacies,
    extract_clash_points,
    normalize_arguments,
    score_argument_graph,
)


class FallacyDetectionTest(unittest.TestCase):
    def test_detects_multiple_fallacies_with_positions(self):
        text = "Either we ban it or everything fails. Everyone knows that. You're biased."
        hits = detect_fallacies(text)
        types = {hit.type for hit in hits}
        self.assertIn("false_dichotomy", types)
        self.assertIn("hasty_generalization", types)
        self.assertIn("ad_hominem", types)
        for hit in hits:
            self.assertGreaterEqual(hit.start, 0)
            self.assertLessEqual(hit.start, hit.end)
            self.assertTrue(hit.quote)
            self.assertTrue(hit.explanation)

    def test_clean_text_and_garbage_are_safe(self):
        self.assertEqual(detect_fallacies("The study found a 12% reduction in errors."), [])
        self.assertEqual(detect_fallacies(None), [])


class NormalizeArgumentsTest(unittest.TestCase):
    def test_normalizes_and_drops_invalid_items(self):
        arguments = normalize_arguments(
            [
                {"id": "a1", "side": "opposition", "kind": "rebuttal", "text": "Their case fails.", "targets": ["a0"]},
                {"id": "a2", "side": "weird", "kind": "nonsense", "text": "A claim with enough words to count."},
                {"id": "a3", "text": "   "},
                "not an argument",
            ]
        )
        self.assertEqual(len(arguments), 2)
        self.assertEqual(arguments[0]["side"], "opposition")
        self.assertEqual(arguments[0]["kind"], "rebuttal")
        self.assertEqual(arguments[1]["side"], "proposition")
        self.assertEqual(arguments[1]["kind"], "claim")

    def test_caps_argument_count(self):
        raw = [{"id": f"a{index}", "text": f"argument {index}"} for index in range(200)]
        self.assertEqual(len(normalize_arguments(raw)), 120)
        self.assertEqual(normalize_arguments(None), [])


class ClashExtractionTest(unittest.TestCase):
    def test_claims_are_answered_or_dropped(self):
        arguments = normalize_arguments(
            [
                {"id": "c1", "side": "proposition", "kind": "claim", "text": "Regulation protects students."},
                {"id": "c2", "side": "proposition", "kind": "claim", "text": "Regulation improves trust."},
                {"id": "r1", "side": "opposition", "kind": "rebuttal", "text": "Agencies move slowly.", "targets": ["c1"]},
                {"id": "r2", "side": "proposition", "kind": "response", "text": "Our own extension.", "targets": ["c2"]},
            ]
        )
        clashes = {clash["claimId"]: clash for clash in extract_clash_points(arguments)}
        self.assertEqual(clashes["c1"]["status"], "answered")
        self.assertEqual(clashes["c1"]["rebuttalIds"], ["r1"])
        self.assertEqual(clashes["c2"]["status"], "dropped")


class ArgumentGraphTest(unittest.TestCase):
    def test_structured_arguments_outscore_thin_ones(self):
        arguments = normalize_arguments(
            [
                {
                    "id": "strong",
                    "side": "proposition",
                    "kind": "claim",
                    "text": "Regulation protects students because unsafe models reach classrooms, which means the harm is direct and the impact is millions of learners losing trust in schools.",
                },
                {"id": "thin", "side": "opposition", "kind": "claim", "text": "AI is bad."},
            ]
        )
        graph = score_argument_graph(arguments)
        self.assertGreater(graph["nodeScores"]["strong"], graph["nodeScores"]["thin"])
        self.assertEqual(graph["claims"], 2)
        self.assertEqual(graph["nodes"], 2)

    def test_links_raise_inbound_scores_and_count_edges(self):
        arguments = normalize_arguments(
            [
                {"id": "c1", "side": "proposition", "kind": "claim", "text": "A detailed claim because reasons exist and the impact matters."},
                {"id": "r1", "side": "opposition", "kind": "rebuttal", "text": "A response since the premise fails.", "targets": ["c1"]},
            ]
        )
        graph = score_argument_graph(arguments)
        self.assertEqual(graph["edges"], 1)
        self.assertGreater(graph["nodeScores"]["c1"], 0)

    def test_dropped_claims_lower_the_weighted_score(self):
        dropped = normalize_arguments(
            [{"id": "c1", "side": "proposition", "kind": "claim", "text": "An unopposed claim with a warrant because it matters."}]
        )
        answered = normalize_arguments(
            [
                {"id": "c1", "side": "proposition", "kind": "claim", "text": "An unopposed claim with a warrant because it matters."},
                {"id": "r1", "side": "opposition", "kind": "rebuttal", "text": "The premise fails since the mechanism is unclear.", "targets": ["c1"]},
            ]
        )
        self.assertGreater(score_argument_graph(answered)["weightedScore"], score_argument_graph(dropped)["weightedScore"])
        self.assertEqual(score_argument_graph(dropped)["droppedClaims"], 1)

    def test_fallacies_are_reported_and_penalized(self):
        clean = normalize_arguments([{"id": "a", "kind": "claim", "text": "A precise claim because the mechanism is clear and the impact is large."}])
        flawed = normalize_arguments([{"id": "a", "kind": "claim", "text": "Either we win or we lose. Everyone knows it."}])
        self.assertGreater(score_argument_graph(clean)["nodeScores"]["a"], score_argument_graph(flawed)["nodeScores"]["a"])
        self.assertTrue(score_argument_graph(flawed)["fallacies"])

    def test_payload_wrapper_and_garbage_input(self):
        result = analyze_debate_payload({"roundId": "round_1", "arguments": [{"id": "a", "text": "A claim."}]})
        self.assertTrue(result["ok"])
        self.assertEqual(result["engine"], "python")
        self.assertEqual(result["roundId"], "round_1")
        self.assertEqual(result["argumentCount"], 1)

        garbage = analyze_debate_payload(None)
        self.assertTrue(garbage["ok"])
        self.assertEqual(garbage["argumentCount"], 0)
        self.assertEqual(garbage["nodes"], 0)

    def test_deterministic(self):
        payload = {"arguments": [{"id": "a", "kind": "claim", "text": "A claim because reasons."}]}
        self.assertEqual(analyze_debate_payload(payload), analyze_debate_payload(payload))


if __name__ == "__main__":
    unittest.main()
