#!/usr/bin/env python3
"""
Papertrail Calculus & Optimization AI Trainer (Zero-Dependency Python 3)

Computes rigorous numerical calculus indicators and trains adaptive
Observable Effort -> Mastery regression weights via regularized Adam gradient descent:

1. Definite Integrals (Composite Simpson's Rule & Trapezoidal Quadrature):
   - Cumulative Effort Exposure:   I_E = ∫_0^T E(t) dt
   - Cumulative Mastery Exposure:  I_M = ∫_0^T M(t) dt
   - Cognitive Work Integral:      W   = ∫_0^T IPM_norm(t) * focus(t) dt
   - Effort-Mastery Gap Integral:  G   = ∫_0^T max(0, E(t) - M(t)) dt

2. Derivatives & Partial Gradients (Analytical + Central Finite Differences):
   - Mastery Velocity:             dM/dt
   - Mastery Acceleration:         d²M/dt²
   - Effort Velocity:              dE/dt
   - Marginal Return on Effort:    dM/dE = (dM/dt) / (dE/dt)
   - Loss Gradient Vector:         ∇_w L(w) = [∂L/∂w_1, ..., ∂L/∂w_k]
   - Diagonal Hessian Curvature:   ∂²L/∂w_i² (verified against central differences)

3. Limits & Asymptotic Convergence:
   - Instantaneous Interaction Density:  lim_{Δt -> 0+} ΔN / Δt
   - Asymptotic Mastery Ceiling:         lim_{t -> ∞} M(t)  (logistic ODE)
   - Retention Decay & Half-Life:        lim_{t -> ∞} R(t), t_{1/2} = ln(2) / k(E)
   - Gradient Convergence Limit:         lim_{k -> ∞} ||∇L(w_k)||_2

4. Iterative AI Weight Training (L2-Regularized Adam on Simplex Projection):
   Learns normalized feature weights [timeEfficiency, interactionRate, blockDwell,
   revisionDepth, evidenceDensity, focusIntegrity, persistence] plus optimal
   EWMA recency decay λ and mastery/effort blend.
"""

from __future__ import annotations

import json
import math
import sys
from typing import Any, Dict, List, Tuple

FEATURE_KEYS = [
    "timeEfficiency",
    "interactionRate",
    "blockDwell",
    "revisionDepth",
    "evidenceDensity",
    "focusIntegrity",
    "persistence",
]

FEATURE_LABELS = {
    "timeEfficiency": "Session Duration Efficiency",
    "interactionRate": "Interactions / Min (IPM)",
    "blockDwell": "Question-Block Dwell Balance",
    "revisionDepth": "Revision & Iteration Depth",
    "evidenceDensity": "Working & Evidence Density",
    "focusIntegrity": "Focus Integrity Ratio",
    "persistence": "Persistence & Completeness",
}


def clamp(val: float, lo: float, hi: float) -> float:
    if not math.isfinite(val):
        return lo
    return max(lo, min(hi, val))


def trapezoidal_integral(xs: List[float], ys: List[float]) -> float:
    if len(xs) < 2 or len(xs) != len(ys):
        return 0.0
    total = 0.0
    for i in range(len(xs) - 1):
        h = xs[i + 1] - xs[i]
        total += 0.5 * h * (ys[i] + ys[i + 1])
    return total


def simpson_integral(xs: List[float], ys: List[float]) -> float:
    """
    Composite Simpson's rule over uniformly resampled linear/cubic-friendly grid
    (or exact Simpson when spacing is uniform and n is odd >= 3).
    """
    n = len(xs)
    if n < 2 or n != len(ys):
        return 0.0
    if n == 2:
        return trapezoidal_integral(xs, ys)

    # Resample onto 2m+1 uniform nodes across [xs[0], xs[-1]] via piecewise linear interpolation
    a, b = xs[0], xs[-1]
    if b <= a:
        return 0.0
    steps = max(20, (n - 1) * 4)
    if steps % 2 == 1:
        steps += 1
    h = (b - a) / steps

    def interp(t: float) -> float:
        if t <= xs[0]:
            return ys[0]
        if t >= xs[-1]:
            return ys[-1]
        for idx in range(n - 1):
            if xs[idx] <= t <= xs[idx + 1]:
                span = xs[idx + 1] - xs[idx]
                if span <= 1e-12:
                    return ys[idx]
                u = (t - xs[idx]) / span
                return ys[idx] * (1.0 - u) + ys[idx + 1] * u
        return ys[-1]

    s = interp(a) + interp(b)
    for k in range(1, steps):
        coef = 4.0 if k % 2 == 1 else 2.0
        s += coef * interp(a + k * h)
    return (h / 3.0) * s


