package psychometrics

// Advanced psychometric engines, mirroring
// src/lib/psychometrics/advancedPsychometrics.ts operation for operation so
// both implementations agree to 1e-9 (see advanced_test.go).
//
//   - MIRT ability MAP (Newton-Raphson, analytical Hessian & Fisher info)
//   - D-optimal CAT item selection + Sympson-Hetter exposure control
//   - G-DINA cognitive diagnosis fitted by EM over a Q-matrix
//   - person-fit statistics D_KL and l_z
//   - testlet response theory (marginal over the testlet effect)
//   - kernel test equating

import (
	"math"
	"sort"
)

func clamp01(value float64) float64 {
	return clamp(value, 0, 1)
}

// NormalPdf is the standard normal density.
func NormalPdf(z float64) float64 {
	return math.Exp(-0.5*z*z) / math.Sqrt(2*math.Pi)
}

// NormalCdf is the Abramowitz & Stegun 7.1.26 approximation (|error| < 1.5e-7),
// identical to the TypeScript constant for constant.
func NormalCdf(z float64) float64 {
	sign := 1.0
	if z < 0 {
		sign = -1
	}
	x := math.Abs(z)
	t := 1 / (1 + 0.2316419*x)
	poly := t * (0.319381530 + t*(-0.356563782+t*(1.781477937+t*(-1.821255978+t*1.330274429))))
	upper := 1 - NormalPdf(x)*poly
	if sign > 0 {
		return upper
	}
	return 1 - upper
}

/* ---------------- linear algebra ---------------- */

func identityMatrix(size int) [][]float64 {
	matrix := make([][]float64, size)
	for row := range matrix {
		matrix[row] = make([]float64, size)
		matrix[row][row] = 1
	}
	return matrix
}

// SolveLinearSystem solves A x = b by Gaussian elimination with partial pivoting.
func SolveLinearSystem(matrix [][]float64, rhs []float64) []float64 {
	n := len(rhs)
	a := make([][]float64, n)
	for row := range matrix {
		a[row] = append([]float64(nil), matrix[row]...)
	}
	b := append([]float64(nil), rhs...)
	for column := 0; column < n; column++ {
		pivot := column
		for row := column + 1; row < n; row++ {
			if math.Abs(a[row][column]) > math.Abs(a[pivot][column]) {
				pivot = row
			}
		}
		if math.Abs(a[pivot][column]) < 1e-12 {
			return nil
		}
		if pivot != column {
			a[pivot], a[column] = a[column], a[pivot]
			b[pivot], b[column] = b[column], b[pivot]
		}
		for row := column + 1; row < n; row++ {
			factor := a[row][column] / a[column][column]
			if factor == 0 {
				continue
			}
			for k := column; k < n; k++ {
				a[row][k] -= factor * a[column][k]
			}
			b[row] -= factor * b[column]
		}
	}
	x := make([]float64, n)
	for row := n - 1; row >= 0; row-- {
		total := b[row]
		for k := row + 1; k < n; k++ {
			total -= a[row][k] * x[k]
		}
		x[row] = total / a[row][row]
	}
	return x
}

// InvertMatrix inverts a square matrix via Gauss-Jordan with partial pivoting.
func InvertMatrix(matrix [][]float64) [][]float64 {
	n := len(matrix)
	a := make([][]float64, n)
	for row := 0; row < n; row++ {
		a[row] = make([]float64, 2*n)
		copy(a[row], matrix[row])
		a[row][n+row] = 1
	}
	for column := 0; column < n; column++ {
		pivot := column
		for row := column + 1; row < n; row++ {
			if math.Abs(a[row][column]) > math.Abs(a[pivot][column]) {
				pivot = row
			}
		}
		if math.Abs(a[pivot][column]) < 1e-12 {
			return nil
		}
		if pivot != column {
			a[pivot], a[column] = a[column], a[pivot]
		}
		lead := a[column][column]
		for k := 0; k < 2*n; k++ {
			a[column][k] /= lead
		}
		for row := 0; row < n; row++ {
			if row == column {
				continue
			}
			factor := a[row][column]
			if factor == 0 {
				continue
			}
			for k := 0; k < 2*n; k++ {
				a[row][k] -= factor * a[column][k]
			}
		}
	}
	inverse := make([][]float64, n)
	for row := range inverse {
		inverse[row] = a[row][n:]
	}
	return inverse
}

