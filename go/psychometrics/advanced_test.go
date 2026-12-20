package psychometrics

// Parity tests: the expected values below were produced by the TypeScript
// reference engine (src/lib/psychometrics/advancedPsychometrics.ts) from the
// identical inputs. Both ports must agree to 1e-9.

import (
	"math"
	"testing"
)

const parityTolerance = 1e-9

func near(t *testing.T, label string, actual, expected, tolerance float64) {
	t.Helper()
	if math.Abs(actual-expected) > tolerance {
		t.Fatalf("%s: got %.17g, want %.17g (tol %.1g)", label, actual, expected, tolerance)
	}
}

func parityItems() []MirtItem {
	return []MirtItem{
		{A: []float64{1.0, 0.3}, D: -0.5},
		{A: []float64{0.8, -0.4}, D: 0.2},
		{A: []float64{1.2, 0.5}, D: 0.8},
		{A: []float64{0.9, 0.9}, D: -1.1},
		{A: []float64{0.6, -0.8}, D: 0.4, C: ptr(0.2)},
		{A: []float64{1.1, 0.1}, D: 0.1, C: ptr(0.15)},
	}
}

func ptr(value float64) *float64 { return &value }

func parityResponses() []MirtResponse {
	correct := []bool{true, false, true, true, false, true}
	responses := make([]MirtResponse, len(correct))
	for index, value := range correct {
		responses[index] = MirtResponse{ItemIndex: index, Correct: value}
	}
	return responses
}

func TestMirtParity(t *testing.T) {
	result := MirtAbilityMap(parityResponses(), parityItems(), MirtOptions{})
	if !result.Converged {
		t.Fatal("expected convergence")
	}
	theta := []float64{0.54639578295242530, 0.83581722628195432}
	errors := []float64{0.70534533738999039, 0.87100639990335316}
	for index := range theta {
		near(t, "theta", result.Theta[index], theta[index], parityTolerance)
		near(t, "se", result.StandardErrors[index], errors[index], parityTolerance)
	}
	near(t, "fisher00", result.FisherInformation[0][0], 1.0087130790061762, parityTolerance)
	near(t, "fisher01", result.FisherInformation[0][1], 0.14338390905363763, parityTolerance)
	near(t, "fisher11", result.FisherInformation[1][1], 0.26177661026921056, parityTolerance)
}

func TestLCGParity(t *testing.T) {
	random := LCG(7)
	expected := []float64{0.23878083983436227, 0.91349326469935477, 0.61249166633933783}
	for index, want := range expected {
		near(t, "lcg", random(), want, 1e-15)
		_ = index
	}
}

func TestMirtDirection(t *testing.T) {
	items := parityItems()
	all := make([]MirtResponse, len(items))
	none := make([]MirtResponse, len(items))
	for index := range items {
		all[index] = MirtResponse{ItemIndex: index, Correct: true}
		none[index] = MirtResponse{ItemIndex: index, Correct: false}
	}
	high := MirtAbilityMap(all, items, MirtOptions{})
	low := MirtAbilityMap(none, items, MirtOptions{})
	if !(high.Theta[0] > 0 && low.Theta[0] < 0) {
		t.Fatalf("expected high > 0 > low, got %v %v", high.Theta, low.Theta)
	}
}

func TestLinearAlgebra(t *testing.T) {
	solution := SolveLinearSystem([][]float64{{2, 1, -1}, {-3, -1, 2}, {-2, 1, 2}}, []float64{8, -11, -3})
	if solution == nil {
		t.Fatal("expected a solution")
	}
	near(t, "x0", solution[0], 2, parityTolerance)
	near(t, "x1", solution[1], 3, parityTolerance)
	near(t, "x2", solution[2], -1, parityTolerance)
	if SolveLinearSystem([][]float64{{1, 1}, {2, 2}}, []float64{1, 2}) != nil {
		t.Fatal("singular system must return nil")
	}
	near(t, "det2", Determinant([][]float64{{1, 2}, {3, 4}}), -2, parityTolerance)
	near(t, "det3", Determinant([][]float64{{6, 1, 1}, {4, -2, 5}, {2, 8, 7}}), -306, parityTolerance)
	inverse := InvertMatrix([][]float64{{4, 2, 1}, {2, 5, 3}, {1, 3, 6}})
	if inverse == nil {
		t.Fatal("expected an inverse")
	}
	near(t, "inv00", inverse[0][0], 21.0/67.0, parityTolerance)
}

func parityDesign() []DesignItem {
	return []DesignItem{
		{ID: "i1", A: []float64{1.0, 0.2}},
		{ID: "i2", A: []float64{0.4, 1.1}},
		{ID: "i3", A: []float64{0.9, -0.6}},
	}
}

func TestDOptimalParity(t *testing.T) {
	choice := DOptimalSelect([]float64{0.5, -0.2}, parityDesign(), nil)
	if choice.ItemID != "i2" {
		t.Fatalf("expected i2, got %s", choice.ItemID)
	}
	near(t, "det", choice.Determinant, 1.3424657522832040, parityTolerance)
	narrowed := DOptimalSelect([]float64{0.5, -0.2}, parityDesign(), []string{"i2"})
	if narrowed.ItemID != "i3" {
		t.Fatalf("expected i3 after i2, got %s", narrowed.ItemID)
	}
}

