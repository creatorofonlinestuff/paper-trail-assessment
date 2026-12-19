// Vercel Go function: high-speed rubric aggregation.
//
// GET  -> engine health probe (used by the UI badge)
// POST -> criterion distributions, boundary calibration and cohort percentiles
package handler

import (
	"encoding/json"
	"net/http"

	"papertrail/go/rubricaggregator"
)

const maxBodyBytes = 1 << 20
const maxSubmissions = 5000

func Handler(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Content-Type-Options", "nosniff")

	if r.Method == http.MethodGet {
		_ = json.NewEncoder(w).Encode(map[string]any{
			"engine": "go",
			"ok":     true,
			"module": "rubric-aggregator",
		})
		return
	}
	if r.Method != http.MethodPost {
		w.Header().Set("Allow", "GET, POST")
		w.WriteHeader(http.StatusMethodNotAllowed)
		_ = json.NewEncoder(w).Encode(map[string]any{"error": "Use GET for health or POST to aggregate."})
		return
	}

	r.Body = http.MaxBytesReader(w, r.Body, maxBodyBytes)
	var request rubricaggregator.Request
	if err := json.NewDecoder(r.Body).Decode(&request); err != nil {
		w.WriteHeader(http.StatusBadRequest)
		_ = json.NewEncoder(w).Encode(map[string]any{"error": "Invalid JSON payload."})
		return
	}
	if len(request.Submissions) > maxSubmissions {
		w.WriteHeader(http.StatusRequestEntityTooLarge)
		_ = json.NewEncoder(w).Encode(map[string]any{"error": "At most 5000 submissions per request."})
		return
	}

	_ = json.NewEncoder(w).Encode(rubricaggregator.Aggregate(request.Submissions, request.Options))
}
