// Vercel Go function: native psychometric model service.
//
// GET  -> engine health probe (used by the UI status strip)
// POST -> {"model": "...", "input": {...}} dispatched to the Go port of
//         src/lib/psychometrics/assessmentModels.ts
package handler

import (
	"encoding/json"
	"net/http"

	"papertrail/go/psychometrics"
)

const maxPsychometricsBodyBytes = 1 << 20

type request struct {
	Model string `json:"model"`
	Input struct {
		Theta       float64                       `json:"theta"`
		A           float64                       `json:"a"`
		B           float64                       `json:"b"`
		C           float64                       `json:"c"`
		Thresholds  []float64                     `json:"thresholds"`
		Items       []psychometrics.Item          `json:"items"`
		Administered []string                     `json:"administered"`
		Responses   []psychometrics.EapItemResponse `json:"responses"`
		Options     psychometrics.EapOptions      `json:"options"`
		Matrix      [][]float64                   `json:"matrix"`
		Loadings    []float64                     `json:"loadings"`
		Residuals   []float64                     `json:"residualVariances"`
		ItemScores  []float64                     `json:"itemScores"`
		TotalScores []float64                     `json:"totalScores"`
		Strata      []psychometrics.MHStratum     `json:"strata"`
		Weights     []float64                     `json:"weights"`
		Anchors     []float64                     `json:"anchors"`
		Player      psychometrics.GlickoRating    `json:"player"`
		Opponent    psychometrics.GlickoRating    `json:"opponent"`
		Score       float64                       `json:"score"`

		ThetaVector            []float64                            `json:"thetaVector"`
		MirtItems              []psychometrics.MirtItem             `json:"mirtItems"`
		MirtResponses          []psychometrics.MirtResponse         `json:"mirtResponses"`
		MirtOptions            psychometrics.MirtOptions            `json:"mirtOptions"`
		DesignItems            []psychometrics.DesignItem           `json:"designItems"`
		ExposureRates          map[string]float64                   `json:"exposureRates"`
		MaxRate                float64                              `json:"maxRate"`
		RandomSeed             uint32                               `json:"randomSeed"`
		QMatrix                [][]int                              `json:"qMatrix"`
		DichotomousResponses   [][]int                              `json:"dichotomousResponses"`
		MaxIterations          int                                  `json:"maxIterations"`
		Tolerance              float64                              `json:"tolerance"`
		PersonFitResponses     []psychometrics.PersonFitItemResponse `json:"personFitResponses"`
		Sigma                  float64                              `json:"sigma"`
		Intervals              int                                  `json:"intervals"`
		X                      psychometrics.ScoreDistribution     `json:"x"`
		Y                      psychometrics.ScoreDistribution     `json:"y"`
		BandwidthX             float64                              `json:"bandwidthX"`
		BandwidthY             float64                              `json:"bandwidthY"`
	} `json:"input"`
}

