// Package psychometrics is the native Go port of Papertrail's assessment
// mathematics. It mirrors src/lib/psychometrics/assessmentModels.ts exactly:
// the TypeScript engine remains the local fallback and both implementations
// are expected to agree to the published rounding.
//
// Every function is pure and works on bounded input, so the package is safe
// inside a Vercel Go function with no I/O or shared state.
package psychometrics

import (
	"math"
	"sort"
)

// IRTD is the logistic scaling constant that makes the 2PL/3PL logit
// comparable with the normal-ogive metric.
const IRTD = 1.702

func clamp(value, min, max float64) float64 {
	if value < min {
		return min
	}
	if value > max {
		return max
	}
	return value
}

// round matches JavaScript's Math.round (half rounds toward +Infinity), so Go
// and TypeScript produce identical output at the API boundary.
func round(value float64, places int) float64 {
	factor := math.Pow(10, float64(places))
	return math.Floor(value*factor+0.5) / factor
}

func logistic(x float64) float64 {
	return 1 / (1 + math.Exp(-x))
}

/* ---------------- Group A: IRT & adaptive testing ---------------- */

// Item is a calibrated item: discrimination a, difficulty b and optional
// guessing c (nil means no guessing).
type Item struct {
	ID string  `json:"id"`
	A  float64 `json:"a"`
	B  float64 `json:"b"`
	C  *float64 `json:"c,omitempty"`
}

func (item Item) guessing() float64 {
	if item.C == nil {
		return 0
	}
	return *item.C
}

// IRT1PLProbability is the one-parameter Rasch probability.
func IRT1PLProbability(theta, b float64) float64 {
	return logistic(theta - b)
}

// IRT2PLProbability adds discrimination.
func IRT2PLProbability(theta, a, b float64) float64 {
	return logistic(IRT_D() * a * (theta - b))
}

func IRT_D() float64 { return IRTD }

// IRT3PLProbability adds a clamped guessing asymptote.
func IRT3PLProbability(theta, a, b, c float64) float64 {
	guessing := clamp(c, 0, 0.499)
	return guessing + (1-guessing)*logistic(IRT_D()*a*(theta-b))
}

// GradedResponseProbabilities returns P(score = k) for k = 0..m (Samejima).
func GradedResponseProbabilities(theta, a float64, thresholds []float64) []float64 {
	steps := append([]float64(nil), thresholds...)
	sort.Float64s(steps)
	above := make([]float64, len(steps))
	for index, b := range steps {
		above[index] = logistic(IRT_D() * a * (theta - b))
	}
	first := 0.0
	if len(above) > 0 {
		first = above[0]
	}
	probabilities := []float64{1 - first}
	for k := range steps {
		next := 0.0
		if k+1 < len(above) {
			next = above[k+1]
		}
		probabilities = append(probabilities, above[k]-next)
	}
	for index, p := range probabilities {
		probabilities[index] = math.Max(0, round(p, 6))
	}
	return probabilities
}

// GRMExpectedScore is the expected rubric score under the GRM.
func GRMExpectedScore(theta, a float64, thresholds []float64) float64 {
	total := 0.0
	for k, p := range GradedResponseProbabilities(theta, a, thresholds) {
		total += float64(k) * p
	}
	return round(total, 4)
}

// DetectDisorderedThresholds reports thresholds that are not strictly
// increasing (a collapsed rubric band).
func DetectDisorderedThresholds(thresholds []float64) (bool, []int) {
	pairs := []int{}
	for index := 1; index < len(thresholds); index++ {
		if thresholds[index] <= thresholds[index-1] {
			pairs = append(pairs, index)
		}
	}
	return len(pairs) > 0, pairs
}

// ItemInformation is Fisher information for the 3PL at theta.
func ItemInformation(theta, a, b, c float64) float64 {
	guessing := clamp(c, 0, 0.499)
	p := IRT3PLProbability(theta, a, b, guessing)
	numerator := IRTD * IRTD * a * a * (1 - p) * math.Pow(p-guessing, 2)
	denominator := p * math.Pow(1-guessing, 2)
	if denominator <= 0 {
		return 0
	}
	return round(numerator/denominator, 6)
}

// StandardErrorOfTheta converts summed information to the theta standard error.
func StandardErrorOfTheta(informationSum float64) float64 {
	if informationSum <= 0 {
		return math.Inf(1)
	}
	return round(1/math.Sqrt(informationSum), 4)
}