func TestSympsonHetter(t *testing.T) {
	half := func() float64 { return 0.5 }
	result := SympsonHetterSelect(SympsonHetterInput{
		Theta:         []float64{0.5, -0.2},
		Items:         parityDesign(),
		ExposureRates: map[string]float64{"i2": 0.9, "i3": 0.9, "i1": 0},
		MaxRate:       0.2,
		Random:        half,
	})
	if result.ItemID != "i1" {
		t.Fatalf("expected i1, got %s", result.ItemID)
	}
	if len(result.SkippedItemIDs) != 2 || result.SkippedItemIDs[0] != "i2" || result.SkippedItemIDs[1] != "i3" {
		t.Fatalf("unexpected skips %v", result.SkippedItemIDs)
	}
	near(t, "exposure", result.ExposureProbability, 1, parityTolerance)
}

func parityQ() [][]int {
	return [][]int{{1, 0, 0}, {0, 1, 0}, {0, 0, 1}, {1, 1, 0}, {1, 0, 1}, {0, 1, 1}}
}

func parityGDinaResponses() [][]int {
	return [][]int{
		{1, 1, 1, 1, 1, 1},
		{1, 0, 0, 0, 1, 0},
		{0, 1, 0, 0, 0, 0},
		{0, 0, 1, 0, 1, 0},
		{1, 1, 0, 1, 1, 1},
		{0, 0, 0, 0, 0, 0},
		{1, 1, 1, 0, 1, 1},
		{0, 1, 1, 1, 1, 1},
		{1, 0, 1, 1, 1, 0},
		{0, 0, 0, 0, 0, 1},
		{1, 1, 0, 0, 1, 0},
		{0, 0, 1, 1, 0, 1},
	}
}

func TestGDinaParity(t *testing.T) {
	result := GDinaEm(parityQ(), parityGDinaResponses(), GDinaOptions{})
	if !result.Converged {
		t.Fatal("expected convergence")
	}
	if result.Iterations != 82 {
		t.Fatalf("expected 82 iterations, got %d", result.Iterations)
	}
	near(t, "logLik", result.LogLikelihood, -40.646476454278940, 1e-8)
	slip := []float64{0.24999573452249479, 0.0001, 0.37500716042961901, 0.21116793960378299, 0.0001, 0.0001}
	guess := []float64{0.0001, 0.24363373873456015, 0.0001, 0.25000583301222862, 0.0001, 0.27610972835029862}
	for item := range slip {
		near(t, "slip", result.Slip[item], slip[item], parityTolerance)
		near(t, "guess", result.Guess[item], guess[item], parityTolerance)
	}
	prevalence := []float64{0.17037304957065896, 1e-12, 0.029645045668528849, 1e-12, 0.13331903660077868, 0.35735937626300468, 1e-12, 0.30930349189402895}
	for pattern := range prevalence {
		near(t, "prevalence", result.Prevalence[pattern], prevalence[pattern], parityTolerance)
	}
	if result.Classification[0][0] != 1 || result.Classification[5][0] != 0 {
		t.Fatalf("unexpected classification %v %v", result.Classification[0], result.Classification[5])
	}
}

func TestPersonFitParity(t *testing.T) {
	result := PersonFit(0, []PersonFitItemResponse{
		{Correct: true, A: 1, B: -1},
		{Correct: true, A: 1, B: 0},
		{Correct: false, A: 1, B: 1},
	})
	near(t, "ll", result.LogLikelihood, -1.0281019004544816, parityTolerance)
	near(t, "expected", result.ExpectedLogLikelihood, -1.5530131132191578, parityTolerance)
	near(t, "variance", result.VarianceLogLikelihood, 0.75563299348243729, parityTolerance)
	near(t, "lz", result.Lz, 0.60385183965641931, parityTolerance)
	near(t, "kl", result.Kl, 1.0281019004544816, parityTolerance)
	if result.LzFlag {
		t.Fatal("a consistent pattern must not be flagged")
	}
}

func TestTestletParity(t *testing.T) {
	near(t, "p", TestletMarginalProbability(0.4, 1.2, -0.3, 1.0, 80), 0.70360448208185433, parityTolerance)
	plain := TestletMarginalProbability(0.4, 1.2, -0.3, 0, 80)
	near(t, "plain", plain, 1/(1+math.Exp(-1.702*1.2*0.7)), 1e-12)
	strong := TestletMarginalLogLikelihood(1.5, []float64{1, 0.8, 1.2}, []float64{-0.5, 0.2, 0.9}, 0.8, 80)
	weak := TestletMarginalLogLikelihood(-1.5, []float64{1, 0.8, 1.2}, []float64{-0.5, 0.2, 0.9}, 0.8, 80)
	if !(strong > weak) {
		t.Fatalf("expected strong > weak, got %v %v", strong, weak)
	}
}

func TestKernelEquatingParity(t *testing.T) {
	x := ScoreDistribution{Scores: []float64{0, 1, 2, 3, 4}, Counts: []float64{2, 6, 10, 6, 2}}
	y := ScoreDistribution{Scores: []float64{0, 1, 2, 3, 4}, Counts: []float64{6, 10, 6, 2, 1}}
	expected := []float64{-0.32122633900498299, 0.28832112922804431, 1.1323555174585054, 2.1538987691987739, 3.4917161032842108}
	equated := KernelEquate(x, y, 0, 0, 0)
	for index, point := range equated {
		near(t, "equated", point.Equated, expected[index], parityTolerance)
	}
	identity := KernelEquate(x, x, 0, 0, 0)
	for _, point := range identity {
		near(t, "identity", point.Equated, point.Score, parityTolerance)
	}
}
