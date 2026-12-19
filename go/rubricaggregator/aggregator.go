// Package rubricaggregator computes criterion-referenced grade distributions,
// IB/custom boundary calibrations and cohort percentiles for large class sets.
//
// The work is pure arithmetic over bounded input: no allocations per request
// beyond the result, no I/O. That makes it safe to run inside a Vercel Go
// function with sub-millisecond CPU per submission.
package rubricaggregator

import (
	"math"
	"sort"
	"strconv"
	"strings"
)

type CriterionScore struct {
	Criterion string  `json:"criterion"`
	Marks     float64 `json:"marks"`
	Max       float64 `json:"max"`
}

type Submission struct {
	TeamID string           `json:"teamId"`
	Scores []CriterionScore `json:"scores"`
}

type Band struct {
	Grade  string  `json:"grade"`
	MinPct float64 `json:"minPct"`
	MaxPct float64 `json:"maxPct"`
}

type Options struct {
	Bands       []Band    `json:"bands,omitempty"`
	Percentiles []float64 `json:"percentiles,omitempty"`
}

type Request struct {
	Submissions []Submission `json:"submissions"`
	Options     Options      `json:"options"`
}

type CriterionStat struct {
	Criterion string  `json:"criterion"`
	Count     int     `json:"count"`
	Average   float64 `json:"average"`
	Min       float64 `json:"min"`
	Max       float64 `json:"max"`
}

type TeamRank struct {
	TeamID     string  `json:"teamId"`
	Percentage float64 `json:"percentage"`
	Rank       int     `json:"rank"`
	Percentile float64 `json:"percentile"`
}

type BandResult struct {
	Grade  string  `json:"grade"`
	MinPct float64 `json:"minPct"`
	MaxPct float64 `json:"maxPct"`
	Count  int     `json:"count"`
}

type Bucket struct {
	Label  string  `json:"label"`
	MinPct float64 `json:"minPct"`
	MaxPct float64 `json:"maxPct"`
	Count  int     `json:"count"`
}

type Summary struct {
	TotalSubmissions int               `json:"totalSubmissions"`
	MeanPercentage   float64           `json:"meanPercentage"`
	MedianPercentage float64           `json:"medianPercentage"`
	StdDevPercentage float64           `json:"stdDevPercentage"`
	Percentiles      map[string]float64 `json:"percentiles"`
	Distribution     []Bucket          `json:"distribution"`
	Criteria         []CriterionStat   `json:"criteria"`
	Ranking          []TeamRank        `json:"ranking"`
	Bands            []BandResult      `json:"bands"`
}

func round2(value float64) float64 {
	return math.Round(value*100) / 100
}

func clamp(value, min, max float64) float64 {
	if value < min {
		return min
	}
	if value > max {
		return max
	}
	return value
}

func submissionPercentage(scores []CriterionScore) float64 {
	total, max := 0.0, 0.0
	for _, score := range scores {
		if score.Max <= 0 {
			continue
		}
		total += clamp(score.Marks, 0, score.Max)
		max += score.Max
	}
	if max <= 0 {
		return 0
	}
	return round2((total / max) * 100)
}

func percentile(sorted []float64, p float64) float64 {
	if len(sorted) == 0 {
		return 0
	}
	if len(sorted) == 1 {
		return round2(sorted[0])
	}
	position := (clamp(p, 0, 100) / 100) * float64(len(sorted)-1)
	lower := int(math.Floor(position))
	upper := int(math.Ceil(position))
	if lower == upper {
		return round2(sorted[lower])
	}
	fraction := position - float64(lower)
	return round2(sorted[lower] + (sorted[upper]-sorted[lower])*fraction)
}

func median(sorted []float64) float64 {
	return percentile(sorted, 50)
}