// MFIResult is the maximum-Fisher-information item choice.
type MFIResult struct {
	Item        *Item   `json:"item"`
	Information float64 `json:"information"`
}

// MFISelectItem chooses the most informative unadministered item.
func MFISelectItem(theta float64, items []Item, administeredIDs []string) MFIResult {
	administered := map[string]bool{}
	for _, id := range administeredIDs {
		administered[id] = true
	}
	var best *Item
	bestInfo := -1.0
	for index := range items {
		item := &items[index]
		if administered[item.ID] {
			continue
		}
		info := ItemInformation(theta, item.A, item.B, item.guessing())
		if info > bestInfo {
			best = item
			bestInfo = info
		}
	}
	if bestInfo < 0 {
		bestInfo = 0
	}
	return MFIResult{Item: best, Information: bestInfo}
}

// FlagItemParameters lists calibration problems in plain engine codes.
func FlagItemParameters(item Item) []string {
	flags := []string{}
	if item.A < 0.4 {
		flags = append(flags, "low_discrimination")
	}
	if item.A < 0 {
		flags = append(flags, "negative_discrimination_check_key")
	}
	if math.Abs(item.B) > 2.5 {
		flags = append(flags, "floor_or_ceiling_difficulty")
	}
	if item.C != nil && *item.C < 0 {
		flags = append(flags, "invalid_guessing")
	}
	return flags
}

// EapItemResponse is one scored response for EAP ability estimation.
type EapItemResponse struct {
	Correct bool    `json:"correct"`
	A       float64 `json:"a,omitempty"`
	B       float64 `json:"b"`
	C       float64 `json:"c,omitempty"`
}

// EapOptions controls the quadrature grid.
type EapOptions struct {
	Points   int      `json:"points,omitempty"`
	MinTheta *float64 `json:"minTheta,omitempty"`
	MaxTheta *float64 `json:"maxTheta,omitempty"`
}

// EapResult is the posterior mean, spread and 95% credible interval.
type EapResult struct {
	Theta            float64    `json:"theta"`
	PosteriorStdDev  float64    `json:"posteriorStdDev"`
	CI95             [2]float64 `json:"ci95"`
}

// EAPAbility estimates ability under a standard-normal prior; it is never
// infinite, unlike maximum likelihood on perfect scores.
func EAPAbility(responses []EapItemResponse, options EapOptions) EapResult {
	points := options.Points
	if points == 0 {
		points = 81
	}
	if points < 11 {
		points = 11
	}
	minTheta, maxTheta := -4.0, 4.0
	if options.MinTheta != nil {
		minTheta = *options.MinTheta
	}
	if options.MaxTheta != nil {
		maxTheta = *options.MaxTheta
	}
	step := (maxTheta - minTheta) / float64(points-1)
	total, first, second := 0.0, 0.0, 0.0
	for index := 0; index < points; index++ {
		theta := minTheta + float64(index)*step
		likelihood := math.Exp(-0.5 * theta * theta)
		for _, response := range responses {
			a := response.A
			if a == 0 {
				a = 1
			}
			p := IRT3PLProbability(theta, a, response.B, response.C)
			if response.Correct {
				likelihood *= p
			} else {
				likelihood *= 1 - p
			}
		}
		total += likelihood
		first += theta * likelihood
		second += theta * theta * likelihood
	}
	if total <= 0 {
		return EapResult{Theta: 0, PosteriorStdDev: round(1+step, 4), CI95: [2]float64{-1.96, 1.96}}
	}
	theta := first / total
	sd := math.Sqrt(math.Max(0, second/total-theta*theta))
	return EapResult{
		Theta:           round(theta, 4),
		PosteriorStdDev: round(sd, 4),
		CI95:            [2]float64{round(theta - 1.96*sd, 4), round(theta + 1.96*sd, 4)},
	}
}

/* ---------------- Group B: reliability, fairness, boundaries ---------------- */

// ReliabilityResult mirrors the TypeScript ReliabilityResult shape.
type ReliabilityResult struct {
	Alpha             float64   `json:"alpha"`
	ItemVariances     []float64 `json:"itemVariances"`
	TotalVariance     float64   `json:"totalVariance"`
	AlphaIfDeleted    []float64 `json:"alphaIfDeleted"`
	Interpretation    string    `json:"interpretation"`
}

