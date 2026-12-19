package psychometrics

import (
	"math"
	"testing"
)

func closeTo(got, want, tolerance float64) bool {
	return math.Abs(got-want) <= tolerance
}

func Test1PLPassesThroughDifficulty(t *testing.T) {
	if got := IRT1PLProbability(0.4, 0.4); got != 0.5 {
		t.Fatalf("theta = b must give 0.5, got %v", got)
	}
	if !(IRT1PLProbability(1, 0) > IRT1PLProbability(0, 0)) {
		t.Fatal("higher ability must raise probability")
	}
	flags := FlagItemParameters(Item{ID: "x", A: 1, B: 3})
	if !contains(flags, "floor_or_ceiling_difficulty") {
		t.Fatalf("expected difficulty flag, got %v", flags)
	}
}

func Test2PLDiscrimination(t *testing.T) {
	if got := IRT2PLProbability(0.7, 2, 0.7); got != 0.5 {
		t.Fatalf("theta = b must give 0.5, got %v", got)
	}
	if !(IRT2PLProbability(1.2, 2, 0) > IRT2PLProbability(1.2, 0.5, 0)) {
		t.Fatal("higher discrimination must steepen the curve")
	}
	if !contains(FlagItemParameters(Item{ID: "x", A: 0.3, B: 0}), "low_discrimination") {
		t.Fatal("expected low discrimination flag")
	}
	if !contains(FlagItemParameters(Item{ID: "x", A: -1, B: 0}), "negative_discrimination_check_key") {
		t.Fatal("expected negative discrimination flag")
	}
}

func Test3PLGuessingIsClamped(t *testing.T) {
	if got := IRT3PLProbability(-50, 1, 0, 0.2); !closeTo(got, 0.2, 1e-6) {
		t.Fatalf("lower asymptote must be the guessing value, got %v", got)
	}
	if got := IRT3PLProbability(-50, 1, 0, 0.9); got != 0.499 {
		t.Fatalf("guessing must clamp to 0.499, got %v", got)
	}
	if !(IRT3PLProbability(0, 1, 0, 0.2) > 0.2) {
		t.Fatal("probability must exceed the asymptote above it")
	}
}

func TestGRMProbabilitiesSumToOne(t *testing.T) {
	probabilities := GradedResponseProbabilities(0.5, 1.4, []float64{-1, 0, 1, 2})
	if len(probabilities) != 5 {
		t.Fatalf("want m+1 categories, got %d", len(probabilities))
	}
	sum := 0.0
	for _, p := range probabilities {
		sum += p
	}
	if !closeTo(sum, 1, 1e-4) {
		t.Fatalf("categories must sum to 1, got %v", sum)
	}
	if !(GRMExpectedScore(0.5, 1.4, []float64{-1, 0, 1, 2}) > 0) {
		t.Fatal("expected positive expected score")
	}
	if disordered, _ := DetectDisorderedThresholds([]float64{-1, 0, 1}); disordered {
		t.Fatal("ordered thresholds must not be flagged")
	}
	disordered, pairs := DetectDisorderedThresholds([]float64{-1, 1, 0.5})
	if !disordered || len(pairs) != 1 || pairs[0] != 2 {
		t.Fatalf("want disorder at index 2, got %v %v", disordered, pairs)
	}
}

func TestMFIPicksMostInformativeItem(t *testing.T) {
	if got := ItemInformation(0, 1, 0, 0); !closeTo(got, 0.25*IRTD*IRTD, 1e-3) {
		t.Fatalf("information at b must be 0.25*D^2, got %v", got)
	}
	if !(ItemInformation(0, 1, 0, 0) > ItemInformation(0, 1, 2, 0)) {
		t.Fatal("information must peak at the difficulty")
	}
	items := []Item{{ID: "easy", A: 1, B: -2}, {ID: "target", A: 1, B: 0.1}, {ID: "hard", A: 1, B: 2.5}}
	chosen := MFISelectItem(0, items, nil)
	if chosen.Item == nil || chosen.Item.ID != "target" {
		t.Fatalf("want target, got %+v", chosen.Item)
	}
	if again := MFISelectItem(0, items, []string{"target"}); again.Item != nil && again.Item.ID == "target" {
		t.Fatal("administered items must not be selected again")
	}
	if !(StandardErrorOfTheta(chosen.Information) > 0) {
		t.Fatal("expected a finite standard error")
	}
	if !math.IsInf(StandardErrorOfTheta(0), 1) {
		t.Fatal("zero information must give an infinite standard error")
	}
}

func TestEAPIsFiniteAndCentered(t *testing.T) {
	items := []EapItemResponse{{Correct: true, B: -0.5}, {Correct: true, B: 0}, {Correct: true, B: 0.5}}
	allCorrect := EAPAbility(items, EapOptions{})
	if !(allCorrect.Theta > 0.5) {
		t.Fatalf("perfect score must estimate above 0.5, got %v", allCorrect.Theta)
	}
	if math.IsInf(allCorrect.PosteriorStdDev, 0) || math.IsNaN(allCorrect.PosteriorStdDev) {
		t.Fatal("posterior spread must be finite")
	}
	if !(allCorrect.CI95[0] <= allCorrect.Theta && allCorrect.Theta <= allCorrect.CI95[1]) {
		t.Fatalf("theta must lie in its interval: %+v", allCorrect)
	}
	allWrong := EAPAbility([]EapItemResponse{{Correct: false, B: -0.5}, {Correct: false, B: 0}, {Correct: false, B: 0.5}}, EapOptions{})
	if !(allWrong.Theta < -0.5) {
		t.Fatalf("zero score must estimate below -0.5, got %v", allWrong.Theta)
	}
	mixed := EAPAbility([]EapItemResponse{{Correct: true, B: 0}, {Correct: false, B: 0}}, EapOptions{})
	if math.Abs(mixed.Theta) >= 0.5 {
		t.Fatalf("mixed answers must stay near zero, got %v", mixed.Theta)
	}
}