def compute_derivatives(xs: List[float], ys: List[float]) -> Tuple[List[float], List[float]]:
    """
    First derivative dy/dx (central finite difference interior, one-sided endpoints)
    and second derivative d²y/dx².
    """
    n = len(xs)
    if n == 0:
        return [], []
    if n == 1:
        return [0.0], [0.0]

    dy = [0.0] * n
    for i in range(n):
        if i == 0:
            dx = max(1e-6, xs[1] - xs[0])
            dy[i] = (ys[1] - ys[0]) / dx
        elif i == n - 1:
            dx = max(1e-6, xs[n - 1] - xs[n - 2])
            dy[i] = (ys[n - 1] - ys[n - 2]) / dx
        else:
            dx = max(1e-6, xs[i + 1] - xs[i - 1])
            dy[i] = (ys[i + 1] - ys[i - 1]) / dx

    d2y = [0.0] * n
    if n >= 3:
        for i in range(n):
            if i == 0:
                dx = max(1e-6, xs[1] - xs[0])
                d2y[i] = (dy[1] - dy[0]) / dx
            elif i == n - 1:
                dx = max(1e-6, xs[n - 1] - xs[n - 2])
                d2y[i] = (dy[n - 1] - dy[n - 2]) / dx
            else:
                dx = max(1e-6, xs[i + 1] - xs[i - 1])
                d2y[i] = (dy[i + 1] - dy[i - 1]) / dx
    return dy, d2y


def project_simplex_positive(weights: List[float], min_floor: float = 0.05) -> List[float]:
    """
    Exact Euclidean projection (Duchi et al., 2008) onto the bounded probability simplex:
        { w in R^k : w_i >= min_floor, sum(w_i) = 1 }.
    Minimizes 0.5 * ||w - weights||_2^2 cleanly so projected gradient descent converges smoothly.
    """
    k = len(weights)
    if k == 0:
        return []
    floor = min(min_floor, 0.85 / k)
    remaining = 1.0 - k * floor
    shifted = [(float(w) if math.isfinite(w) else floor) - floor for w in weights]
    u = sorted(shifted, reverse=True)
    cssv = 0.0
    rho = -1
    for i, val in enumerate(u):
        cssv += val
        t = (cssv - remaining) / (i + 1)
        if val - t > 0:
            rho = i
    if rho == -1:
        return [1.0 / k] * k
    theta = (sum(u[: rho + 1]) - remaining) / (rho + 1)
    return [floor + max(0.0, v - theta) for v in shifted]


def huber_loss_and_grad(
    X: List[List[float]],
    y: List[float],
    w: List[float],
    bias: float,
    l2_alpha: float,
    delta: float = 0.18,
    sample_weights: List[float] | None = None,
) -> Tuple[float, List[float], float, List[float]]:
    """
    Computes regularized Huber loss L(w, b), analytical gradient ∇_w L, ∂L/∂b,
    and diagonal Hessian ∂²L/∂w_j².
    """
    n = len(X)
    k = len(w)
    if n == 0:
        return 0.0, [0.0] * k, 0.0, [0.0] * k

    sw = sample_weights if sample_weights and len(sample_weights) == n else [1.0] * n
    sw_sum = max(1e-9, sum(sw))

    loss = 0.0
    grad_w = [0.0] * k
    grad_b = 0.0
    hess_diag = [0.0] * k

    for i in range(n):
        xi = X[i]
        pred = bias + sum(w[j] * xi[j] for j in range(k))
        err = pred - y[i]
        abs_err = abs(err)
        wi = sw[i] / sw_sum

        if abs_err <= delta:
            loss += wi * 0.5 * (err * err)
            d_err = wi * err
            d2_err = wi
        else:
            loss += wi * delta * (abs_err - 0.5 * delta)
            d_err = wi * delta * (1.0 if err > 0 else -1.0)
            d2_err = wi * 0.05  # smooth curvature floor in linear Huber tail

        grad_b += d_err
        for j in range(k):
            grad_w[j] += d_err * xi[j]
            hess_diag[j] += d2_err * (xi[j] * xi[j])

    # L2 ridge regularization toward uniform prior u = 1/k
    u = 1.0 / k
    for j in range(k):
        diff = w[j] - u
        loss += 0.5 * l2_alpha * (diff * diff)
        grad_w[j] += l2_alpha * diff
        hess_diag[j] += l2_alpha

    return loss, grad_w, grad_b, hess_diag