// Determinant is the LU determinant with partial pivoting; 0 when singular.
func Determinant(matrix [][]float64) float64 {
	n := len(matrix)
	if n == 0 {
		return 1
	}
	a := make([][]float64, n)
	for row := range matrix {
		a[row] = append([]float64(nil), matrix[row]...)
	}
	det := 1.0
	for column := 0; column < n; column++ {
		pivot := column
		for row := column + 1; row < n; row++ {
			if math.Abs(a[row][column]) > math.Abs(a[pivot][column]) {
				pivot = row
			}
		}
		if math.Abs(a[pivot][column]) < 1e-12 {
			return 0
		}
		if pivot != column {
			a[pivot], a[column] = a[column], a[pivot]
			det = -det
		}
		det *= a[column][column]
		for row := column + 1; row < n; row++ {
			factor := a[row][column] / a[column][column]
			if factor == 0 {
				continue
			}
			for k := column + 1; k < n; k++ {
				a[row][k] -= factor * a[column][k]
			}
		}
	}
	return det
}

// LCG is the deterministic 32-bit generator shared with the TypeScript port
// (numerical recipes constants) for reproducible exposure-control draws.
func LCG(seed uint32) func() float64 {
	state := seed
	return func() float64 {
		state = 1664525*state + 1013904223
		return float64(state) / 4294967296
	}
}

/* ---------------- MIRT MAP ---------------- */

// MirtItem is a multidimensional item: discrimination vector, intercept and
// optional guessing asymptote.
type MirtItem struct {
	A []float64 `json:"a"`
	D float64   `json:"d"`
	C *float64  `json:"c,omitempty"`
}

func (item MirtItem) guessing() float64 {
	if item.C == nil {
		return 0
	}
	return clamp(*item.C, 0, 0.499)
}

// MirtResponse is one scored response.
type MirtResponse struct {
	ItemIndex int  `json:"itemIndex"`
	Correct   bool `json:"correct"`
}

// MirtOptions configures the MAP prior and the solver.
type MirtOptions struct {
	PriorMean      []float64 `json:"priorMean,omitempty"`
	PriorPrecision []float64 `json:"priorPrecision,omitempty"`
	MaxIterations  int       `json:"maxIterations,omitempty"`
	Tolerance      float64   `json:"tolerance,omitempty"`
}

// MirtResult reports the MAP estimate and its posterior spread.
type MirtResult struct {
	Theta                   []float64   `json:"theta"`
	StandardErrors          []float64   `json:"standardErrors"`
	FisherInformation       [][]float64 `json:"fisherInformation"`
	Iterations              int         `json:"iterations"`
	Converged               bool        `json:"converged"`
	PosteriorLogLikelihood  float64     `json:"posteriorLogLikelihood"`
}

