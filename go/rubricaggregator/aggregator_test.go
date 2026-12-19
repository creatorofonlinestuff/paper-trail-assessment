package rubricaggregator

import (
	"reflect"
	"testing"
)

func submission(team string, scores ...CriterionScore) Submission {
	return Submission{TeamID: team, Scores: scores}
}

func score(name string, marks, max float64) CriterionScore {
	return CriterionScore{Criterion: name, Marks: marks, Max: max}
}

func TestEmptyInput(t *testing.T) {
	summary := Aggregate(nil, Options{})
	if summary.TotalSubmissions != 0 {
		t.Fatalf("want 0 submissions, got %d", summary.TotalSubmissions)
	}
	if len(summary.Distribution) != 10 || len(summary.Ranking) != 0 {
		t.Fatalf("unexpected empty shape: %+v", summary)
	}
	if summary.Percentiles["p50"] != 0 {
		t.Fatalf("want zero median, got %v", summary.Percentiles["p50"])
	}
}

func TestSingleSubmission(t *testing.T) {
	summary := Aggregate([]Submission{
		submission("A", score("Matter", 30, 40), score("Manner", 30, 40), score("Method", 15, 20)),
	}, Options{})
	if summary.TotalSubmissions != 1 {
		t.Fatal("expected one submission")
	}
	if summary.MeanPercentage != 75 || summary.MedianPercentage != 75 {
		t.Fatalf("want 75 mean/median, got %v/%v", summary.MeanPercentage, summary.MedianPercentage)
	}
	if summary.Ranking[0].Rank != 1 || summary.Ranking[0].Percentile != 50 {
		t.Fatalf("unexpected rank: %+v", summary.Ranking[0])
	}
	if summary.Distribution[7].Count != 1 { // 70-79 bucket
		t.Fatalf("expected the 70-79 bucket to hold the submission: %+v", summary.Distribution)
	}
}

func TestRankingAndPercentiles(t *testing.T) {
	summary := Aggregate([]Submission{
		submission("B", score("Matter", 40, 100)),
		submission("A", score("Matter", 80, 100)),
		submission("C", score("Matter", 60, 100)),
	}, Options{})
	order := []string{summary.Ranking[0].TeamID, summary.Ranking[1].TeamID, summary.Ranking[2].TeamID}
	if !reflect.DeepEqual(order, []string{"A", "C", "B"}) {
		t.Fatalf("unexpected order %v", order)
	}
	if summary.Ranking[0].Percentile != 83.33 {
		t.Fatalf("want top percentile 83.33, got %v", summary.Ranking[0].Percentile)
	}
}

func TestTiesAreDeterministicByTeamID(t *testing.T) {
	first := Aggregate([]Submission{
		submission("Zed", score("A", 10, 20)),
		submission("Alpha", score("A", 10, 20)),
	}, Options{})
	if first.Ranking[0].TeamID != "Alpha" || first.Ranking[1].TeamID != "Zed" {
		t.Fatalf("ties must sort by team id: %+v", first.Ranking)
	}
	second := Aggregate([]Submission{
		submission("Alpha", score("A", 10, 20)),
		submission("Zed", score("A", 10, 20)),
	}, Options{})
	if !reflect.DeepEqual(first, second) {
		t.Fatal("aggregation must be deterministic regardless of input order")
	}
}

func TestPercentileInterpolation(t *testing.T) {
	summary := Aggregate([]Submission{
		submission("A", score("X", 10, 100)),
		submission("B", score("X", 20, 100)),
		submission("C", score("X", 30, 100)),
		submission("D", score("X", 40, 100)),
	}, Options{Percentiles: []float64{25, 50, 75, 90}})
	if summary.Percentiles["p25"] != 17.5 || summary.Percentiles["p50"] != 25 {
		t.Fatalf("unexpected percentiles %+v", summary.Percentiles)
	}
	if summary.Percentiles["p75"] != 32.5 || summary.Percentiles["p90"] != 37 {
		t.Fatalf("unexpected percentiles %+v", summary.Percentiles)
	}
}

func TestCriterionStatsClampAndSkipInvalid(t *testing.T) {
	summary := Aggregate([]Submission{
		submission("A", score("Matter", 50, 40), score("Method", -5, 20), score("", 10, 10)),
		submission("B", score("Matter", 20, 40), score("Method", 10, 20)),
	}, Options{})
	if len(summary.Criteria) != 2 {
		t.Fatalf("want two criteria, got %+v", summary.Criteria)
	}
	matter := summary.Criteria[0]
	if matter.Criterion != "Matter" || matter.Count != 2 || matter.Max != 100 || matter.Min != 50 {
		t.Fatalf("unexpected matter stats %+v", matter)
	}
	if matter.Average != 75 { // (100 + 50) / 2
		t.Fatalf("want clamped average 75, got %v", matter.Average)
	}
	method := summary.Criteria[1]
	if method.Min != 0 || method.Average != 25 { // (0 + 50) / 2
		t.Fatalf("unexpected method stats %+v", method)
	}
}

func TestBandCalibration(t *testing.T) {
	summary := Aggregate([]Submission{
		submission("A", score("X", 95, 100)),
		submission("B", score("X", 75, 100)),
		submission("C", score("X", 25, 100)),
	}, Options{Bands: []Band{
		{Grade: "7", MinPct: 83, MaxPct: 100},
		{Grade: "4", MinPct: 49, MaxPct: 61},
		{Grade: "1", MinPct: 0, MaxPct: 19},
	}})
	if len(summary.Bands) != 3 {
		t.Fatalf("want three bands, got %+v", summary.Bands)
	}
	if summary.Bands[0].Grade != "1" || summary.Bands[0].Count != 0 {
		t.Fatalf("bands must be sorted by min: %+v", summary.Bands)
	}
	byGrade := map[string]int{}
	for _, band := range summary.Bands {
		byGrade[band.Grade] = band.Count
	}
	if byGrade["7"] != 1 || byGrade["4"] != 0 || byGrade["1"] != 0 {
		t.Fatalf("unexpected band counts %+v", byGrade)
	}
}

func TestMeanAndStdDev(t *testing.T) {
	summary := Aggregate([]Submission{
		submission("A", score("X", 100, 100)),
		submission("B", score("X", 0, 100)),
	}, Options{})
	if summary.MeanPercentage != 50 || summary.StdDevPercentage != 50 {
		t.Fatalf("want mean 50 and sd 50, got %v/%v", summary.MeanPercentage, summary.StdDevPercentage)
	}
}