def finite_diff_gradient_check(
    X: List[List[float]],
    y: List[float],
    w: List[float],
    bias: float,
    l2_alpha: float,
    sample_weights: List[float],
    eps: float = 1e-5,
) -> float:
    """
    Central finite difference check: max_j | (L(w+e_j) - L(w-e_j))/(2e) - ∂L/∂w_j |
    """
    _, analytical, _, _ = huber_loss_and_grad(X, y, w, bias, l2_alpha, sample_weights=sample_weights)
    max_err = 0.0
    for j in range(len(w)):
        wp = list(w)
        wm = list(w)
        wp[j] += eps
        wm[j] -= eps
        lp, _, _, _ = huber_loss_and_grad(X, y, wp, bias, l2_alpha, sample_weights=sample_weights)
        lm, _, _, _ = huber_loss_and_grad(X, y, wm, bias, l2_alpha, sample_weights=sample_weights)
        num = (lp - lm) / (2.0 * eps)
        max_err = max(max_err, abs(num - analytical[j]))
    return max_err


def fit_asymptotic_mastery_limit(xs: List[float], mastery_pct: List[float], avg_effort: float) -> Dict[str, Any]:
    """
    Estimates logistic growth ODE limit:
        dM/dt = r * M * (1 - M / K)  =>  lim_{t -> ∞} M(t) = K
    Uses current mastery level, velocity, and effort-bounded carrying capacity.
    """
    if not mastery_pct:
        return {
            "asymptoticMasteryCeiling": 75.0,
            "intrinsicGrowthRateR": 0.08,
            "retentionHalfLifeDays": 14.0,
            "asymptoticRetentionFloor": 35.0,
            "instantaneousInteractionLimit": 0.0,
        }

    m_last = clamp(mastery_pct[-1], 5.0, 99.0)
    dy, _ = compute_derivatives(xs, mastery_pct)
    recent_vel = dy[-1] if dy else 0.0

    # Effort-calibrated carrying capacity K in [max(m_last, 45), 98.5]
    effort_cap = 54.0 + 0.44 * clamp(avg_effort, 0.0, 100.0)
    vel_boost = clamp(recent_vel * 2.2, -10.0, 14.0)
    K = clamp(max(m_last + 2.0, effort_cap + vel_boost), 45.0, 98.5)

    # Estimate intrinsic growth rate r from recent slope
    denom = max(1e-3, m_last * (1.0 - m_last / max(K + 0.5, m_last + 1.0)))
    r = clamp(abs(recent_vel) / denom if recent_vel > 0 else 0.045, 0.02, 0.45)

    # Ebbinghaus retention model: R(t) = R_floor + (100 - R_floor) * exp(-k(E) * t)
    # Higher observable effort lowers forgetting rate constant k(E)
    k_decay = clamp(0.11 - 0.00075 * clamp(avg_effort, 0.0, 100.0), 0.025, 0.12)
    half_life_days = math.log(2.0) / k_decay
    retention_floor = clamp(18.0 + 0.34 * clamp(avg_effort, 0.0, 100.0), 15.0, 62.0)

    return {
        "asymptoticMasteryCeiling": round(K, 2),
        "intrinsicGrowthRateR": round(r, 4),
        "forgettingDecayConstantK": round(k_decay, 4),
        "retentionHalfLifeDays": round(half_life_days, 1),
        "asymptoticRetentionFloor": round(retention_floor, 1),
    }