// MirtAbilityMap runs Newton-Raphson MAP for a multidimensional 2PL/3PL model.
func MirtAbilityMap(responses []MirtResponse, items []MirtItem, options MirtOptions) MirtResult {
	dims := 1
	if len(items) > 0 && len(items[0].A) > 1 {
		dims = len(items[0].A)
	}
	priorMean := options.PriorMean
	if priorMean == nil {
		priorMean = make([]float64, dims)
	}
	priorPrecision := options.PriorPrecision
	if priorPrecision == nil {
		priorPrecision = make([]float64, dims)
		for index := range priorPrecision {
			priorPrecision[index] = 1
		}
	}
	maxIterations := options.MaxIterations
	if maxIterations == 0 {
		maxIterations = 60
	}
	tolerance := options.Tolerance
	if tolerance == 0 {
		tolerance = 1e-9
	}
	theta := append([]float64(nil), priorMean...)

	fisher := identityMatrix(dims)
	posteriorLogLikelihood := 0.0
	iterations := 0
	converged := false

	for iteration := 0; iteration < maxIterations; iteration++ {
		iterations = iteration + 1
		gradient := make([]float64, dims)
		hessian := make([][]float64, dims)
		for row := range hessian {
			hessian[row] = make([]float64, dims)
		}
		fisher = make([][]float64, dims)
		for row := range fisher {
			fisher[row] = make([]float64, dims)
		}
		logPosterior := 0.0

		for index := 0; index < dims; index++ {
			diff := theta[index] - priorMean[index]
			gradient[index] -= priorPrecision[index] * diff
			hessian[index][index] -= priorPrecision[index]
			logPosterior -= 0.5 * priorPrecision[index] * diff * diff
		}

		for _, response := range responses {
			if response.ItemIndex < 0 || response.ItemIndex >= len(items) {
				continue
			}
			item := items[response.ItemIndex]
			c := item.guessing()
			eta := -item.D
			for k := 0; k < dims; k++ {
				if k < len(item.A) {
					eta += item.A[k] * theta[k]
				}
			}
			s := logistic(eta)
			sp := s * (1 - s)
			spp := sp * (1 - 2*s)
			p := c + (1-c)*s
			q := 1 - p
			if p <= 0 || q <= 0 {
				continue
			}
			u := 0.0
			if response.Correct {
				u = 1
			}
			dp := (1 - c) * sp
			dpp := (1 - c) * spp
			logPosterior += u*math.Log(p) + (1-u)*math.Log(q)

			gradCoefficient := dp * (u - p) / (p * q)
			hessCoefficient := dpp*(u-p)/(p*q) - dp*dp*(p*q+(u-p)*(q-p))/((p*q)*(p*q))
			fisherCoefficient := dp * dp / (p * q)

			for row := 0; row < dims; row++ {
				aRow := 0.0
				if row < len(item.A) {
					aRow = item.A[row]
				}
				gradient[row] += gradCoefficient * aRow
				for column := 0; column < dims; column++ {
					aColumn := 0.0
					if column < len(item.A) {
						aColumn = item.A[column]
					}
					hessian[row][column] += hessCoefficient * aRow * aColumn
					fisher[row][column] += fisherCoefficient * aRow * aColumn
				}
			}
		}

		step := SolveLinearSystem(hessian, gradient)
		if step == nil {
			break
		}
		maxStep := 0.0
		for k := 0; k < dims; k++ {
			theta[k] -= step[k]
			maxStep = math.Max(maxStep, math.Abs(step[k]))
		}
		posteriorLogLikelihood = logPosterior
		if maxStep < tolerance {
			converged = true
			break
		}
	}

	observed := make([][]float64, dims)
	for row := 0; row < dims; row++ {
		observed[row] = make([]float64, dims)
		for column := 0; column < dims; column++ {
			observed[row][column] = -hessianEntry(theta, responses, items, priorPrecision, row, column)
		}
	}
	standardErrors := make([]float64, dims)
	covariance := InvertMatrix(observed)
	for index := 0; index < dims; index++ {
		if covariance == nil {
			standardErrors[index] = math.Inf(1)
		} else {
			standardErrors[index] = math.Sqrt(math.Max(0, covariance[index][index]))
		}
	}
	return MirtResult{
		Theta:                  theta,
		StandardErrors:         standardErrors,
		FisherInformation:      fisher,
		Iterations:             iterations,
		Converged:              converged,
		PosteriorLogLikelihood: posteriorLogLikelihood,
	}
}

func hessianEntry(theta []float64, responses []MirtResponse, items []MirtItem, priorPrecision []float64, row, column int) float64 {
	dims := len(theta)
	value := 0.0
	if row == column {
		value = -priorPrecision[row]
	}
	for _, response := range responses {
		if response.ItemIndex < 0 || response.ItemIndex >= len(items) {
			continue
		}
		item := items[response.ItemIndex]
		c := item.guessing()
		eta := -item.D
		for k := 0; k < dims; k++ {
			if k < len(item.A) {
				eta += item.A[k] * theta[k]
			}
		}
		s := logistic(eta)
		sp := s * (1 - s)
		spp := sp * (1 - 2*s)
		p := c + (1-c)*s
		q := 1 - p
		if p <= 0 || q <= 0 {
			continue
		}
		u := 0.0
		if response.Correct {
			u = 1
		}
		dp := (1 - c) * sp
		dpp := (1 - c) * spp
		hessCoefficient := dpp*(u-p)/(p*q) - dp*dp*(p*q+(u-p)*(q-p))/((p*q)*(p*q))
		aRow, aColumn := 0.0, 0.0
		if row < len(item.A) {
			aRow = item.A[row]
		}
		if column < len(item.A) {
			aColumn = item.A[column]
		}
		value += hessCoefficient * aRow * aColumn
	}
	return value
}

/* ---------------- D-optimal CAT & Sympson-Hetter ---------------- */