// Aggregate is deterministic: identical submissions always produce an
// identical Summary, including tie ordering (percentage desc, then team ID).
func Aggregate(submissions []Submission, options Options) Summary {
	percentages := make([]float64, 0, len(submissions))
	ranking := make([]TeamRank, 0, len(submissions))
	criterionTotals := map[string][]float64{}
	criterionOrder := []string{}

	for _, submission := range submissions {
		percentages = append(percentages, submissionPercentage(submission.Scores))
		ranking = append(ranking, TeamRank{TeamID: strings.TrimSpace(submission.TeamID)})
		for _, score := range submission.Scores {
			name := strings.TrimSpace(score.Criterion)
			if name == "" || score.Max <= 0 {
				continue
			}
			if _, seen := criterionTotals[name]; !seen {
				criterionOrder = append(criterionOrder, name)
			}
			criterionTotals[name] = append(criterionTotals[name], round2((clamp(score.Marks, 0, score.Max)/score.Max)*100))
		}
	}

	sorted := append([]float64(nil), percentages...)
	sort.Float64s(sorted)

	summary := Summary{
		TotalSubmissions: len(submissions),
		Percentiles:      map[string]float64{},
		Distribution:     make([]Bucket, 10),
		Criteria:         []CriterionStat{},
		Ranking:          []TeamRank{},
		Bands:            []BandResult{},
	}
	for index := range summary.Distribution {
		summary.Distribution[index] = Bucket{
			Label:  bucketLabel(index),
			MinPct: float64(index * 10),
			MaxPct: float64(index*10 + 10),
		}
	}
	if len(sorted) > 0 {
		sum := 0.0
		for _, value := range sorted {
			sum += value
		}
		mean := sum / float64(len(sorted))
		variance := 0.0
		for _, value := range sorted {
			variance += (value - mean) * (value - mean)
		}
		summary.MeanPercentage = round2(mean)
		summary.MedianPercentage = median(sorted)
		summary.StdDevPercentage = round2(math.Sqrt(variance / float64(len(sorted))))
		for _, value := range sorted {
			index := int(value / 10)
			if index > 9 {
				index = 9
			}
			if index < 0 {
				index = 0
			}
			summary.Distribution[index].Count++
		}
	}

	requested := options.Percentiles
	if len(requested) == 0 {
		requested = []float64{25, 50, 75, 90}
	}
	for _, p := range requested {
		label := "p" + strconv.FormatFloat(p, 'f', -1, 64)
		summary.Percentiles[label] = percentile(sorted, p)
	}

	for _, name := range criterionOrder {
		values := criterionTotals[name]
		min, max, total := values[0], values[0], 0.0
		for _, value := range values {
			if value < min {
				min = value
			}
			if value > max {
				max = value
			}
			total += value
		}
		summary.Criteria = append(summary.Criteria, CriterionStat{
			Criterion: name,
			Count:     len(values),
			Average:   round2(total / float64(len(values))),
			Min:       min,
			Max:       max,
		})
	}

	for index := range ranking {
		ranking[index].Percentage = percentages[index]
	}
	sort.SliceStable(ranking, func(i, j int) bool {
		if ranking[i].Percentage != ranking[j].Percentage {
			return ranking[i].Percentage > ranking[j].Percentage
		}
		return ranking[i].TeamID < ranking[j].TeamID
	})
	for index := range ranking {
		ranking[index].Rank = index + 1
		value := ranking[index].Percentage
		below, equal := 0, 0
		for _, other := range percentages {
			if other < value {
				below++
			} else if other == value {
				equal++
			}
		}
		if len(percentages) > 0 {
			ranking[index].Percentile = round2((float64(below) + 0.5*float64(equal)) / float64(len(percentages)) * 100)
		}
	}
	summary.Ranking = ranking

	bands := append([]Band(nil), options.Bands...)
	sort.SliceStable(bands, func(i, j int) bool { return bands[i].MinPct < bands[j].MinPct })
	for _, band := range bands {
		count := 0
		for _, value := range percentages {
			if value >= band.MinPct && value <= band.MaxPct {
				count++
			}
		}
		summary.Bands = append(summary.Bands, BandResult{
			Grade:  band.Grade,
			MinPct: band.MinPct,
			MaxPct: band.MaxPct,
			Count:  count,
		})
	}
	return summary
}

func bucketLabel(index int) string {
	low := index * 10
	high := low + 10
	if high >= 100 {
		return "[90-100]"
	}
	return "[" + strconv.Itoa(low) + "-" + strconv.Itoa(high) + ")"
}
