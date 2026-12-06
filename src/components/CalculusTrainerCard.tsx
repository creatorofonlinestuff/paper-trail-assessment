import React, { useMemo, useState } from 'react';
import * as d3 from 'd3';
import { Check, Cpu, Play, Sigma } from 'lucide-react';
import {
  trainCalculusModel,
  type CalculusTrainingResult,
  type CalculusTrainingSample,
} from '../lib/geminiClient';
import { type NormalizedCompositeWeights } from '../lib/adaptiveEffortEngine';
import { Button, Notice } from './UI';

function LossCurveChart({ curve }: { curve: Array<{ epoch: number; loss: number; gradNorm: number }> }) {
  const width = 540;
  const height = 190;
  const margin = { top: 16, right: 18, bottom: 34, left: 52 };
  const innerW = width - margin.left - margin.right;
  const innerH = height - margin.top - margin.bottom;

  const { pathD, areaD, xScale, yScale } = useMemo(() => {
    const xs = d3
      .scaleLinear()
      .domain([curve[0]?.epoch ?? 1, curve[curve.length - 1]?.epoch ?? 100])
      .range([0, innerW]);
    const maxL = Math.max(0.001, d3.max(curve, (d) => d.loss) || 0.1);
    const minL = Math.min(0, d3.min(curve, (d) => d.loss) || 0);
    const ys = d3.scaleLinear().domain([minL, maxL * 1.08]).range([innerH, 0]);
    const lineGen = d3
      .line<{ epoch: number; loss: number }>()
      .x((d) => xs(d.epoch))
      .y((d) => ys(d.loss))
      .curve(d3.curveMonotoneX);
    const areaGen = d3
      .area<{ epoch: number; loss: number }>()
      .x((d) => xs(d.epoch))
      .y0(innerH)
      .y1((d) => ys(d.loss))
      .curve(d3.curveMonotoneX);
    return {
      pathD: lineGen(curve) || '',
      areaD: areaGen(curve) || '',
      xScale: xs,
      yScale: ys,
    };
  }, [curve, innerW, innerH]);

  if (!curve.length) return null;
  const yTicks = yScale.ticks(4);
  const xTicks = xScale.ticks(5);

  return (
    <svg
      className="analytics-d3-svg"
      viewBox={`0 0 ${width} ${height}`}
      role="img"
      aria-label="Regularized Huber loss convergence curve"
    >
      <g transform={`translate(${margin.left},${margin.top})`}>
        {yTicks.map((t) => (
          <g key={`y-${t}`} transform={`translate(0,${yScale(t)})`}>
            <line x1={0} x2={innerW} stroke="var(--line)" strokeDasharray="3 3" />
            <text x={-8} y={3} textAnchor="end" fontSize="10" fill="var(--muted)">
              {t.toFixed(3)}
            </text>
          </g>
        ))}
        {xTicks.map((t) => (
          <g key={`x-${t}`} transform={`translate(${xScale(t)},${innerH})`}>
            <text y={15} textAnchor="middle" fontSize="10" fill="var(--muted)">
              {Math.round(t)}
            </text>
          </g>
        ))}
        <path d={areaD} fill="var(--action)" opacity={0.09} />
        <path d={pathD} fill="none" stroke="var(--action)" strokeWidth={2.2} />
        <text x={innerW / 2} y={innerH + 30} textAnchor="middle" fontSize="10" fontWeight="600" fill="var(--muted)">
          Adam Optimization Epoch
        </text>
        <text
          transform={`rotate(-90) translate(${-innerH / 2}, -40)`}
          textAnchor="middle"
          fontSize="10"
          fontWeight="600"
          fill="var(--muted)"
        >
          Huber Loss L(w)
        </text>
      </g>
    </svg>
  );
}