// DesignItem is a calibrated item used for adaptive selection.
type DesignItem struct {
	ID string    `json:"id"`
	A  []float64 `json:"a"`
	D  float64   `json:"d,omitempty"`
	C  *float64  `json:"c,omitempty"`
}

// ItemFisherMatrix is the 3PL Fisher information matrix at theta.
func ItemFisherMatrix(theta []float64, item DesignItem) [][]float64 {
	dims := len(theta)
	c := 0.0
	if item.C != nil {
		c = clamp(*item.C, 0, 0.499)
	}
	eta := -item.D
	for k := 0; k < dims; k++ {
		if k < len(item.A) {
			eta += item.A[k] * theta[k]
		}
	}
	s := logistic(eta)
	p := c + (1-c)*s
	q := 1 - p
	coefficient := 0.0
	if p > 0 && q > 0 {
		dp := (1 - c) * s * (1 - s)
		coefficient = dp * dp / (p * q)
	}
	matrix := make([][]float64, dims)
	for row := range matrix {
		matrix[row] = make([]float64, dims)
		for column := range matrix[row] {
			aRow, aColumn := 0.0, 0.0
			if row < len(item.A) {
				aRow = item.A[row]
			}
			if column < len(item.A) {
				aColumn = item.A[column]
			}
			matrix[row][column] = coefficient * aRow * aColumn
		}
	}
	return matrix
}

// DOptimalResult is the selected item and its determinant criterion.
type DOptimalResult struct {
	ItemID      string  `json:"itemId"`
	Determinant float64 `json:"determinant"`
	Criterion   float64 `json:"criterion"`
}

// DOptimalSelect maximizes det(F + I_j) with F the administered Fisher sum
// plus the N(0, I) ability prior.
func DOptimalSelect(theta []float64, items []DesignItem, administeredIDs []string) DOptimalResult {
	dims := len(theta)
	if dims < 1 {
		dims = 1
	}
	administered := map[string]bool{}
	for _, id := range administeredIDs {
		administered[id] = true
	}
	base := identityMatrix(dims)
	for _, item := range items {
		if !administered[item.ID] {
			continue
		}
		info := ItemFisherMatrix(theta, item)
		for row := 0; row < dims; row++ {
			for column := 0; column < dims; column++ {
				base[row][column] += info[row][column]
			}
		}
	}
	best := DOptimalResult{Determinant: 0, Criterion: math.Inf(-1)}
	for _, item := range items {
		if administered[item.ID] {
			continue
		}
		info := ItemFisherMatrix(theta, item)
		combined := make([][]float64, dims)
		for row := range combined {
			combined[row] = make([]float64, dims)
			for column := range combined[row] {
				combined[row][column] = base[row][column] + info[row][column]
			}
		}
		det := Determinant(combined)
		if det > best.Criterion {
			best = DOptimalResult{ItemID: item.ID, Determinant: det, Criterion: det}
		}
	}
	return best
}

// SympsonHetterInput configures exposure-controlled selection.
type SympsonHetterInput struct {
	Theta          []float64       `json:"theta"`
	Items          []DesignItem    `json:"items"`
	AdministeredIDs []string       `json:"administeredIds,omitempty"`
	ExposureRates  map[string]float64 `json:"exposureRates"`
	MaxRate        float64         `json:"maxRate,omitempty"`
	Random         func() float64  `json:"-"`
}

// SympsonHetterResult reports the decision and the skipped candidates.
type SympsonHetterResult struct {
	ItemID              string   `json:"itemId"`
	ExposureProbability float64  `json:"exposureProbability"`
	SkippedItemIDs      []string `json:"skippedItemIds"`
}