func Handler(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Content-Type-Options", "nosniff")

	if r.Method == http.MethodGet {
		_ = json.NewEncoder(w).Encode(map[string]any{
			"engine": "go",
			"ok":     true,
			"module": "psychometrics",
			"models": []string{
				"irt_1pl", "irt_2pl", "irt_3pl", "graded_response", "grm_expected",
				"item_information", "mfi_select", "eap_ability", "cronbach_alpha",
				"mcdonald_omega", "point_biserial", "mantel_haenszel", "tcc_expected",
				"angoff_boundaries", "glicko2", "mirt_map", "d_optimal",
				"sympson_hetter", "g_dina", "person_fit", "testlet", "kernel_equate",
			},
		})
		return
	}
	if r.Method != http.MethodPost {
		w.Header().Set("Allow", "GET, POST")
		w.WriteHeader(http.StatusMethodNotAllowed)
		_ = json.NewEncoder(w).Encode(map[string]any{"error": "Use GET for health or POST to compute a model."})
		return
	}

	r.Body = http.MaxBytesReader(w, r.Body, maxPsychometricsBodyBytes)
	var req request
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		w.WriteHeader(http.StatusBadRequest)
		_ = json.NewEncoder(w).Encode(map[string]any{"error": "Invalid JSON payload."})
		return
	}

	input := req.Input
	var result any
	switch req.Model {
	case "irt_1pl":
		result = map[string]any{"probability": psychometrics.IRT1PLProbability(input.Theta, input.B)}
	case "irt_2pl":
		result = map[string]any{"probability": psychometrics.IRT2PLProbability(input.Theta, input.A, input.B)}
	case "irt_3pl":
		result = map[string]any{"probability": psychometrics.IRT3PLProbability(input.Theta, input.A, input.B, input.C)}
	case "graded_response":
		result = map[string]any{"probabilities": psychometrics.GradedResponseProbabilities(input.Theta, input.A, input.Thresholds)}
	case "grm_expected":
		result = map[string]any{"expectedScore": psychometrics.GRMExpectedScore(input.Theta, input.A, input.Thresholds)}
	case "item_information":
		result = map[string]any{
			"information": psychometrics.ItemInformation(input.Theta, input.A, input.B, input.C),
			"standardError": psychometrics.StandardErrorOfTheta(
				psychometrics.ItemInformation(input.Theta, input.A, input.B, input.C)),
		}
	case "mfi_select":
		result = psychometrics.MFISelectItem(input.Theta, input.Items, input.Administered)
	case "eap_ability":
		result = psychometrics.EAPAbility(input.Responses, input.Options)
	case "cronbach_alpha":
		result = psychometrics.CronbachAlpha(input.Matrix)
	case "mcdonald_omega":
		result = map[string]any{"omega": psychometrics.McDonaldOmega(input.Loadings, input.Residuals)}
	case "point_biserial":
		result = map[string]any{"rpbis": psychometrics.PointBiserial(input.ItemScores, input.TotalScores)}
	case "mantel_haenszel":
		result = psychometrics.MantelHaenszel(input.Strata)
	case "tcc_expected":
		result = map[string]any{"expectedScore": psychometrics.TCCExpectedScore(input.Theta, input.Items, input.Weights)}
	case "angoff_boundaries":
		result = map[string]any{"boundaries": psychometrics.AngoffBoundaries(input.Items, input.Anchors, input.Weights)}
	case "glicko2":
		result = psychometrics.Glicko2Update(input.Player, input.Opponent, input.Score)
	case "mirt_map":
		result = psychometrics.MirtAbilityMap(input.MirtResponses, input.MirtItems, input.MirtOptions)
	case "d_optimal":
		result = psychometrics.DOptimalSelect(input.ThetaVector, input.DesignItems, input.Administered)
	case "sympson_hetter":
		result = psychometrics.SympsonHetterSelect(psychometrics.SympsonHetterInput{
			Theta:           input.ThetaVector,
			Items:           input.DesignItems,
			AdministeredIDs: input.Administered,
			ExposureRates:   input.ExposureRates,
			MaxRate:         input.MaxRate,
			Random:          psychometrics.LCG(input.RandomSeed),
		})
	case "g_dina":
		result = psychometrics.GDinaEm(input.QMatrix, input.DichotomousResponses, psychometrics.GDinaOptions{
			MaxIterations: input.MaxIterations,
			Tolerance:     input.Tolerance,
		})
	case "person_fit":
		result = psychometrics.PersonFit(input.Theta, input.PersonFitResponses)
	case "testlet":
		result = map[string]any{
			"probability": psychometrics.TestletMarginalProbability(input.Theta, input.A, input.B, input.Sigma, input.Intervals),
			"logLikelihood": psychometrics.TestletMarginalLogLikelihood(
				input.Theta, []float64{input.A}, []float64{input.B}, input.Sigma, input.Intervals),
		}
	case "kernel_equate":
		result = psychometrics.KernelEquate(input.X, input.Y, input.BandwidthX, input.BandwidthY, input.MaxIterations)
	default:
		w.WriteHeader(http.StatusBadRequest)
		_ = json.NewEncoder(w).Encode(map[string]any{"error": "Unknown model: " + req.Model})
		return
	}

	_ = json.NewEncoder(w).Encode(map[string]any{"model": req.Model, "engine": "go", "result": result})
}
