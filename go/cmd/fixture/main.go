// Small parity fixture generator: writes the Go aggregate for a fixed input so
// the TypeScript fallback can be tested against the exact same JSON.
//
// Usage: go run ./go/cmd/fixture
package main

import (
	"encoding/json"
	"os"

	"papertrail/go/rubricaggregator"
)

func main() {
	submissions := []rubricaggregator.Submission{
		{TeamID: "og", Scores: []rubricaggregator.CriterionScore{
			{Criterion: "Matter", Marks: 32, Max: 40},
			{Criterion: "Manner", Marks: 28, Max: 40},
			{Criterion: "Method", Marks: 15, Max: 20},
		}},
		{TeamID: "oo", Scores: []rubricaggregator.CriterionScore{
			{Criterion: "Matter", Marks: 26, Max: 40},
			{Criterion: "Manner", Marks: 30, Max: 40},
			{Criterion: "Method", Marks: 12, Max: 20},
		}},
		{TeamID: "cg", Scores: []rubricaggregator.CriterionScore{
			{Criterion: "Matter", Marks: 35, Max: 40},
			{Criterion: "Manner", Marks: 31, Max: 40},
			{Criterion: "Method", Marks: 17, Max: 20},
		}},
		{TeamID: "co", Scores: []rubricaggregator.CriterionScore{
			{Criterion: "Matter", Marks: 20, Max: 40},
			{Criterion: "Manner", Marks: 22, Max: 40},
			{Criterion: "Method", Marks: 10, Max: 20},
		}},
	}
	options := rubricaggregator.Options{
		Bands: []rubricaggregator.Band{
			{Grade: "1", MinPct: 0, MaxPct: 49},
			{Grade: "4", MinPct: 50, MaxPct: 69},
			{Grade: "7", MinPct: 70, MaxPct: 100},
		},
		Percentiles: []float64{25, 50, 75, 90},
	}
	summary := rubricaggregator.Aggregate(submissions, options)
	encoded, err := json.MarshalIndent(summary, "", "  ")
	if err != nil {
		panic(err)
	}
	if err := os.WriteFile("src/lib/debate/rubricAggregate.fixture.json", append(encoded, '\n'), 0o644); err != nil {
		panic(err)
	}
}