// SympsonHetterSelect administers an item with probability min(1, r_max / r_k).
func SympsonHetterSelect(input SympsonHetterInput) SympsonHetterResult {
	maxRate := input.MaxRate
	if maxRate <= 0 {
		maxRate = 0.2
	}
	administered := append([]string(nil), input.AdministeredIDs...)
	ranked := []DesignItem{}
	pool := append([]DesignItem(nil), input.Items...)
	for len(pool) > 0 {
		choice := DOptimalSelect(input.Theta, pool, administered)
		if choice.ItemID == "" {
			break
		}
		for _, item := range pool {
			if item.ID == choice.ItemID {
				ranked = append(ranked, item)
				break
			}
		}
		next := pool[:0]
		for _, item := range pool {
			if item.ID != choice.ItemID {
				next = append(next, item)
			}
		}
		pool = next
	}
	skipped := []string{}
	for _, candidate := range ranked {
		exposure := clamp(input.ExposureRates[candidate.ID], 0, 1)
		exposureProbability := 1.0
		if exposure > 0 {
			exposureProbability = math.Min(1, maxRate/exposure)
		}
		if input.Random() < exposureProbability {
			return SympsonHetterResult{ItemID: candidate.ID, ExposureProbability: exposureProbability, SkippedItemIDs: skipped}
		}
		skipped = append(skipped, candidate.ID)
	}
	return SympsonHetterResult{ExposureProbability: 0, SkippedItemIDs: skipped}
}

/* ---------------- G-DINA EM ---------------- */

// GDinaOptions bounds the EM loop.
type GDinaOptions struct {
	MaxIterations int     `json:"maxIterations,omitempty"`
	Tolerance     float64 `json:"tolerance,omitempty"`
}

// GDinaResult is the fitted cognitive diagnosis model.
type GDinaResult struct {
	Slip              []float64   `json:"slip"`
	Guess             []float64   `json:"guess"`
	Prevalence        []float64   `json:"prevalence"`
	AttributeMastery  [][]float64 `json:"attributeMastery"`
	Classification    [][]int     `json:"classification"`
	LogLikelihood     float64     `json:"logLikelihood"`
	Iterations        int         `json:"iterations"`
	Converged         bool        `json:"converged"`
	AIC               float64     `json:"aic"`
	BIC               float64     `json:"bic"`
}