func variance(values []float64) float64 {
	if len(values) < 2 {
		return 0
	}
	mean := 0.0
	for _, value := range values {
		mean += value
	}
	mean /= float64(len(values))
	total := 0.0
	for _, value := range values {
		total += (value - mean) * (value - mean)
	}
	return total / float64(len(values)-1)
}

// CronbachAlpha computes internal consistency, per-item variance and the
// alpha that would result if each item were deleted.
func CronbachAlpha(matrix [][]float64) ReliabilityResult {
	rows := make([][]float64, 0, len(matrix))
	for _, row := range matrix {
		if len(row) > 0 {
			rows = append(rows, row)
		}
	}
	k := 0
	if len(rows) > 0 {
		k = len(rows[0])
	}
	if len(rows) < 2 || k < 2 {
		return ReliabilityResult{Alpha: 0, ItemVariances: []float64{}, TotalVariance: 0, AlphaIfDeleted: []float64{}, Interpretation: "noisy"}
	}
	itemVariances := make([]float64, k)
	for column := 0; column < k; column++ {
		columnValues := make([]float64, len(rows))
		for index, row := range rows {
			if column < len(row) {
				columnValues[index] = row[column]
			}
		}
		itemVariances[column] = variance(columnValues)
	}
	totals := make([]float64, len(rows))
	for index, row := range rows {
		for _, value := range row {
			totals[index] += value
		}
	}
	totalVariance := variance(totals)
	alpha := 0.0
	if totalVariance > 0 {
		sumItem := 0.0
		for _, v := range itemVariances {
			sumItem += v
		}
		alpha = round((float64(k)/float64(k-1))*(1-sumItem/totalVariance), 4)
	}
	alphaIfDeleted := make([]float64, k)
	for column := 0; column < k; column++ {
		reduced := make([][]float64, len(rows))
		for index, row := range rows {
			kept := make([]float64, 0, len(row)-1)
			for position, value := range row {
				if position != column {
					kept = append(kept, value)
				}
			}
			reduced[index] = kept
		}
		alphaIfDeleted[column] = CronbachAlpha(reduced).Alpha
	}
	itemVariances = mapRound4(itemVariances)
	interpretation := "noisy"
	if alpha >= 0.8 {
		interpretation = "strong"
	} else if alpha >= 0.7 {
		interpretation = "acceptable"
	}
	return ReliabilityResult{
		Alpha:          alpha,
		ItemVariances:  itemVariances,
		TotalVariance:  round(totalVariance, 4),
		AlphaIfDeleted: alphaIfDeleted,
		Interpretation: interpretation,
	}
}

func mapRound4(values []float64) []float64 {
	out := make([]float64, len(values))
	for index, value := range values {
		out[index] = round(value, 4)
	}
	return out
}

// McDonaldOmega is composite reliability from standardized loadings and
// residual variances.
func McDonaldOmega(loadings, residualVariances []float64) float64 {
	sumLoadings := 0.0
	for _, value := range loadings {
		sumLoadings += value
	}
	sumResiduals := 0.0
	for _, value := range residualVariances {
		sumResiduals += math.Max(0, value)
	}
	denominator := sumLoadings*sumLoadings + sumResiduals
	if denominator <= 0 {
		return 0
	}
	return round(sumLoadings*sumLoadings/denominator, 4)
}

// PointBiserial is the corrected item-total correlation.
func PointBiserial(itemScores, totalScores []float64) float64 {
	n := len(itemScores)
	if len(totalScores) < n {
		n = len(totalScores)
	}
	ones := []float64{}
	zeros := []float64{}
	rests := make([]float64, 0, n)
	for index := 0; index < n; index++ {
		rest := totalScores[index] - itemScores[index]
		rests = append(rests, rest)
		if itemScores[index] > 0 {
			ones = append(ones, rest)
		} else {
			zeros = append(zeros, rest)
		}
	}
	if len(ones) == 0 || len(zeros) == 0 {
		return 0
	}
	mean1, mean0 := 0.0, 0.0
	for _, value := range ones {
		mean1 += value
	}
	mean1 /= float64(len(ones))
	for _, value := range zeros {
		mean0 += value
	}
	mean0 /= float64(len(zeros))
	p := float64(len(ones)) / float64(len(rests))
	restSD := math.Sqrt(variance(rests))
	if restSD <= 0 {
		return 0
	}
	return round(((mean1-mean0)/restSD)*math.Sqrt(p*(1-p)), 4)
}