func TestCronbachAlpha(t *testing.T) {
	perfect := CronbachAlpha([][]float64{{1, 1, 1}, {2, 2, 2}, {3, 3, 3}, {4, 4, 4}})
	if perfect.Alpha != 1 {
		t.Fatalf("identical items must give alpha 1, got %v", perfect.Alpha)
	}
	if perfect.Interpretation != "strong" || len(perfect.AlphaIfDeleted) != 3 {
		t.Fatalf("unexpected reliability result: %+v", perfect)
	}
	noisy := CronbachAlpha([][]float64{{1, 4, 2}, {3, 1, 5}, {2, 5, 1}, {5, 2, 4}})
	if !(noisy.Alpha < 1) {
		t.Fatalf("noisy data must score below 1, got %v", noisy.Alpha)
	}
	for _, value := range noisy.AlphaIfDeleted {
		if math.IsNaN(value) || math.IsInf(value, 0) {
			t.Fatalf("alpha-if-deleted must be finite: %+v", noisy.AlphaIfDeleted)
		}
	}
	if got := CronbachAlpha([][]float64{{1}}).Alpha; got != 0 {
		t.Fatalf("a single item has no reliability, got %v", got)
	}
}

func TestMcDonaldOmega(t *testing.T) {
	omega := McDonaldOmega([]float64{0.8, 0.7}, []float64{0.36, 0.51})
	if !closeTo(omega, 0.7212, 0.001) {
		t.Fatalf("want ~0.7212, got %v", omega)
	}
	if McDonaldOmega(nil, nil) != 0 {
		t.Fatal("empty input must give 0")
	}
}

func TestPointBiserial(t *testing.T) {
	aligned := PointBiserial([]float64{1, 0, 1, 0, 1, 0}, []float64{10, 2, 9, 3, 8, 1})
	random := PointBiserial([]float64{1, 1, 0, 0, 1, 0}, []float64{10, 2, 9, 3, 8, 1})
	if !(aligned > random) || !(aligned > 0.5) {
		t.Fatalf("aligned item must discriminate: %v vs %v", aligned, random)
	}
	if PointBiserial([]float64{1, 1}, []float64{5, 6}) != 0 {
		t.Fatal("no variance in the item must give 0")
	}
}

func TestMantelHaenszelDIF(t *testing.T) {
	biased := MantelHaenszel([]MHStratum{{A: 10, B: 2, C: 2, D: 10}, {A: 8, B: 3, C: 3, D: 9}})
	if !(biased.AlphaMH > 1) || !(biased.DeltaMH < -1.5) || biased.EtsCategory != "C" {
		t.Fatalf("severe DIF must be ETS C: %+v", biased)
	}
	neutral := MantelHaenszel([]MHStratum{{A: 5, B: 5, C: 5, D: 5}})
	if neutral.AlphaMH != 1 || neutral.EtsCategory != "A" {
		t.Fatalf("balanced table must be neutral: %+v", neutral)
	}
}

func TestAngoffBoundariesIncrease(t *testing.T) {
	items := []Item{{ID: "a", A: 1.2, B: -1}, {ID: "b", A: 1.0, B: 0}, {ID: "c", A: 0.9, B: 1}}
	boundaries := AngoffBoundaries(items, []float64{2, -2, 0}, nil)
	if boundaries[0].Theta != -2 || boundaries[1].Theta != 0 || boundaries[2].Theta != 2 {
		t.Fatalf("anchors must be sorted: %+v", boundaries)
	}
	if !(boundaries[0].CutScore < boundaries[1].CutScore && boundaries[1].CutScore < boundaries[2].CutScore) {
		t.Fatalf("cut scores must increase: %+v", boundaries)
	}
	if TCCExpectedScore(-2, items, nil) != boundaries[0].CutScore {
		t.Fatal("boundary must equal the TCC at its anchor")
	}
}

func TestGlicko2(t *testing.T) {
	player := GlickoRating{Mu: 0, Phi: 1.5}
	opponent := GlickoRating{Mu: 0.3, Phi: 0.8}
	win := Glicko2Update(player, opponent, 1)
	loss := Glicko2Update(player, opponent, 0)
	if !(win.Mu > player.Mu) || !(loss.Mu < player.Mu) {
		t.Fatalf("win must raise and loss lower the rating: %+v %+v", win, loss)
	}
	if !(win.Phi < player.Phi) {
		t.Fatal("uncertainty must shrink after a match")
	}
	if !(win.Expected > 0 && win.Expected < 1) {
		t.Fatalf("expected score must be a probability: %v", win.Expected)
	}
}

func contains(values []string, needle string) bool {
	for _, value := range values {
		if value == needle {
			return true
		}
	}
	return false
}