// GDinaEm fits the identity-link G-DINA with EM over the Q-matrix.
func GDinaEm(qMatrix [][]int, responses [][]int, options GDinaOptions) GDinaResult {
	items := len(qMatrix)
	students := len(responses)
	attributes := 0
	if items > 0 {
		attributes = len(qMatrix[0])
	}
	patterns := 1 << attributes
	maxIterations := options.MaxIterations
	if maxIterations == 0 {
		maxIterations = 500
	}
	tolerance := options.Tolerance
	if tolerance == 0 {
		tolerance = 1e-8
	}

	eta := make([][]bool, items)
	for item := 0; item < items; item++ {
		eta[item] = make([]bool, patterns)
		for pattern := 0; pattern < patterns; pattern++ {
			mastered := true
			for k := 0; k < attributes; k++ {
				if qMatrix[item][k] != 0 && (pattern>>k)&1 != 1 {
					mastered = false
					break
				}
			}
			eta[item][pattern] = mastered
		}
	}

	slip := make([]float64, items)
	guess := make([]float64, items)
	for item := range slip {
		slip[item] = 0.2
		guess[item] = 0.2
	}
	prevalence := make([]float64, patterns)
	for pattern := range prevalence {
		prevalence[pattern] = 1 / float64(patterns)
	}
	logLikelihood := math.Inf(-1)
	iterations := 0
	converged := false

	for iteration := 0; iteration < maxIterations; iteration++ {
		iterations = iteration + 1
		weights := make([][]float64, students)
		totalLogLikelihood := 0.0
		for student := 0; student < students; student++ {
			row := make([]float64, patterns)
			for pattern := range row {
				row[pattern] = math.Log(math.Max(prevalence[pattern], 1e-300))
			}
			for item := 0; item < items; item++ {
				x := 0.0
				if responses[student][item] != 0 {
					x = 1
				}
				for pattern := 0; pattern < patterns; pattern++ {
					correct := guess[item]
					if eta[item][pattern] {
						correct = guess[item] + (1-slip[item]-guess[item])
					}
					probability := clamp(correct, 1e-12, 1-1e-12)
					if x == 1 {
						row[pattern] += math.Log(probability)
					} else {
						row[pattern] += math.Log(1 - probability)
					}
				}
			}
			maxLog := math.Inf(-1)
			for pattern := 0; pattern < patterns; pattern++ {
				maxLog = math.Max(maxLog, row[pattern])
			}
			sum := 0.0
			for pattern := 0; pattern < patterns; pattern++ {
				row[pattern] = math.Exp(row[pattern] - maxLog)
				sum += row[pattern]
			}
			totalLogLikelihood += maxLog + math.Log(sum)
			weights[student] = make([]float64, patterns)
			for pattern := range row {
				weights[student][pattern] = row[pattern] / sum
			}
		}

		nextPrevalence := make([]float64, patterns)
		for student := 0; student < students; student++ {
			for pattern := 0; pattern < patterns; pattern++ {
				nextPrevalence[pattern] += weights[student][pattern]
			}
		}
		for pattern := 0; pattern < patterns; pattern++ {
			nextPrevalence[pattern] = math.Max(1e-12, nextPrevalence[pattern]/math.Max(1, float64(students)))
		}
		prevalenceSum := 0.0
		for _, value := range nextPrevalence {
			prevalenceSum += value
		}
		for pattern := range nextPrevalence {
			nextPrevalence[pattern] /= prevalenceSum
		}

		nextSlip := append([]float64(nil), slip...)
		nextGuess := append([]float64(nil), guess...)
		for item := 0; item < items; item++ {
			masteredWeight, masteredCorrect := 0.0, 0.0
			notMasteredWeight, notMasteredCorrect := 0.0, 0.0
			for student := 0; student < students; student++ {
				x := 0.0
				if responses[student][item] != 0 {
					x = 1
				}
				for pattern := 0; pattern < patterns; pattern++ {
					weight := weights[student][pattern]
					if eta[item][pattern] {
						masteredWeight += weight
						masteredCorrect += weight * x
					} else {
						notMasteredWeight += weight
						notMasteredCorrect += weight * x
					}
				}
			}
			if masteredWeight > 1e-9 {
				nextSlip[item] = 1 - masteredCorrect/masteredWeight
			}
			if notMasteredWeight > 1e-9 {
				nextGuess[item] = notMasteredCorrect / notMasteredWeight
			}
			nextSlip[item] = clamp(nextSlip[item], 1e-4, 1-1e-4)
			nextGuess[item] = clamp(nextGuess[item], 1e-4, 1-1e-4)
		}

		change := 0.0
		for item := 0; item < items; item++ {
			change = math.Max(change, math.Abs(nextSlip[item]-slip[item]))
			change = math.Max(change, math.Abs(nextGuess[item]-guess[item]))
		}
		for pattern := 0; pattern < patterns; pattern++ {
			change = math.Max(change, math.Abs(nextPrevalence[pattern]-prevalence[pattern]))
		}

		slip = nextSlip
		guess = nextGuess
		prevalence = nextPrevalence
		logLikelihood = totalLogLikelihood

		if change < tolerance {
			converged = true
			break
		}
	}

	attributeMastery := make([][]float64, students)
	classification := make([][]int, students)
	for student := 0; student < students; student++ {
		row := make([]float64, patterns)
		for pattern := range row {
			row[pattern] = math.Log(math.Max(prevalence[pattern], 1e-300))
		}
		for item := 0; item < items; item++ {
			x := 0.0
			if responses[student][item] != 0 {
				x = 1
			}
			for pattern := 0; pattern < patterns; pattern++ {
				correct := guess[item]
				if eta[item][pattern] {
					correct = guess[item] + (1-slip[item]-guess[item])
				}
				probability := clamp(correct, 1e-12, 1-1e-12)
				if x == 1 {
					row[pattern] += math.Log(probability)
				} else {
					row[pattern] += math.Log(1 - probability)
				}
			}
		}
		maxLog := math.Inf(-1)
		for pattern := 0; pattern < patterns; pattern++ {
			maxLog = math.Max(maxLog, row[pattern])
		}
		sum := 0.0
		for pattern := 0; pattern < patterns; pattern++ {
			row[pattern] = math.Exp(row[pattern] - maxLog)
			sum += row[pattern]
		}
		posterior := make([]float64, patterns)
		for pattern := range row {
			posterior[pattern] = row[pattern] / sum
		}
		mastery := make([]float64, attributes)
		for k := 0; k < attributes; k++ {
			for pattern := 0; pattern < patterns; pattern++ {
				if (pattern>>k)&1 == 1 {
					mastery[k] += posterior[pattern]
				}
			}
		}
		attributeMastery[student] = mastery
		classification[student] = make([]int, attributes)
		for k, value := range mastery {
			if value >= 0.5 {
				classification[student][k] = 1
			}
		}
	}

	parameters := float64(2*items + patterns - 1)
	aic := -2*logLikelihood + 2*parameters
	bic := -2*logLikelihood + math.Log(math.Max(1, float64(students)))*parameters

	return GDinaResult{
		Slip:             slip,
		Guess:            guess,
		Prevalence:       prevalence,
		AttributeMastery: attributeMastery,
		Classification:   classification,
		LogLikelihood:    logLikelihood,
		Iterations:       iterations,
		Converged:        converged,
		AIC:              aic,
		BIC:              bic,
	}
}