// MHStratum is one 2x2 contingency table: a/b are the focal group's
// correct/incorrect counts, c/d the reference group's.
type MHStratum struct {
	A int `json:"a"`
	B int `json:"b"`
	C int `json:"c"`
	D int `json:"d"`
}

// MantelHaenszelResult reports DIF effect size and ETS severity.
type MantelHaenszelResult struct {
	AlphaMH   float64 `json:"alphaMH"`
	DeltaMH   float64 `json:"deltaMH"`
	EtsCategory string `json:"etsCategory"`
}

// MantelHaenszel is the common-odds DIF statistic across score strata.
func MantelHaenszel(strata []MHStratum) MantelHaenszelResult {
	numerator, denominator, varianceSum := 0.0, 0.0, 0.0
	for _, stratum := range strata {
		a, b, c, d := float64(stratum.A), float64(stratum.B), float64(stratum.C), float64(stratum.D)
		n := a + b + c + d
		if n <= 0 {
			continue
		}
		numerator += (a * d) / n
		denominator += (b * c) / n
		row1, row2 := a+b, c+d
		col1, col2 := a+c, b+d
		divisor := n * n * (n - 1)
		if divisor == 0 {
			divisor = 1
		}
		varianceSum += (row1 * row2 * col1 * col2) / divisor
	}
	_ = varianceSum
	alphaMH := math.Inf(1)
	if denominator > 0 {
		alphaMH = round(numerator/denominator, 4)
	}
	deltaMH := 0.0
	if !math.IsInf(alphaMH, 0) && alphaMH > 0 {
		deltaMH = round(-2.35*math.Log(alphaMH), 4)
	}
	category := "A"
	if math.Abs(deltaMH) >= 1.5 {
		category = "C"
	} else if math.Abs(deltaMH) >= 1 {
		category = "B"
	}
	return MantelHaenszelResult{AlphaMH: alphaMH, DeltaMH: deltaMH, EtsCategory: category}
}

// TCCExpectedScore is the test characteristic curve (expected raw score).
func TCCExpectedScore(theta float64, items []Item, weights []float64) float64 {
	total := 0.0
	for index, item := range items {
		weight := 1.0
		if index < len(weights) {
			weight = weights[index]
		}
		total += weight * IRT3PLProbability(theta, item.A, item.B, item.guessing())
	}
	return round(total, 4)
}

// Boundary is a mastery anchor and the raw cut score it maps to.
type Boundary struct {
	Theta    float64 `json:"theta"`
	CutScore float64 `json:"cutScore"`
}

// AngoffBoundaries converts mastery anchors into raw cut scores.
func AngoffBoundaries(items []Item, anchors []float64, weights []float64) []Boundary {
	sorted := append([]float64(nil), anchors...)
	sort.Float64s(sorted)
	out := make([]Boundary, len(sorted))
	for index, theta := range sorted {
		out[index] = Boundary{Theta: theta, CutScore: TCCExpectedScore(theta, items, weights)}
	}
	return out
}

// GlickoRating is a player's rating mean and uncertainty.
type GlickoRating struct {
	Mu  float64 `json:"mu"`
	Phi float64 `json:"phi"`
}

// GlickoUpdate is the updated rating plus the match expectations.
type GlickoUpdate struct {
	Mu       float64 `json:"mu"`
	Phi      float64 `json:"phi"`
	Expected float64 `json:"expected"`
	G        float64 `json:"g"`
}

// Glicko2Update applies one match result (score 0, 0.5 or 1).
func Glicko2Update(player, opponent GlickoRating, score float64) GlickoUpdate {
	g := 1 / math.Sqrt(1+(3*opponent.Phi*opponent.Phi)/(math.Pi*math.Pi))
	expected := 1 / (1 + math.Exp(-g*(player.Mu-opponent.Mu)))
	v := 1 / (g * g * expected * (1 - expected))
	newPhi := 1 / math.Sqrt(1/(player.Phi*player.Phi)+1/v)
	newMu := player.Mu + newPhi*newPhi*g*(score-expected)
	return GlickoUpdate{Mu: round(newMu, 4), Phi: round(newPhi, 4), Expected: round(expected, 4), G: round(g, 4)}
}