export function CalculusTrainerCard({
  samples,
  onApplyLearnedWeights,
}: {
  samples: CalculusTrainingSample[];
  onApplyLearnedWeights: (weights: NormalizedCompositeWeights) => void;
}) {
  const [epochs, setEpochs] = useState(160);
  const [learningRate, setLearningRate] = useState(0.035);
  const [l2Alpha, setL2Alpha] = useState(0.04);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<CalculusTrainingResult | null>(null);
  const [applied, setApplied] = useState(false);

  const handleTrain = async () => {
    setRunning(true);
    setError('');
    setApplied(false);
    try {
      const res = await trainCalculusModel({
        samples,
        epochs,
        learningRate,
        l2Alpha,
      });
      setResult(res);
    } catch (err: any) {
      setError(err?.message || 'Could not execute Python calculus training.');
    } finally {
      setRunning(false);
    }
  };

  const handleApply = () => {
    if (!result) return;
    onApplyLearnedWeights({
      masteryWeight: result.optimization.recommendedMasteryWeight,
      effortWeight: result.optimization.recommendedEffortWeight,
      recencyLambda: result.optimization.optimalRecencyLambda,
      micro: { ...result.optimization.learnedWeights },
    });
    setApplied(true);
  };

  return (
    <section className="section-card calculus-trainer-card">
      <div className="section-heading calculus-head-row">
        <div>
          <h3>
            <Sigma size={16} /> Python Calculus AI Trainer
          </h3>
          <p>
            Trains adaptive effort weights in Python 3 using composite Simpson integrals, analytical partial derivatives,
            Hessian curvature, asymptotic limits, and L₂-regularized Adam descent.
          </p>
        </div>
        <div className="calculus-head-actions">
          {result && (
            <Button type="button" variant="secondary" onClick={handleApply}>
              {applied ? <Check size={14} /> : <Cpu size={14} />}
              {applied ? 'Learned weights applied' : 'Apply learned weights'}
            </Button>
          )}
          <Button
            type="button"
            variant="primary"
            onClick={handleTrain}
            disabled={running || samples.length < 2}
          >
            <Play size={14} />
            {running ? 'Training in Python…' : 'Train with Python Calculus'}
          </Button>
        </div>
      </div>

      <div className="calculus-params-grid">
        <label className="adaptive-slider-item">
          <div className="adaptive-slider-head">
            <strong>Epochs</strong>
            <span className="tabular-nums">{epochs}</span>
          </div>
          <input
            type="range"
            min={40}
            max={360}
            step={20}
            value={epochs}
            onChange={(e) => setEpochs(Number(e.target.value))}
            aria-label="Calculus training epochs"
          />
        </label>
        <label className="adaptive-slider-item">
          <div className="adaptive-slider-head">
            <strong>Learning Rate (η)</strong>
            <span className="tabular-nums">{learningRate.toFixed(3)}</span>
          </div>
          <input
            type="range"
            min={5}
            max={120}
            step={5}
            value={Math.round(learningRate * 1000)}
            onChange={(e) => setLearningRate(Number(e.target.value) / 1000)}
            aria-label="Calculus learning rate eta"
          />
        </label>
        <label className="adaptive-slider-item">
          <div className="adaptive-slider-head">
            <strong>Ridge Regularization (α)</strong>
            <span className="tabular-nums">{l2Alpha.toFixed(2)}</span>
          </div>
          <input
            type="range"
            min={0}
            max={25}
            step={1}
            value={Math.round(l2Alpha * 100)}
            onChange={(e) => setL2Alpha(Number(e.target.value) / 100)}
            aria-label="L2 regularization alpha"
          />
        </label>
      </div>

      {error && <Notice tone="error">{error}</Notice>}

      {!result ? (
        <div className="calculus-idle-note">
          Ready on <strong>{samples.length}</strong> longitudinal attempt samples. Run the Python solver to compute{' '}
          <span className="math-inline">∫ E(t) dt</span>, <span className="math-inline">dM/dt</span>,{' '}
          <span className="math-inline">d²M/dt²</span>, <span className="math-inline">lim(t→∞) M(t)</span>, and
          optimal effort micro-metric weights.
        </div>
      ) : (
        <div className="calculus-results-stack">
          <div className="calculus-meta-line">
            <span>Engine: <strong>{result.engine}</strong></span>
            <span aria-hidden="true">·</span>
            <span className="tabular-nums">Samples: <strong>{result.sampleCount}</strong></span>
            <span aria-hidden="true">·</span>
            <span className="tabular-nums">
              Loss reduction: <strong>{result.optimization.lossReductionPercent}%</strong>
            </span>
            <span aria-hidden="true">·</span>
            <span className="tabular-nums">
              RMSE: <strong>{result.optimization.rmsePercent}%</strong>
            </span>
            <span aria-hidden="true">·</span>
            <span className="tabular-nums">
              Grad check err: <strong>{result.optimization.finiteDiffCheckMaxError.toExponential(1)}</strong>
            </span>
          </div>

          <div className="calculus-pillars-grid">
            <div className="calculus-pillar">
              <div className="calculus-pillar-title">Definite Integrals (Simpson&apos;s Rule)</div>
              <dl className="calculus-kv">
                <div>
                  <dt>∫ E(t) dt (effort exposure)</dt>
                  <dd className="tabular-nums">{result.integrals.effortExposureSimpson}</dd>
                </div>
                <div>
                  <dt>∫ M(t) dt (mastery exposure)</dt>
                  <dd className="tabular-nums">{result.integrals.masteryExposureSimpson}</dd>
                </div>
                <div>
                  <dt>∫ IPM·focus dt (cognitive work)</dt>
                  <dd className="tabular-nums">{result.integrals.cognitiveWorkIntegral}</dd>
                </div>
                <div>
                  <dt>∫ max(0, E−M) dt (grit gap)</dt>
                  <dd className="tabular-nums">{result.integrals.effortMasteryGapIntegral}</dd>
                </div>
                <div>
                  <dt>|S − T| quadrature error</dt>
                  <dd className="tabular-nums">{result.integrals.quadratureErrorEstimate}</dd>
                </div>
              </dl>
            </div>

            <div className="calculus-pillar">
              <div className="calculus-pillar-title">Derivatives &amp; Curvature</div>
              <dl className="calculus-kv">
                <div>
                  <dt>dM/dt (mastery velocity)</dt>
                  <dd className="tabular-nums">
                    {result.derivatives.latestMasteryVelocity >= 0 ? '+' : ''}
                    {result.derivatives.latestMasteryVelocity} pts/step
                  </dd>
                </div>
                <div>
                  <dt>d²M/dt² (acceleration)</dt>
                  <dd className="tabular-nums">
                    {result.derivatives.latestMasteryAcceleration >= 0 ? '+' : ''}
                    {result.derivatives.latestMasteryAcceleration}
                  </dd>
                </div>
                <div>
                  <dt>dE/dt (effort velocity)</dt>
                  <dd className="tabular-nums">
                    {result.derivatives.latestEffortVelocity >= 0 ? '+' : ''}
                    {result.derivatives.latestEffortVelocity} pts/step
                  </dd>
                </div>
                <div>
                  <dt>dM/dE (marginal return)</dt>
                  <dd className="tabular-nums">{result.derivatives.meanMarginalReturn}</dd>
                </div>
                <div>
                  <dt>Optimal EWMA decay λ*</dt>
                  <dd className="tabular-nums">{result.optimization.optimalRecencyLambda.toFixed(2)}</dd>
                </div>
              </dl>
            </div>

            <div className="calculus-pillar">
              <div className="calculus-pillar-title">Limits &amp; Asymptotes</div>
              <dl className="calculus-kv">
                <div>
                  <dt>lim(t→∞) M(t) ceiling K</dt>
                  <dd className="tabular-nums">{result.limits.asymptoticMasteryCeiling}%</dd>
                </div>
                <div>
                  <dt>Logistic growth rate r</dt>
                  <dd className="tabular-nums">{result.limits.intrinsicGrowthRateR}</dd>
                </div>
                <div>
                  <dt>lim(Δt→0⁺) ΔN/Δt (inst. IPM)</dt>
                  <dd className="tabular-nums">{result.limits.instantaneousInteractionLimit}/min</dd>
                </div>
                <div>
                  <dt>Retention half-life t½</dt>
                  <dd className="tabular-nums">{result.limits.retentionHalfLifeDays} days</dd>
                </div>
                <div>
                  <dt>lim(k→∞) ||∇L(w)||₂</dt>
                  <dd className="tabular-nums">{result.limits.gradientNormLimit}</dd>
                </div>
              </dl>
            </div>
          </div>

          <div className="analytics-charts-grid">
            <div className="calculus-subpanel">
              <div className="calculus-pillar-title">Gradient Descent Convergence Curve</div>
              <LossCurveChart curve={result.optimization.lossCurve} />
            </div>

            <div className="calculus-subpanel">
              <div className="calculus-pillar-title">Learned Weights, Partial Gradients &amp; Hessian</div>
              <div className="adaptive-table-wrap">
                <table className="adaptive-table compact-table">
                  <thead>
                    <tr>
                      <th>Micro-Metric</th>
                      <th>Weight</th>
                      <th>∂L/∂w</th>
                      <th>∂²L/∂w²</th>
                    </tr>
                  </thead>
                  <tbody>
                    {result.optimization.featureDiagnostics.map((f) => (
                      <tr key={f.key}>
                        <td>{f.label}</td>
                        <td className="tabular-nums"><strong>{f.weightPercent}%</strong></td>
                        <td className="tabular-nums">{f.partialDerivative}</td>
                        <td className="tabular-nums">{f.hessianCurvature}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