/* ---------------- person fit ---------------- */

// PersonFitItemResponse is one scored response with its calibration.
type PersonFitItemResponse struct {
	Correct bool    `json:"correct"`
	A       float64 `json:"a"`
	B       float64 `json:"b"`
	C       float64 `json:"c,omitempty"`
}

// PersonFitResult reports l_z and D_KL.
type PersonFitResult struct {
	LogLikelihood           float64 `json:"logLikelihood"`
	ExpectedLogLikelihood   float64 `json:"expectedLogLikelihood"`
	VarianceLogLikelihood   float64 `json:"varianceLogLikelihood"`
	Lz                      float64 `json:"lz"`
	Kl                      float64 `json:"kl"`
	LzFlag                  bool    `json:"lzFlag"`
	KlFlag                  bool    `json:"klFlag"`
}

// PersonFit computes l_z (Drasgow) and the KL divergence between the observed
// and model response vectors.
func PersonFit(theta float64, responses []PersonFitItemResponse) PersonFitResult {
	logLikelihood, expected, variance, kl := 0.0, 0.0, 0.0, 0.0
	for _, response := range responses {
		c := clamp(response.C, 0, 0.499)
		p := clamp(c+(1-c)*logistic(IRT_D()*response.A*(theta-response.B)), 1e-12, 1-1e-12)
		q := 1 - p
		u := 0.0
		if response.Correct {
			u = 1
		}
		logLikelihood += u*math.Log(p) + (1-u)*math.Log(q)
		expected += p*math.Log(p) + q*math.Log(q)
		logit := math.Log(p / q)
		variance += p * q * logit * logit
		if u == 1 {
			kl += math.Log(1 / p)
		} else {
			kl += math.Log(1 / q)
		}
	}
	sd := math.Sqrt(variance)
	lz := 0.0
	if sd > 0 {
		lz = (logLikelihood - expected) / sd
	}
	return PersonFitResult{
		LogLikelihood:         logLikelihood,
		ExpectedLogLikelihood: expected,
		VarianceLogLikelihood: variance,
		Lz:                    lz,
		Kl:                    kl,
		LzFlag:                lz < -2,
		KlFlag:                kl > 0.5,
	}
}

/* ---------------- testlet response theory ---------------- */

func simpsonIntegrate(lower, upper float64, intervals int, fn func(float64) float64) float64 {
	even := intervals
	if even%2 != 0 {
		even++
	}
	h := (upper - lower) / float64(even)
	total := fn(lower) + fn(upper)
	for index := 1; index < even; index++ {
		weight := 4.0
		if index%2 == 0 {
			weight = 2
		}
		total += fn(lower+float64(index)*h) * weight
	}
	return total * h / 3
}

// TestletMarginalProbability integrates the testlet effect N(0, sigma^2).
func TestletMarginalProbability(theta, a, b, sigma float64, intervals int) float64 {
	if intervals <= 0 {
		intervals = 80
	}
	if sigma <= 0 {
		return logistic(IRT_D() * a * (theta - b))
	}
	lower, upper := -5*sigma, 5*sigma
	return simpsonIntegrate(lower, upper, intervals, func(gamma float64) float64 {
		return logistic(IRT_D()*a*(theta-b-gamma)) * NormalPdf(gamma/sigma) / sigma
	})
}

// TestletMarginalLogLikelihood marginalizes items sharing one testlet effect.
func TestletMarginalLogLikelihood(theta float64, a, b []float64, sigma float64, intervals int) float64 {
	if intervals <= 0 {
		intervals = 80
	}
	if sigma <= 0 {
		total := 0.0
		for index := range a {
			total += math.Log(logistic(IRT_D() * a[index] * (theta - b[index])))
		}
		return total
	}
	lower, upper := -5*sigma, 5*sigma
	return math.Log(simpsonIntegrate(lower, upper, intervals, func(gamma float64) float64 {
		product := NormalPdf(gamma/sigma) / sigma
		for index := range a {
			product *= logistic(IRT_D() * a[index] * (theta - b[index] - gamma))
		}
		return product
	}))
}