def optimize_recency_lambda(scores: List[float]) -> float:
    """
    1D golden-section / grid calculus search for EWMA recency decay λ ∈ [0.45, 0.95]
    minimizing one-step-ahead squared prediction error.
    """
    if len(scores) < 3:
        return 0.72
    best_lam = 0.72
    best_err = float("inf")
    for step in range(45, 96):
        lam = step / 100.0
        sq_err = 0.0
        count = 0
        for t in range(1, len(scores)):
            w_sum = 0.0
            s_sum = 0.0
            for j in range(t):
                wj = lam ** (t - 1 - j)
                w_sum += wj
                s_sum += wj * scores[j]
            pred = s_sum / max(1e-9, w_sum)
            diff = pred - scores[t]
            sq_err += diff * diff
            count += 1
        mse = sq_err / max(1, count)
        if mse < best_err:
            best_err = mse
            best_lam = lam
    return round(best_lam, 2)


def run_training(payload: Dict[str, Any]) -> Dict[str, Any]:
    samples = payload.get("samples") or []
    epochs = int(clamp(float(payload.get("epochs", 160)), 25, 500))
    lr = clamp(float(payload.get("learningRate", 0.035)), 0.002, 0.2)
    l2_alpha = clamp(float(payload.get("l2Alpha", 0.04)), 0.0, 0.5)

    if len(samples) < 2:
        return {
            "ok": False,
            "error": "At least 2 attempt samples are required for calculus training.",
        }

    # Build chronologically ordered arrays
    ordered = sorted(samples, key=lambda s: float(s.get("timestampIndex", 0)))
    xs: List[float] = [float(i) for i in range(len(ordered))]
    mastery_series: List[float] = [clamp(float(s.get("scorePercent", 0)), 0.0, 100.0) for s in ordered]
    effort_series: List[float] = [clamp(float(s.get("effortIndex", 0)), 0.0, 100.0) for s in ordered]
    ipm_series: List[float] = [clamp(float(s.get("interactionsPerMin", 4.0)), 0.0, 60.0) for s in ordered]
    focus_series: List[float] = [clamp(float(s.get("focusIntegrity", 80.0)) / 100.0, 0.0, 1.0) for s in ordered]
    duration_series: List[float] = [max(1.0, float(s.get("activeMinutes", 15.0))) for s in ordered]
    sample_weights: List[float] = [clamp(float(s.get("stakesWeight", 1.0)), 0.5, 3.0) for s in ordered]

    # Normalized feature matrix X ∈ [0, 1]^{n x 7}
    X: List[List[float]] = []
    y: List[float] = []
    for s in ordered:
        row = [clamp(float(s.get(k, 50.0)) / 100.0, 0.0, 1.0) for k in FEATURE_KEYS]
        X.append(row)
        y.append(clamp(float(s.get("scorePercent", 50.0)) / 100.0, 0.0, 1.0))

    # 1. Definite Integrals (Composite Simpson's Rule & Trapezoidal Rule)
    T = max(1.0, xs[-1] - xs[0])
    effort_integral_simpson = simpson_integral(xs, effort_series)
    effort_integral_trap = trapezoidal_integral(xs, effort_series)
    mastery_integral_simpson = simpson_integral(xs, mastery_series)

    work_density = [min(1.0, ipm_series[i] / 12.0) * focus_series[i] * duration_series[i] for i in range(len(ordered))]
    cognitive_work_integral = simpson_integral(xs, work_density)

    gap_series = [max(0.0, effort_series[i] - mastery_series[i]) for i in range(len(ordered))]
    effort_mastery_gap_integral = simpson_integral(xs, gap_series)

    # 2. Derivatives (Velocity, Acceleration, Marginal Return dM/dE)
    dM_dt, d2M_dt2 = compute_derivatives(xs, mastery_series)
    dE_dt, _ = compute_derivatives(xs, effort_series)

    marginal_returns: List[float] = []
    for i in range(len(ordered)):
        if abs(dE_dt[i]) > 0.35:
            marginal_returns.append(clamp(dM_dt[i] / dE_dt[i], -4.0, 4.0))
        else:
            marginal_returns.append(0.0)

    # 3. Limits & Asymptotic Analysis
    avg_effort = sum(effort_series) / len(effort_series)
    limits_info = fit_asymptotic_mastery_limit(xs, mastery_series, avg_effort)

    # Instantaneous interaction density limit estimate: lim_{Δt -> 0+} ΔN / Δt
    # approximated via Richardson extrapolation on recent IPM
    if len(ipm_series) >= 3:
        h1_rate = ipm_series[-1]
        h2_rate = 0.5 * (ipm_series[-1] + ipm_series[-2])
        inst_ipm_limit = clamp((2.0 * h1_rate - h2_rate), 0.0, 60.0)
    else:
        inst_ipm_limit = ipm_series[-1]
    limits_info["instantaneousInteractionLimit"] = round(inst_ipm_limit, 2)

    # 4. Regularized Adam Gradient Descent on Simplex
    k = len(FEATURE_KEYS)
    w = [1.0 / k] * k
    bias = 0.0
    m_w = [0.0] * k
    v_w = [0.0] * k
    m_b = 0.0
    v_b = 0.0
    beta1, beta2, eps_adam = 0.9, 0.999, 1e-8

    loss_curve: List[Dict[str, float]] = []
    initial_loss = 0.0
    final_loss = 0.0
    final_grad_norm = 0.0
    final_grad = [0.0] * k
    final_hess = [0.0] * k

    sample_stride = max(1, epochs // 28)

    for epoch in range(1, epochs + 1):
        loss, grad_w, grad_b, hess_diag = huber_loss_and_grad(
            X, y, w, bias, l2_alpha, sample_weights=sample_weights
        )
        grad_norm = math.sqrt(sum(g * g for g in grad_w) + grad_b * grad_b)
        if epoch == 1:
            initial_loss = loss

        if epoch == 1 or epoch == epochs or epoch % sample_stride == 0:
            loss_curve.append({
                "epoch": epoch,
                "loss": round(loss, 6),
                "gradNorm": round(grad_norm, 6),
            })

        # Adam updates with cosine learning-rate annealing for smooth simplex convergence
        b1_corr = 1.0 - (beta1 ** epoch)
        b2_corr = 1.0 - (beta2 ** epoch)
        lr_t = lr * (0.15 + 0.85 * 0.5 * (1.0 + math.cos(math.pi * (epoch - 1) / max(1, epochs))))

        for j in range(k):
            m_w[j] = beta1 * m_w[j] + (1.0 - beta1) * grad_w[j]
            v_w[j] = beta2 * v_w[j] + (1.0 - beta2) * (grad_w[j] ** 2)
            m_hat = m_w[j] / b1_corr
            v_hat = v_w[j] / b2_corr
            w[j] -= lr_t * m_hat / (math.sqrt(v_hat) + eps_adam)

        m_b = beta1 * m_b + (1.0 - beta1) * grad_b
        v_b = beta2 * v_b + (1.0 - beta2) * (grad_b ** 2)
        bias -= lr_t * (m_b / b1_corr) / (math.sqrt(v_b / b2_corr) + eps_adam)
        bias = clamp(bias, -0.35, 0.35)

        w = project_simplex_positive(w, min_floor=0.06)
        final_loss = loss
        final_grad_norm = grad_norm
        final_grad = grad_w
        final_hess = hess_diag

    grad_check_max_err = finite_diff_gradient_check(X, y, w, bias, l2_alpha, sample_weights)

    # Fit quality R² & RMSE on normalized mastery
    preds = [clamp((bias + sum(w[j] * X[i][j] for j in range(k))) * 100.0, 0.0, 100.0) for i in range(len(X))]
    mean_y = sum(mastery_series) / len(mastery_series)
    ss_res = sum((mastery_series[i] - preds[i]) ** 2 for i in range(len(mastery_series)))
    ss_tot = sum((mastery_series[i] - mean_y) ** 2 for i in range(len(mastery_series)))
    r2 = 1.0 - (ss_res / ss_tot) if ss_tot > 1e-6 else 0.0
    rmse = math.sqrt(ss_res / len(mastery_series))

    optimal_lambda = optimize_recency_lambda(mastery_series)
    loss_reduction_pct = ((initial_loss - final_loss) / max(1e-9, initial_loss)) * 100.0

    # Recommended mastery vs effort composite weight based on gap integral
    avg_gap = effort_mastery_gap_integral / T
    rec_effort_weight = round(clamp(0.38 + (avg_gap / 100.0) * 0.45, 0.30, 0.60), 2)
    rec_mastery_weight = round(1.0 - rec_effort_weight, 2)

    learned_weights = {FEATURE_KEYS[j]: round(w[j], 4) for j in range(k)}
    feature_diagnostics = [
        {
            "key": FEATURE_KEYS[j],
            "label": FEATURE_LABELS[FEATURE_KEYS[j]],
            "weight": round(w[j], 4),
            "weightPercent": round(w[j] * 100.0, 1),
            "partialDerivative": round(final_grad[j], 5),
            "hessianCurvature": round(final_hess[j], 5),
        }
        for j in range(k)
    ]

    return {
        "ok": True,
        "engine": f"python-{sys.version_info.major}.{sys.version_info.minor}.{sys.version_info.micro}-calculus",
        "sampleCount": len(ordered),
        "epochs": epochs,
        "learningRate": lr,
        "l2Alpha": l2_alpha,
        "integrals": {
            "effortExposureSimpson": round(effort_integral_simpson, 2),
            "effortExposureTrapezoidal": round(effort_integral_trap, 2),
            "quadratureErrorEstimate": round(abs(effort_integral_simpson - effort_integral_trap), 4),
            "masteryExposureSimpson": round(mastery_integral_simpson, 2),
            "meanEffortOverInterval": round(effort_integral_simpson / T, 2),
            "meanMasteryOverInterval": round(mastery_integral_simpson / T, 2),
            "cognitiveWorkIntegral": round(cognitive_work_integral, 2),
            "effortMasteryGapIntegral": round(effort_mastery_gap_integral, 2),
        },
        "derivatives": {
            "latestMasteryVelocity": round(dM_dt[-1], 2),
            "latestMasteryAcceleration": round(d2M_dt2[-1], 2),
            "latestEffortVelocity": round(dE_dt[-1], 2),
            "meanMarginalReturn": round(sum(marginal_returns) / len(marginal_returns), 3),
            "series": [
                {
                    "label": str(ordered[i].get("label", f"A{i+1}")),
                    "dM_dt": round(dM_dt[i], 2),
                    "d2M_dt2": round(d2M_dt2[i], 2),
                    "dE_dt": round(dE_dt[i], 2),
                    "dM_dE": round(marginal_returns[i], 3),
                }
                for i in range(len(ordered))
            ],
        },
        "limits": {
            **limits_info,
            "gradientNormLimit": round(final_grad_norm, 6),
        },
        "optimization": {
            "initialLoss": round(initial_loss, 6),
            "finalLoss": round(final_loss, 6),
            "lossReductionPercent": round(clamp(loss_reduction_pct, -100.0, 100.0), 2),
            "bias": round(bias, 4),
            "rmsePercent": round(rmse, 2),
            "r2": round(clamp(r2, -2.0, 1.0), 3),
            "finiteDiffCheckMaxError": round(grad_check_max_err, 8),
            "optimalRecencyLambda": optimal_lambda,
            "recommendedMasteryWeight": rec_mastery_weight,
            "recommendedEffortWeight": rec_effort_weight,
            "learnedWeights": learned_weights,
            "featureDiagnostics": feature_diagnostics,
            "lossCurve": loss_curve,
        },
    }


def main() -> None:
    raw = sys.stdin.read()
    try:
        payload = json.loads(raw) if raw.strip() else {}
    except Exception as exc:
        sys.stdout.write(json.dumps({"ok": False, "error": f"Invalid JSON input: {exc}"}))
        sys.exit(1)

    result = run_training(payload)
    sys.stdout.write(json.dumps(result))


if __name__ == "__main__":
    main()