/* ---------------- kernel equating ---------------- */

// ScoreDistribution is a raw-score count table.
type ScoreDistribution struct {
	Scores []float64 `json:"scores"`
	Counts []float64 `json:"counts"`
}

// EquatedScore pairs an X score with its equated Y score.
type EquatedScore struct {
	Score   float64 `json:"score"`
	Equated float64 `json:"equated"`
}

func silvermanBandwidth(scores, counts []float64) float64 {
	total := 0.0
	for _, value := range counts {
		total += value
	}
	if total <= 1 {
		return 0.5
	}
	mean := 0.0
	for index := range scores {
		mean += scores[index] * counts[index]
	}
	mean /= total
	variance := 0.0
	for index := range scores {
		variance += counts[index] * (scores[index] - mean) * (scores[index] - mean)
	}
	variance /= total - 1
	sd := math.Sqrt(variance)

	expanded := []float64{}
	for index := range scores {
		for count := 0; count < int(counts[index]); count++ {
			expanded = append(expanded, scores[index])
		}
	}
	sort.Float64s(expanded)
	quantile := func(q float64) float64 {
		position := int(math.Round(q * float64(len(expanded)-1)))
		if position < 0 {
			position = 0
		}
		if position > len(expanded)-1 {
			position = len(expanded) - 1
		}
		return expanded[position]
	}
	iqr := quantile(0.75) - quantile(0.25)
	scale := math.Inf(1)
	if sd > 0 {
		scale = math.Min(scale, sd)
	}
	if iqr > 0 {
		scale = math.Min(scale, iqr/1.34)
	}
	if math.IsInf(scale, 1) {
		scale = 1
	}
	bandwidth := 0.9 * scale * math.Pow(math.Max(2, total), -0.2)
	if bandwidth > 0 {
		return bandwidth
	}
	return 0.5
}

func kernelCdf(t float64, scores, proportions []float64, bandwidth float64) float64 {
	total := 0.0
	for index := range scores {
		total += proportions[index] * NormalCdf((t-scores[index])/bandwidth)
	}
	return total
}

// KernelEquate equates X to Y with Gaussian kernels and Silverman bandwidths.
func KernelEquate(x, y ScoreDistribution, bandwidthX, bandwidthY float64, maxIterations int) []EquatedScore {
	xTotal, yTotal := 0.0, 0.0
	for _, value := range x.Counts {
		xTotal += value
	}
	for _, value := range y.Counts {
		yTotal += value
	}
	if xTotal == 0 {
		xTotal = 1
	}
	if yTotal == 0 {
		yTotal = 1
	}
	xProportions := make([]float64, len(x.Counts))
	for index, value := range x.Counts {
		xProportions[index] = value / xTotal
	}
	yProportions := make([]float64, len(y.Counts))
	for index, value := range y.Counts {
		yProportions[index] = value / yTotal
	}
	hx := bandwidthX
	if hx <= 0 {
		hx = silvermanBandwidth(x.Scores, x.Counts)
	}
	hy := bandwidthY
	if hy <= 0 {
		hy = silvermanBandwidth(y.Scores, y.Counts)
	}
	if maxIterations <= 0 {
		maxIterations = 200
	}
	yMin, yMax := math.Inf(1), math.Inf(-1)
	for _, score := range y.Scores {
		yMin = math.Min(yMin, score)
		yMax = math.Max(yMax, score)
	}
	yMin -= 6 * hy
	yMax += 6 * hy

	equated := make([]EquatedScore, len(x.Scores))
	for index, score := range x.Scores {
		target := kernelCdf(score, x.Scores, xProportions, hx)
		value := 0.0
		switch {
		case target <= 0:
			value = yMin
		case target >= 1:
			value = yMax
		default:
			lower, upper := yMin, yMax
			for iteration := 0; iteration < maxIterations; iteration++ {
				mid := (lower + upper) / 2
				if kernelCdf(mid, y.Scores, yProportions, hy) < target {
					lower = mid
				} else {
					upper = mid
				}
				if upper-lower < 1e-12 {
					break
				}
			}
			value = (lower + upper) / 2
		}
		equated[index] = EquatedScore{Score: score, Equated: value}
	}
	return equated
}
