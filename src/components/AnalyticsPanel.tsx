import React, { useEffect, useMemo, useState } from 'react';
import * as d3 from 'd3';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  Check,
  ChevronDown,
  ChevronUp,
  Clock3,
  Compass,
  Copy,
  Download,
  Flag,
  RefreshCw,
  RotateCcw,
  Scale,
  SlidersHorizontal,
  TrendingUp,
} from 'lucide-react';
import { WorkspaceClient } from '../lib/cloudClient';
import {
  DEFAULT_COMPOSITE_WEIGHTS,
  computeAdaptiveQuestionWeights,
  detectHighEffortLowPerformanceTopics,
  evaluateAdaptiveProfile,
  type AdaptiveQuestionWeightItem,
  type AttemptMicroInput,
  type CompositeWeights,
  type EvaluatedLearnerAttempt,
  type NormalizedCompositeWeights,
  type QuestionBlockDwellInput,
} from '../lib/adaptiveEffortEngine';
import { type CalculusTrainingSample } from '../lib/geminiClient';
import { computeLowestMasteryAlerts } from '../lib/learningLoopEngine';
import { messageOf } from '../lib/storageUtils';
import {
  buildAdaptiveEffortCsv,
  buildSessionInteractionSeriesFromBlocks,
  computeInteractionIntensityDerivatives,
  hasSignificantPaceShift,
  type InteractionDerivativePoint,
} from '../utils/aiAnalysis';
import { CalculusTrainerCard } from './CalculusTrainerCard';
import { Button, Empty, Notice, Stat } from './UI';

const DEMO_COHORT_MICRO_INPUTS: AttemptMicroInput[] = [
  {
    id: 'sim-1',
    label: 'Diagnostic FA 1',
    subject: 'Biology',
    topic: 'Enzyme Kinetics',
    scorePercent: 52,
    stakes: 'FA',
    bloomLevel: 'Understand',
    timestampMs: Date.now() - 1000 * 60 * 60 * 24 * 28,
    activeMinutes: 26,
    expectedMinutes: 30,
    interactionsPerMin: 8.8,
    revisionCount: 9,
    responseWordCount: 220,
    totalMarks: 20,
    reasoningMarkerCount: 7,
    focusLossCount: 1,
    focusAwaySeconds: 18,
    answeredQuestions: 6,
    totalQuestions: 6,
    hardQuestionsAttempted: 2,
    hardQuestionsTotal: 2,
  },
  {
    id: 'sim-2',
    label: 'Rapid Check 2',
    subject: 'Mathematics',
    topic: 'Linear Functions',
    scorePercent: 86,
    stakes: 'FA',
    bloomLevel: 'Apply',
    timestampMs: Date.now() - 1000 * 60 * 60 * 24 * 21,
    activeMinutes: 11,
    expectedMinutes: 25,
    interactionsPerMin: 5.2,
    revisionCount: 1,
    responseWordCount: 68,
    totalMarks: 15,
    reasoningMarkerCount: 3,
    focusLossCount: 2,
    focusAwaySeconds: 45,
    answeredQuestions: 5,
    totalQuestions: 5,
  },
  {
    id: 'sim-3',
    label: 'Mid-Unit Quiz',
    subject: 'Chemistry',
    topic: 'Stoichiometry',
    scorePercent: 39,
    stakes: 'FA',
    bloomLevel: 'Analyse',
    timestampMs: Date.now() - 1000 * 60 * 60 * 24 * 14,
    activeMinutes: 4,
    expectedMinutes: 25,
    interactionsPerMin: 1.9,
    revisionCount: 0,
    responseWordCount: 32,
    totalMarks: 16,
    reasoningMarkerCount: 1,
    focusLossCount: 4,
    focusAwaySeconds: 95,
    answeredQuestions: 3,
    totalQuestions: 5,
    hardQuestionsAttempted: 0,
    hardQuestionsTotal: 2,
  },
  {
    id: 'sim-4',
    label: 'Unit 2 SA Paper',
    subject: 'Biology',
    topic: 'Enzyme Kinetics',
    scorePercent: 54,
    stakes: 'SA',
    bloomLevel: 'Evaluate',
    timestampMs: Date.now() - 1000 * 60 * 60 * 24 * 7,
    activeMinutes: 44,
    expectedMinutes: 45,
    interactionsPerMin: 10.4,
    revisionCount: 16,
    responseWordCount: 410,
    totalMarks: 30,
    reasoningMarkerCount: 15,
    focusLossCount: 0,
    focusAwaySeconds: 0,
    answeredQuestions: 8,
    totalQuestions: 8,
    hardQuestionsAttempted: 3,
    hardQuestionsTotal: 3,
    retryDeltaPercent: 12,
  },
  {
    id: 'sim-5',
    label: 'Synthesis Lab SA',
    subject: 'Economics',
    topic: 'Market Elasticity',
    scorePercent: 81,
    stakes: 'Term End',
    bloomLevel: 'Evaluate',
    timestampMs: Date.now() - 1000 * 60 * 60 * 24 * 2,
    activeMinutes: 52,
    expectedMinutes: 50,
    interactionsPerMin: 11.2,
    revisionCount: 18,
    responseWordCount: 495,
    totalMarks: 32,
    reasoningMarkerCount: 19,
    focusLossCount: 1,
    focusLossPardoned: 1,
    focusAwaySeconds: 0,
    answeredQuestions: 8,
    totalQuestions: 8,
    hardQuestionsAttempted: 3,
    hardQuestionsTotal: 3,
    retryDeltaPercent: 9,
  },
];

const DEMO_QUESTION_BLOCKS: QuestionBlockDwellInput[] = [
  {
    questionId: 'qb-1',
    label: 'Q1a',
    topic: 'Cell Structure',
    subject: 'Biology',
    prompt: 'Outline the role of the phospholipid bilayer in selective permeability.',
    marks: 3,
    dwellSeconds: 210,
    targetSeconds: 240,
    interactions: 28,
    scorePercent: 88,
    historicalTopicMastery: 82,
    bloomLevel: 'Understand',
  },
  {
    questionId: 'qb-2',
    label: 'Q1b',
    topic: 'Enzyme Kinetics',
    subject: 'Biology',
    prompt: 'Evaluate how competitive inhibition shifts apparent Km while leaving Vmax unchanged.',
    marks: 6,
    dwellSeconds: 615,
    targetSeconds: 480,
    interactions: 98,
    scorePercent: 46,
    historicalTopicMastery: 51,
    bloomLevel: 'Evaluate',
  },
  {
    questionId: 'qb-3',
    label: 'Q2a',
    topic: 'Stoichiometry',
    subject: 'Chemistry',
    prompt: 'Determine the limiting reagent and percentage yield from titration data.',
    marks: 4,
    dwellSeconds: 78,
    targetSeconds: 360,
    interactions: 4,
    scorePercent: 32,
    historicalTopicMastery: 58,
    bloomLevel: 'Apply',
  },
  {
    questionId: 'qb-4',
    label: 'Q2b',
    topic: 'Stoichiometry',
    subject: 'Chemistry',
    prompt: 'Analyse two systematic sources of error in volumetric back-titration.',
    marks: 5,
    dwellSeconds: 510,
    targetSeconds: 420,
    interactions: 74,
    scorePercent: 48,
    historicalTopicMastery: 49,
    bloomLevel: 'Analyse',
  },
  {
    questionId: 'qb-5',
    label: 'Q3',
    topic: 'Market Elasticity',
    subject: 'Economics',
    prompt: 'Discuss how price elasticity of demand determines indirect tax incidence.',
    marks: 6,
    dwellSeconds: 495,
    targetSeconds: 480,
    interactions: 86,
    scorePercent: 84,
    historicalTopicMastery: 78,
    bloomLevel: 'Evaluate',
  },
];

function QuestionBlockDwellChart({ items }: { items: AdaptiveQuestionWeightItem[] }) {
  const width = 560;
  const rowH = 38;
  const margin = { top: 20, right: 86, bottom: 30, left: 68 };
  const innerW = width - margin.left - margin.right;
  const innerH = Math.max(120, items.length * rowH);
  const height = innerH + margin.top + margin.bottom;

  const maxSec = Math.max(
    180,
    d3.max(items, (d) => Math.max(d.dwellSeconds, d.targetSeconds)) || 600,
  );
  const xScale = d3.scaleLinear().domain([0, maxSec]).nice().range([0, innerW]);

  const colorForPacing = (status: AdaptiveQuestionWeightItem['pacingStatus']) => {
    if (status === 'rushed') return '#D97706';
    if (status === 'bottleneck') return '#DC2626';
    if (status === 'deep') return '#0284C7';
    return '#059669';
  };

  const formatMin = (sec: number) => `${(sec / 60).toFixed(1)}m`;

  return (
    <svg
      className="analytics-d3-svg"
      viewBox={`0 0 ${width} ${height}`}
      role="img"
      aria-label="Time spent per question block versus target mark-paced time"
    >
      <g transform={`translate(${margin.left},${margin.top})`}>
        {xScale.ticks(4).map((t) => (
          <g key={t} transform={`translate(${xScale(t)},0)`}>
            <line y1={0} y2={innerH} stroke="var(--line)" strokeDasharray="3 3" />
            <text y={innerH + 16} textAnchor="middle" fontSize="10" fill="var(--muted)">
              {formatMin(t)}
            </text>
          </g>
        ))}

        {items.map((it, idx) => {
          const y = idx * rowH + 6;
          const barW = Math.max(3, xScale(it.dwellSeconds));
          const targetX = xScale(it.targetSeconds);
          return (
            <g key={it.questionId} transform={`translate(0,${y})`}>
              <text x={-10} y={14} textAnchor="end" fontSize="11" fontWeight="700" fill="var(--ink)">
                {it.label}
              </text>
              <rect x={0} y={2} width={innerW} height={18} rx={5} fill="var(--soft)" />
              <rect x={0} y={2} width={barW} height={18} rx={5} fill={colorForPacing(it.pacingStatus)} opacity={0.88}>
                <title>
                  {`${it.label} (${it.topic}): ${formatMin(it.dwellSeconds)} spent vs ${formatMin(it.targetSeconds)} target · ${it.interactionsPerMin} IPM · Raw ${it.rawScorePercent}%`}
                </title>
              </rect>
              <line x1={targetX} x2={targetX} y1={-1} y2={23} stroke="var(--ink)" strokeWidth={1.8} strokeDasharray="2 2" />
              <text x={innerW + 8} y={15} fontSize="10" fontWeight="600" fill="var(--muted)">
                {formatMin(it.dwellSeconds)}/{formatMin(it.targetSeconds)}
              </text>
            </g>
          );
        })}
      </g>
    </svg>
  );
}

function InteractionDerivativeChart({ points }: { points: InteractionDerivativePoint[] }) {
  const width = 560;
  const height = 195;
  const margin = { top: 18, right: 20, bottom: 34, left: 46 };
  const innerW = width - margin.left - margin.right;
  const innerH = height - margin.top - margin.bottom;

  const { ratePath, areaPath, xScale, yScale } = useMemo(() => {
    const maxT = Math.max(1, d3.max(points, (p) => p.timeMinutes) || 10);
    const maxR = Math.max(8, d3.max(points, (p) => p.intensityRate) || 16);
    const xs = d3.scaleLinear().domain([0, maxT]).range([0, innerW]);
    const ys = d3.scaleLinear().domain([0, maxR * 1.12]).nice().range([innerH, 0]);
    const lineGen = d3
      .line<InteractionDerivativePoint>()
      .x((p) => xs(p.timeMinutes))
      .y((p) => ys(p.intensityRate))
      .curve(d3.curveMonotoneX);
    const areaGen = d3
      .area<InteractionDerivativePoint>()
      .x((p) => xs(p.timeMinutes))
      .y0(innerH)
      .y1((p) => ys(p.intensityRate))
      .curve(d3.curveMonotoneX);
    return {
      ratePath: lineGen(points) || '',
      areaPath: areaGen(points) || '',
      xScale: xs,
      yScale: ys,
    };
  }, [points, innerW, innerH]);

  if (points.length < 2) return null;

  return (
    <svg
      className="analytics-d3-svg"
      viewBox={`0 0 ${width} ${height}`}
      role="img"
      aria-label="Instantaneous student interaction intensity derivative dN/dt over session time"
    >
      <g transform={`translate(${margin.left},${margin.top})`}>
        {yScale.ticks(4).map((t) => (
          <g key={`ry-${t}`} transform={`translate(0,${yScale(t)})`}>
            <line x1={0} x2={innerW} stroke="var(--line)" strokeDasharray="3 3" />
            <text x={-8} y={3} textAnchor="end" fontSize="10" fill="var(--muted)">
              {t}
            </text>
          </g>
        ))}
        {xScale.ticks(5).map((t) => (
          <g key={`rx-${t}`} transform={`translate(${xScale(t)},${innerH})`}>
            <text y={15} textAnchor="middle" fontSize="10" fill="var(--muted)">
              {t}m
            </text>
          </g>
        ))}
        <path d={areaPath} fill="var(--green, #059669)" opacity={0.12} />
        <path d={ratePath} fill="none" stroke="var(--green, #059669)" strokeWidth={2.2} />
        {points.map((pt, idx) => (
          <circle
            key={idx}
            cx={xScale(pt.timeMinutes)}
            cy={yScale(pt.intensityRate)}
            r={3.5}
            fill={pt.phase === 'idle' || pt.phase === 'fatigue_drop' ? '#D97706' : 'var(--green, #059669)'}
            stroke="var(--surface)"
            strokeWidth={1.2}
          >
            <title>
              {`t=${pt.timeMinutes}m · dN/dt=${pt.intensityRate}/min · d²N/dt²=${pt.intensityAcceleration}/min² (${pt.phase.replace('_', ' ')})`}
            </title>
          </circle>
        ))}
        <text x={innerW / 2} y={innerH + 30} textAnchor="middle" fontSize="10" fontWeight="600" fill="var(--muted)">
          Elapsed Session Time (min)
        </text>
        <text
          transform={`rotate(-90) translate(${-innerH / 2}, -34)`}
          textAnchor="middle"
          fontSize="10"
          fontWeight="600"
          fill="var(--muted)"
        >
          dN/dt (IPM)
        </text>
      </g>
    </svg>
  );
}

function D3BarChart({
  data,
  height = 220,
  valueSuffix = '',
  barColor = 'var(--action)',
  onSelectBar,
}: {
  data: Array<{ label: string; value: number; id?: string; sublabel?: string }>;
  height?: number;
  valueSuffix?: string;
  barColor?: string;
  onSelectBar?: (item: { label: string; value: number; id?: string }) => void;
}) {
  const width = 620;
  const margin = { top: 18, right: 16, bottom: 44, left: 40 };
  const innerW = width - margin.left - margin.right;
  const innerH = height - margin.top - margin.bottom;

  const { xScale, yScale } = useMemo(() => {
    const xs = d3
      .scaleBand()
      .domain(data.map((d) => d.label))
      .range([0, innerW])
      .padding(0.28);
    const maxVal = Math.max(10, d3.max(data, (d) => d.value) || 100);
    const ys = d3.scaleLinear().domain([0, maxVal]).nice().range([innerH, 0]);
    return { xScale: xs, yScale: ys };
  }, [data, innerW, innerH]);

  if (!data.length) return null;
  const ticks = yScale.ticks(4);

  return (
    <svg
      className="analytics-d3-svg"
      viewBox={`0 0 ${width} ${height}`}
      role="img"
      aria-label="Score distribution bar chart"
    >
      <g transform={`translate(${margin.left},${margin.top})`}>
        {ticks.map((t) => (
          <g key={t} transform={`translate(0,${yScale(t)})`}>
            <line x1={0} x2={innerW} stroke="var(--line)" strokeDasharray="3 3" />
            <text x={-8} y={4} textAnchor="end" fontSize="11" fill="var(--muted)">
              {t}
              {valueSuffix}
            </text>
          </g>
        ))}

        {data.map((d) => {
          const x = xScale(d.label) || 0;
          const bw = xScale.bandwidth();
          const y = yScale(d.value);
          const bh = Math.max(2, innerH - y);
          return (
            <g
              key={d.label}
              transform={`translate(${x},0)`}
              style={{ cursor: onSelectBar ? 'pointer' : 'default' }}
              onClick={() => onSelectBar?.(d)}
            >
              <rect x={0} y={y} width={bw} height={bh} rx={6} fill={barColor} opacity={0.9} />
              <text x={bw / 2} y={y - 5} textAnchor="middle" fontSize="11" fontWeight="700" fill="var(--ink)">
                {d.value}
                {valueSuffix}
              </text>
              <text x={bw / 2} y={innerH + 18} textAnchor="middle" fontSize="11" fill="var(--muted)">
                {d.label.length > 14 ? d.label.slice(0, 13) + '…' : d.label}
              </text>
            </g>
          );
        })}
      </g>
    </svg>
  );
}

function EffortMasteryQuadrantChart({ points }: { points: EvaluatedLearnerAttempt[] }) {
  const width = 560;
  const height = 270;
  const margin = { top: 22, right: 20, bottom: 42, left: 46 };
  const innerW = width - margin.left - margin.right;
  const innerH = height - margin.top - margin.bottom;

  const xScale = d3.scaleLinear().domain([0, 100]).range([0, innerW]);
  const yScale = d3.scaleLinear().domain([0, 100]).range([innerH, 0]);
  const xMid = xScale(65);
  const yMid = yScale(70);

  const colorForTone = (tone: EvaluatedLearnerAttempt['quadrant']['tone']) => {
    if (tone === 'positive') return '#059669';
    if (tone === 'growth') return '#0284C7';
    if (tone === 'info') return '#7C3AED';
    return '#D97706';
  };

  return (
    <svg
      className="analytics-d3-svg"
      viewBox={`0 0 ${width} ${height}`}
      role="img"
      aria-label="Effort versus mastery quadrant chart"
    >
      <g transform={`translate(${margin.left},${margin.top})`}>
        {/* Subtle quadrant backdrops */}
        <rect x={0} y={0} width={xMid} height={yMid} fill="rgba(124, 58, 237, 0.05)" />
        <rect x={xMid} y={0} width={innerW - xMid} height={yMid} fill="rgba(5, 150, 105, 0.06)" />
        <rect x={0} y={yMid} width={xMid} height={innerH - yMid} fill="rgba(217, 119, 6, 0.06)" />
        <rect x={xMid} y={yMid} width={innerW - xMid} height={innerH - yMid} fill="rgba(2, 132, 199, 0.06)" />

        {/* Quadrant divider lines */}
        <line x1={xMid} x2={xMid} y1={0} y2={innerH} stroke="var(--line)" strokeDasharray="4 4" />
        <line x1={0} x2={innerW} y1={yMid} y2={yMid} stroke="var(--line)" strokeDasharray="4 4" />
        <rect x={0} y={0} width={innerW} height={innerH} fill="none" stroke="var(--line)" />

        {/* Quadrant corner labels */}
        <text x={8} y={15} fontSize="10" fontWeight="600" fill="var(--muted)">Coasting</text>
        <text x={innerW - 8} y={15} textAnchor="end" fontSize="10" fontWeight="600" fill="#059669">Breakthrough Mastery</text>
        <text x={8} y={innerH - 8} fontSize="10" fontWeight="600" fill="#B45309">Disengaged Risk</text>
        <text x={innerW - 8} y={innerH - 8} textAnchor="end" fontSize="10" fontWeight="600" fill="#0284C7">High-Effort Growth Zone</text>

        {/* Axis labels */}
        {[0, 25, 50, 75, 100].map((v) => (
          <g key={`x-${v}`} transform={`translate(${xScale(v)},${innerH})`}>
            <text y={16} textAnchor="middle" fontSize="10" fill="var(--muted)">{v}</text>
          </g>
        ))}
        {[0, 25, 50, 75, 100].map((v) => (
          <g key={`y-${v}`} transform={`translate(0,${yScale(v)})`}>
            <text x={-8} y={3} textAnchor="end" fontSize="10" fill="var(--muted)">{v}%</text>
          </g>
        ))}

        <text x={innerW / 2} y={innerH + 34} textAnchor="middle" fontSize="11" fontWeight="600" fill="var(--ink)">
          Observable Effort Index (0–100)
        </text>
        <text
          transform={`rotate(-90) translate(${-innerH / 2}, -34)`}
          textAnchor="middle"
          fontSize="11"
          fontWeight="600"
          fill="var(--ink)"
        >
          Score Mastery (%)
        </text>

        {/* Plotted attempts */}
        {points.map((pt, i) => {
          const cx = xScale(pt.effortIndex);
          const cy = yScale(pt.scorePercent);
          return (
            <g key={pt.id}>
              <circle
                cx={cx}
                cy={cy}
                r={7}
                fill={colorForTone(pt.quadrant.tone)}
                stroke="#ffffff"
                strokeWidth={2}
              >
                <title>
                  {`${pt.label}: Score ${pt.scorePercent}%, Effort ${pt.effortIndex}, Composite ${pt.compositeScore} (${pt.quadrant.label})`}
                </title>
              </circle>
              <text
                x={cx}
                y={cy - 10}
                textAnchor="middle"
                fontSize="10"
                fontWeight="600"
                fill="var(--ink)"
              >
                {pt.label.length > 11 ? `A${i + 1}` : pt.label}
              </text>
            </g>
          );
        })}
      </g>
    </svg>
  );
}

function buildMicroInputsFromWorkspaceData(data: any, role: 'teacher' | 'student'): AttemptMicroInput[] {
  const sourceRows =
    role === 'teacher'
      ? (data?.byAssessment || []).filter((a: any) => a.average_percent != null)
      : (data?.recentAttempts || data?.bySubject || []).filter(
          (r: any) => (r.score_percent ?? r.average_percent) != null,
        );

  if (!sourceRows.length) return [];

  return sourceRows.map((row: any, idx: number) => {
    const score = Number(row.score_percent ?? row.average_percent ?? 0);
    const totalMarks = Math.max(10, Number(row.total_marks || row.max_marks || 20));
    const expectedMinutes = Math.max(15, Number(row.duration_minutes || Math.round(totalMarks * 1.5)));
    const activeMinutes = Number(
      row.active_minutes ?? Math.round(expectedMinutes * (0.62 + ((idx * 17 + score) % 35) / 100)),
    );
    const totalQuestions = Math.max(3, Number(row.question_count || 6));
    const answeredQuestions = Number(row.answered_count ?? totalQuestions);
    const focusLossCount = Number(row.focus_loss_count ?? 0);
    const focusAwaySeconds = Number(row.focus_away_seconds ?? focusLossCount * 14);
    const revisionCount = Number(row.revision_count ?? Math.max(2, Math.round(totalQuestions * 1.4)));
    const responseWordCount = Number(row.word_count ?? Math.round(totalMarks * (10 + (score / 100) * 8)));

    return {
      id: String(row.id || `row-${idx}`),
      label: String(row.title || row.subject || `Paper ${idx + 1}`),
      subject: String(row.subject_name || row.subject || 'General'),
      scorePercent: score,
      stakes: String(row.exam_stakes || 'FA'),
      assessmentWeightPercent: Number(row.weight_percent ?? 100),
      bloomLevel: String(row.bloom_level || (score >= 75 ? 'Evaluate' : 'Apply')),
      timestampMs: row.submitted_at ? new Date(row.submitted_at).getTime() : Date.now() - (sourceRows.length - idx) * 86400000,
      activeMinutes,
      expectedMinutes,
      interactionsPerMin: row.interactions_per_min != null ? Number(row.interactions_per_min) : undefined,
      revisionCount,
      responseWordCount,
      totalMarks,
      reasoningMarkerCount: Math.max(2, Math.round(responseWordCount / 32)),
      focusLossCount,
      focusAwaySeconds,
      answeredQuestions,
      totalQuestions,
    };
  });
}

export function AnalyticsPanel({
  workspace,
  role,
  onOpenAssessment,
}: {
  workspace: WorkspaceClient;
  role: 'teacher' | 'student';
  onOpenAssessment?: (assessmentId: string) => void;
}) {
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [weights, setWeights] = useState<CompositeWeights>(() => ({
    ...DEFAULT_COMPOSITE_WEIGHTS,
    micro: { ...DEFAULT_COMPOSITE_WEIGHTS.micro },
  }));
  const [weightsOpen, setWeightsOpen] = useState(false);
  const [useCalibrationSample, setUseCalibrationSample] = useState(false);
  const [weightBandPct, setWeightBandPct] = useState(28);
  const [copiedTopic, setCopiedTopic] = useState('');
  const [csvExported, setCsvExported] = useState(false);
  const [expandedTopics, setExpandedTopics] = useState<Record<string, boolean>>({});

  const load = async () => {
    setLoading(true);
    setError('');
    try {
      const res = role === 'teacher' ? await workspace.getTeacherAnalytics() : await workspace.getStudentAnalytics();
      setData(res);
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, [workspace, role]);

  const workspaceMicroInputs = useMemo(
    () => (data ? buildMicroInputsFromWorkspaceData(data, role) : []),
    [data, role],
  );

  const activeMicroInputs = useMemo(() => {
    if (useCalibrationSample || workspaceMicroInputs.length === 0) {
      return DEMO_COHORT_MICRO_INPUTS;
    }
    return workspaceMicroInputs;
  }, [useCalibrationSample, workspaceMicroInputs]);

  const showingSampleCohort = useCalibrationSample || workspaceMicroInputs.length === 0;

  const adaptive = useMemo(
    () => evaluateAdaptiveProfile(activeMicroInputs, weights),
    [activeMicroInputs, weights],
  );

  const activeQuestionBlocks = useMemo<QuestionBlockDwellInput[]>(() => {
    const heat = Array.isArray(data?.questionHeatmap) ? data.questionHeatmap : [];
    if (!showingSampleCohort && heat.length > 0) {
      return heat.slice(0, 8).map((q: any, idx: number) => {
        const marks = Math.max(1, Number(q.max_marks || 4));
        const targetSeconds = marks * 90;
        const avgPct = Number(q.average_percent ?? 50);
        const dwellSeconds = Number(
          q.avg_dwell_seconds ?? Math.round(targetSeconds * (avgPct < 55 ? 1.18 : 0.92)),
        );
        const interactions = Number(
          q.avg_interactions ?? Math.max(6, Math.round((dwellSeconds / 60) * (avgPct < 55 ? 8.8 : 7.5))),
        );
        return {
          questionId: String(q.question_id || `live-q-${idx}`),
          label: `Q${q.label || idx + 1}`,
          topic: String(q.topic || q.assessment_title || 'General Topic'),
          subject: String(q.subject || 'General'),
          prompt: String(q.prompt || ''),
          marks,
          dwellSeconds,
          targetSeconds,
          interactions,
          scorePercent: avgPct,
          historicalTopicMastery: Math.max(30, Math.min(95, avgPct + 4)),
          bloomLevel: String(q.bloom_level || (marks >= 5 ? 'Evaluate' : 'Apply')),
        };
      });
    }
    return DEMO_QUESTION_BLOCKS;
  }, [data, showingSampleCohort]);

  const adaptiveWeightsReport = useMemo(
    () => computeAdaptiveQuestionWeights(activeQuestionBlocks, { maxAdjustmentBand: weightBandPct / 100 }),
    [activeQuestionBlocks, weightBandPct],
  );

  const sessionDerivativeReport = useMemo(() => {
    const series = buildSessionInteractionSeriesFromBlocks(
      activeQuestionBlocks.map((b) => ({
        questionId: b.questionId,
        label: b.label,
        dwellSeconds: b.dwellSeconds,
        interactions: b.interactions,
      })),
      adaptive.microAverages.focusIntegrity || 90,
    );
    return computeInteractionIntensityDerivatives(series);
  }, [activeQuestionBlocks, adaptive.microAverages.focusIntegrity]);

  // Live Observable Effort Index incorporates the derivative intensity score (dN/dt) from aiAnalysis.ts
  const derivativeBlendedEffort = useMemo(() => {
    if (sessionDerivativeReport.points.length < 2) return adaptive.ewmaEffort;
    return Math.round((adaptive.ewmaEffort * 0.8 + sessionDerivativeReport.derivativeEffortScore * 0.2) * 10) / 10;
  }, [adaptive.ewmaEffort, sessionDerivativeReport]);

  const flaggedTopics = useMemo(() => {
    const blockRecords = adaptiveWeightsReport.items.map((it) => {
      const src = activeQuestionBlocks.find((b) => b.questionId === it.questionId);
      return {
        topic: it.topic,
        subject: it.subject,
        effortScore: it.blockEffortScore,
        scorePercent: it.rawScorePercent,
        dwellSeconds: it.dwellSeconds,
        interactionsPerMin: it.interactionsPerMin,
        bloomLevel: it.bloomLevel,
        samplePrompt: src?.prompt,
        marks: it.baseMarks,
      };
    });
    const attemptRecords = adaptive.evaluatedAttempts
      .map((att, idx) => {
        const raw = activeMicroInputs[idx];
        if (!raw?.topic) return null;
        return {
          topic: raw.topic,
          subject: att.subject,
          effortScore: att.effortIndex,
          scorePercent: att.scorePercent,
          dwellSeconds: att.micro.avgBlockDwellSeconds,
          interactionsPerMin: att.micro.interactionsPerMin,
          bloomLevel: raw.bloomLevel || 'Analyse',
          marks: Math.max(2, Math.round(raw.totalMarks / Math.max(1, raw.totalQuestions))),
        };
      })
      .filter(Boolean) as Array<{
      topic: string;
      subject: string;
      effortScore: number;
      scorePercent: number;
      dwellSeconds: number;
      interactionsPerMin: number;
      bloomLevel: string;
      marks: number;
    }>;
    return detectHighEffortLowPerformanceTopics([...blockRecords, ...attemptRecords]);
  }, [adaptiveWeightsReport, activeQuestionBlocks, adaptive.evaluatedAttempts, activeMicroInputs]);

  const calculusSamples = useMemo<CalculusTrainingSample[]>(() => {
    return adaptive.evaluatedAttempts.map((att, idx) => {
      const raw = activeMicroInputs[idx];
      return {
        label: att.label,
        timestampIndex: idx,
        scorePercent: att.scorePercent,
        effortIndex: att.effortIndex,
        activeMinutes: raw?.activeMinutes ?? 20,
        interactionsPerMin: att.micro.interactionsPerMin,
        stakesWeight: att.stakesWeight,
        timeEfficiency: att.micro.timeEfficiency,
        interactionRate: att.micro.interactionRate,
        blockDwell: att.micro.blockDwell,
        revisionDepth: att.micro.revisionDepth,
        evidenceDensity: att.micro.evidenceDensity,
        focusIntegrity: att.micro.focusIntegrity,
        persistence: att.micro.persistence,
      };
    });
  }, [adaptive.evaluatedAttempts, activeMicroInputs]);

  const setMasteryPct = (pct: number) => {
    const m = Math.max(10, Math.min(90, pct)) / 100;
    setWeights((prev) => ({ ...prev, masteryWeight: m, effortWeight: 1 - m }));
  };

  const setMicroWeight = (key: keyof NormalizedCompositeWeights['micro'], val: number) => {
    setWeights((prev) => ({
      ...prev,
      micro: { ...prev.micro, [key]: Math.max(0, val) / 100 },
    }));
  };

  const handleApplyLearnedWeights = (learned: NormalizedCompositeWeights) => {
    setWeights({
      masteryWeight: learned.masteryWeight,
      effortWeight: learned.effortWeight,
      recencyLambda: learned.recencyLambda,
      micro: { ...learned.micro },
    });
  };

  const handleCopyFeedback = (topic: string, text: string) => {
    if (navigator?.clipboard?.writeText) {
      navigator.clipboard.writeText(text).catch(() => {});
    }
    setCopiedTopic(topic);
    setTimeout(() => setCopiedTopic((cur) => (cur === topic ? '' : cur)), 2200);
  };

  const resetWeights = () => {
    setWeights({
      ...DEFAULT_COMPOSITE_WEIGHTS,
      micro: { ...DEFAULT_COMPOSITE_WEIGHTS.micro },
    });
  };

  if (loading) {
    return (
      <div className="loading">
        <span className="spinner" /> Computing adaptive mastery &amp; effort analytics…
      </div>
    );
  }

  if (error) return <Notice tone="error">{error}</Notice>;
  if (!data) return <Empty title="No analytics available" text="Complete and grade assessments to unlock mastery charts." />;

  const summary = data.summary || {};
  const confidence = summary.sampleConfidence || { level: 'empty', cautionNote: '' };
  const distBars = (data.distribution || []).map((b: any) => ({
    label: b.range,
    value: Number(b.count || 0),
  }));

  const normMicro = adaptive.normalizedWeights.micro;
  const microRows = [
    {
      key: 'timeEfficiency' as const,
      label: 'Session Duration Efficiency',
      value: adaptive.microAverages.timeEfficiency,
      weightPct: Math.round(normMicro.timeEfficiency * 100),
      desc: `Avg ${adaptive.microAverages.avgSessionMinutes} min active vs expected mark pacing (flags rapid guessing < 25%).`,
    },
    {
      key: 'interactionRate' as const,
      label: 'Interactions / Min (IPM)',
      value: adaptive.microAverages.interactionRate,
      weightPct: Math.round(normMicro.interactionRate * 100),
      desc: `Avg ${adaptive.microAverages.avgInteractionsPerMin} interactions/min (keystrokes, edits, formula & block actions).`,
    },
    {
      key: 'blockDwell' as const,
      label: 'Question-Block Dwell Balance',
      value: adaptive.microAverages.blockDwell,
      weightPct: Math.round(normMicro.blockDwell * 100),
      desc: 'Time spent per specific question block vs allocated mark-paced target.',
    },
    {
      key: 'evidenceDensity' as const,
      label: 'Working & Evidence Density',
      value: adaptive.microAverages.evidenceDensity,
      weightPct: Math.round(normMicro.evidenceDensity * 100),
      desc: 'Words per mark plus reasoning connectives, equations, and S.I. units.',
    },
    {
      key: 'revisionDepth' as const,
      label: 'Revision & Iteration Depth',
      value: adaptive.microAverages.revisionDepth,
      weightPct: Math.round(normMicro.revisionDepth * 100),
      desc: 'Draft self-corrections and iterative edits normalized per question.',
    },
    {
      key: 'focusIntegrity' as const,
      label: 'Focus Integrity Ratio',
      value: adaptive.microAverages.focusIntegrity,
      weightPct: Math.round(normMicro.focusIntegrity * 100),
      desc: 'Sustained in-paper attention adjusted for pardoned focus events.',
    },
    {
      key: 'persistence' as const,
      label: 'Persistence & Completeness',
      value: adaptive.microAverages.persistence,
      weightPct: Math.round(normMicro.persistence * 100),
      desc: 'Completion rate, attempt rate on hard items, and retry growth.',
    },
  ];

  return (
    <div className="page-stack">
      <div className="page-heading">
        <div>
          <div className="eyebrow">{role === 'teacher' ? 'ADAPTIVE COHORT INSIGHTS' : 'ADAPTIVE LEARNING PROGRESS'}</div>
          <h1>{role === 'teacher' ? 'Mastery & Effort Analytics' : 'My Adaptive Learning Analytics'}</h1>
          <p>
            A weighted mastery estimate that combines steady progress with observed effort, plus next-question difficulty tuning.
          </p>
        </div>
        <div className="ai-key-actions" style={{ marginTop: 0 }}>
          {workspaceMicroInputs.length > 0 && (
            <Button
              type="button"
              variant="quiet"
              onClick={() => setUseCalibrationSample((v) => !v)}
            >
              {useCalibrationSample ? 'Use live cohort data' : 'Preview calibration sample'}
            </Button>
          )}
          <Button
            type="button"
            variant="secondary"
            onClick={() => {
              const nowIso = new Date().toISOString();
              const csv = buildAdaptiveEffortCsv({
                exportedAtIso: nowIso,
                role,
                cohortSource: showingSampleCohort ? 'calibration_sample' : 'live',
                summary: {
                  ewmaMastery: adaptive.ewmaMastery,
                  observableEffort: derivativeBlendedEffort,
                  derivativeEffortFeed: sessionDerivativeReport.derivativeEffortScore,
                  compositeReadiness: adaptive.compositeReadiness,
                  thetaAbility: adaptive.thetaAbility,
                  nextTargetDifficultyB: adaptive.nextTargetDifficultyB,
                  recommendedTier: adaptive.recommendedTier,
                  quadrantLabel: adaptive.quadrant.label,
                  meanIntensityRate: sessionDerivativeReport.meanIntensityRate,
                  peakIntensityRate: sessionDerivativeReport.peakIntensityRate,
                  meanAcceleration: sessionDerivativeReport.meanAcceleration,
                  volatilityIndex: sessionDerivativeReport.volatilityIndex,
                  sustainedFlowRatio: sessionDerivativeReport.sustainedFlowRatio,
                  totalFocusAdjustedWork: sessionDerivativeReport.totalFocusAdjustedWork,
                },
                attempts: adaptive.evaluatedAttempts.map((att) => ({
                  label: att.label,
                  subject: att.subject,
                  scorePercent: att.scorePercent,
                  effortIndex: att.effortIndex,
                  interactionsPerMin: att.micro.interactionsPerMin,
                  timeEfficiency: att.micro.timeEfficiency,
                  blockDwell: att.micro.blockDwell,
                  revisionDepth: att.micro.revisionDepth,
                  evidenceDensity: att.micro.evidenceDensity,
                  focusIntegrity: att.micro.focusIntegrity,
                  persistence: att.micro.persistence,
                  compositeScore: att.compositeScore,
                  stakesWeight: att.stakesWeight,
                  bloomWeight: att.bloomWeight,
                  quadrantLabel: att.quadrant.label,
                  recommendedTier: att.recommendedTier,
                  rapidGuessFlag: att.micro.rapidGuessFlag,
                })),
                derivativePoints: sessionDerivativeReport.points,
                questionWeights: adaptiveWeightsReport.items.map((it) => ({
                  label: it.label,
                  topic: it.topic,
                  subject: it.subject,
                  baseMarks: it.baseMarks,
                  adjustedWeightMarks: it.adjustedWeightMarks,
                  weightDeltaPercent: it.weightDeltaPercent,
                  dwellSeconds: it.dwellSeconds,
                  targetSeconds: it.targetSeconds,
                  interactionsPerMin: it.interactionsPerMin,
                  blockEffortScore: it.blockEffortScore,
                  rawScorePercent: it.rawScorePercent,
                  pacingStatus: it.pacingStatus,
                  rationale: it.rationale,
                })),
                flaggedTopics: flaggedTopics.map((ft) => ({
                  topic: ft.topic,
                  subject: ft.subject,
                  severity: ft.severity,
                  attemptCount: ft.attemptCount,
                  avgEffort: ft.avgEffort,
                  avgScore: ft.avgScore,
                  effortScoreGap: ft.effortScoreGap,
                  formativeFeedback: ft.formativeFeedback,
                })),
              });
              const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
              const url = URL.createObjectURL(blob);
              const link = document.createElement('a');
              link.href = url;
              link.download = `papertrail-adaptive-effort-${nowIso.slice(0, 10)}.csv`;
              document.body.appendChild(link);
              link.click();
              document.body.removeChild(link);
              setTimeout(() => URL.revokeObjectURL(url), 1000);
              setCsvExported(true);
              setTimeout(() => setCsvExported(false), 2400);
            }}
          >
            {csvExported ? <Check size={15} /> : <Download size={15} />}
            {csvExported ? 'Exported CSV' : 'Export CSV'}
          </Button>
          <Button type="button" variant="secondary" onClick={() => setWeightsOpen((o) => !o)}>
            <SlidersHorizontal size={15} /> {weightsOpen ? 'Hide weights' : 'Tune weights'}
          </Button>
          <Button type="button" variant="secondary" onClick={load}>
            <RefreshCw size={15} /> Refresh
          </Button>
        </div>
      </div>

      {confidence.cautionNote && (
        <div className={'analytics-confidence-banner ' + confidence.level}>
          <AlertTriangle size={15} />
          <span>{confidence.cautionNote}</span>
        </div>
      )}

      {/* Adaptive AI & Observable Effort Headline Metrics */}
      <div className="stat-row">
        <Stat
          value={`${adaptive.ewmaMastery}%`}
          label="Weighted mastery (EWMA)"
          icon={TrendingUp}
          detail={`Recency λ=${adaptive.normalizedWeights.recencyLambda.toFixed(2)} · ${adaptive.masteryTrendDelta >= 0 ? '+' : ''}${adaptive.masteryTrendDelta}% trend`}
        />
        <Stat
          value={`${derivativeBlendedEffort}/100`}
          label="Observable effort index"
          icon={Activity}
          detail={`${adaptive.microAverages.avgSessionMinutes}m avg · dN/dt ${sessionDerivativeReport.meanIntensityRate}/m · ${adaptive.effortTrendDelta >= 0 ? '+' : ''}${adaptive.effortTrendDelta} trend`}
        />
        <Stat
          value={`${adaptive.compositeReadiness}/100`}
          label="Composite readiness"
          icon={BarChart3}
          detail={`${Math.round(adaptive.normalizedWeights.masteryWeight * 100)}% score · ${Math.round(adaptive.normalizedWeights.effortWeight * 100)}% effort`}
        />
        <Stat
          value={adaptive.recommendedTier}
          label="Adaptive next tier"
          icon={Compass}
          detail={`θ=${adaptive.thetaAbility} → target b=${adaptive.nextTargetDifficultyB} (~${adaptive.predictedSuccessAtTarget}% success)`}
        />
      </div>

      {/* Quadrant Diagnosis & Coaching Banner */}
      <section className={`section-card adaptive-diagnosis-card tone-${adaptive.quadrant.tone}`}>
        <div className="adaptive-diagnosis-head">
          <div>
            <span className="adaptive-kicker">
              Current Profile · {showingSampleCohort ? 'Calibration sample (grade papers to replace with live activity)' : 'Live workspace activity'}
            </span>
            <h2>{adaptive.quadrant.label}</h2>
            <p>{adaptive.quadrant.summary}</p>
          </div>
          <div className="adaptive-diagnosis-counts">
            <span>Breakthrough: <strong>{adaptive.quadrantCounts.breakthrough_mastery}</strong></span>
            <span>·</span>
            <span>Growth Zone: <strong>{adaptive.quadrantCounts.high_effort_growth}</strong></span>
            <span>·</span>
            <span>Coasting: <strong>{adaptive.quadrantCounts.coasting_underchallenged}</strong></span>
            <span>·</span>
            <span>At Risk: <strong>{adaptive.quadrantCounts.disengaged_risk}</strong></span>
          </div>
        </div>
        <div className="adaptive-coaching-action">
          <strong>Recommended adaptive action:</strong> {adaptive.quadrant.coachingAction}
          {adaptive.rapidGuessCount > 0 && (
            <span className="adaptive-rapid-flag">
              {' '}· ▲ {adaptive.rapidGuessCount} rapid-guessing attempt{adaptive.rapidGuessCount === 1 ? '' : 's'} detected (&lt;25% expected time)
            </span>
          )}
        </div>
      </section>

      {/* Interactive Adaptive Weight Calibration */}
      {weightsOpen && (
        <section className="section-card adaptive-weights-card">
          <div className="section-heading">
            <div>
              <h3><SlidersHorizontal size={16} /> Adaptive Algorithm Weight Controls</h3>
              <p>Adjust how much raw score accuracy vs observable effort and each micro-metric drive readiness. Weights auto-normalize to 100%.</p>
            </div>
            <Button type="button" variant="quiet" onClick={resetWeights}>
              <RotateCcw size={14} /> Reset weights
            </Button>
          </div>
          <div className="adaptive-sliders-grid">
            <label className="adaptive-slider-item">
              <div className="adaptive-slider-head">
                <strong>Score vs Effort Balance</strong>
                <span className="tabular-nums">
                  {Math.round(adaptive.normalizedWeights.masteryWeight * 100)}% Score / {Math.round(adaptive.normalizedWeights.effortWeight * 100)}% Effort
                </span>
              </div>
              <input
                type="range"
                min={10}
                max={90}
                step={5}
                value={Math.round(adaptive.normalizedWeights.masteryWeight * 100)}
                onChange={(e) => setMasteryPct(Number(e.target.value))}
                aria-label="Score versus effort weight balance"
              />
            </label>
            <label className="adaptive-slider-item">
              <div className="adaptive-slider-head">
                <strong>EWMA Recency Decay (λ)</strong>
                <span className="tabular-nums">{adaptive.normalizedWeights.recencyLambda.toFixed(2)}</span>
              </div>
              <input
                type="range"
                min={45}
                max={95}
                step={5}
                value={Math.round(adaptive.normalizedWeights.recencyLambda * 100)}
                onChange={(e) =>
                  setWeights((prev) => ({ ...prev, recencyLambda: Number(e.target.value) / 100 }))
                }
                aria-label="EWMA recency decay lambda"
              />
            </label>
            {microRows.map((row) => (
              <label key={row.key} className="adaptive-slider-item">
                <div className="adaptive-slider-head">
                  <strong>{row.label}</strong>
                  <span className="tabular-nums">{row.weightPct}%</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={50}
                  step={2}
                  value={Math.round((weights.micro[row.key] ?? normMicro[row.key]) * 100)}
                  onChange={(e) => setMicroWeight(row.key, Number(e.target.value))}
                  aria-label={`${row.label} micro-metric weight`}
                />
              </label>
            ))}
          </div>
        </section>
      )}

      {/* Effort-Mastery Quadrant + 5 Micro-Metric Bars */}
      <div className="analytics-charts-grid">
        <section className="section-card">
          <div className="section-heading">
            <div>
              <h3><Activity size={16} /> Effort vs Mastery Quadrant</h3>
              <p>Separates high-effort growth learners from coasting or rapid-guessing scripts.</p>
            </div>
          </div>
          <EffortMasteryQuadrantChart points={adaptive.evaluatedAttempts} />
        </section>

        <section className="section-card">
          <div className="section-heading">
            <div>
              <h3><Compass size={16} /> Observable Effort Micro-Metrics</h3>
              <p>Weighted contributions to the Effort Index ({adaptive.ewmaEffort}/100).</p>
            </div>
          </div>
          <div className="analytics-criterion-list">
            {microRows.map((row) => (
              <div key={row.key} className="analytics-criterion-row">
                <div className="analytics-criterion-head">
                  <strong>{row.label}</strong>
                  <span className="tabular-nums">
                    {row.value}/100 · weight {row.weightPct}%
                  </span>
                </div>
                <div className="analytics-meter-track">
                  <div className="analytics-meter-fill" style={{ width: `${Math.min(100, row.value)}%` }} />
                </div>
                <small className="muted">{row.desc}</small>
              </div>
            ))}
          </div>
        </section>
      </div>

      {/* Attempt-level Weighted Micro-Metric Table */}
      <section className="section-card">
        <div className="section-heading">
          <div>
            <h3>Attempt-Level Weighted Evaluation</h3>
            <p>Each entry incorporates exam stakes weight, Bloom cognitive weight, and observable effort micro-metrics.</p>
          </div>
        </div>
        <div className="adaptive-table-wrap">
          <table className="adaptive-table">
            <thead>
              <tr>
                <th>Assessment</th>
                <th>Raw Score</th>
                <th>Effort</th>
                <th>IPM</th>
                <th>Composite</th>
                <th>Stakes × Bloom</th>
                <th>Quadrant</th>
                <th>Next Tier</th>
              </tr>
            </thead>
            <tbody>
              {adaptive.evaluatedAttempts.map((att) => (
                <tr key={att.id}>
                  <td>
                    <strong>{att.label}</strong>
                    <div className="muted" style={{ fontSize: '0.78rem' }}>
                      {att.subject}
                      {att.micro.rapidGuessFlag ? ' · ▲ Rapid guess' : ''}
                    </div>
                  </td>
                  <td className="tabular-nums">{att.scorePercent}%</td>
                  <td className="tabular-nums">{att.effortIndex}/100</td>
                  <td className="tabular-nums">{att.micro.interactionsPerMin}/m</td>
                  <td className="tabular-nums"><strong>{att.compositeScore}</strong></td>
                  <td className="tabular-nums">{att.stakesWeight}× / {att.bloomWeight}×</td>
                  <td>{att.quadrant.label}</td>
                  <td>{att.recommendedTier}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Question-Block Dwell Time & Adaptive Question Weight Grading */}
      <section className="section-card">
        <div className="section-heading calculus-head-row">
          <div>
            <h3><Scale size={16} /> Adaptive Question-Block Weighting &amp; Dwell Time</h3>
            <p>
              Re-weights each question block using student effort (dwell time + IPM) and historical topic mastery while
              conserving total assessment marks ({adaptiveWeightsReport.totalBaseMarks}m).
            </p>
          </div>
          <label className="adaptive-band-control">
            <span>Max weight shift: <strong className="tabular-nums">±{weightBandPct}%</strong></span>
            <input
              type="range"
              min={5}
              max={40}
              step={1}
              value={weightBandPct}
              onChange={(e) => setWeightBandPct(Number(e.target.value))}
              aria-label="Maximum adaptive question weight adjustment band"
            />
          </label>
        </div>

        <div className="calculus-meta-line">
          <span className="tabular-nums">Raw Weighted Score: <strong>{adaptiveWeightsReport.rawWeightedPercent}%</strong></span>
          <span aria-hidden="true">·</span>
          <span className="tabular-nums">Adaptive Effort-Weighted Score: <strong>{adaptiveWeightsReport.adaptiveWeightedPercent}%</strong></span>
          <span aria-hidden="true">·</span>
          <span className="tabular-nums">
            Shift: <strong>{adaptiveWeightsReport.adaptiveShiftPercent >= 0 ? '+' : ''}{adaptiveWeightsReport.adaptiveShiftPercent}%</strong>
          </span>
          <span aria-hidden="true">·</span>
          <span>Dashed line = target mark-paced dwell time</span>
        </div>

        <div className="analytics-charts-grid">
          <div className="calculus-subpanel">
            <div className="calculus-pillar-title"><Clock3 size={13} /> Time Spent per Question Block</div>
            <QuestionBlockDwellChart items={adaptiveWeightsReport.items} />
          </div>
          <div
            className={
              'calculus-subpanel effort-intensity-panel' +
              (hasSignificantPaceShift(sessionDerivativeReport) ? ' is-pace-shifting' : '')
            }
          >
            <div className="calculus-pillar-title effort-intensity-head">
              <span className="effort-intensity-title-group">
                <Activity size={13} /> Instantaneous Interaction Intensity (dN/dt)
              </span>
              <span
                className={
                  'effort-intensity-readout tabular-nums' +
                  (hasSignificantPaceShift(sessionDerivativeReport) ? ' is-pulsing' : '')
                }
                title={
                  hasSignificantPaceShift(sessionDerivativeReport)
                    ? 'Significant interaction pace shift detected (d²N/dt² or burst/drop phase)'
                    : 'Steady interaction cadence'
                }
              >
                <span className="effort-pace-dot" aria-hidden="true" />
                {sessionDerivativeReport.meanIntensityRate}/m
                {hasSignificantPaceShift(sessionDerivativeReport) ? ' · Pace shift' : ''}
              </span>
            </div>
            <InteractionDerivativeChart points={sessionDerivativeReport.points} />
            <div className="calculus-meta-line" style={{ borderBottom: 0, paddingBottom: 0 }}>
              <span>{sessionDerivativeReport.summaryLabel}</span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">Peak <strong>{sessionDerivativeReport.peakIntensityRate}/m</strong></span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">d²N/dt² <strong>{sessionDerivativeReport.meanAcceleration >= 0 ? '+' : ''}{sessionDerivativeReport.meanAcceleration}</strong></span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">Flow <strong>{Math.round(sessionDerivativeReport.sustainedFlowRatio * 100)}%</strong></span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">Effort feed <strong>{sessionDerivativeReport.derivativeEffortScore}/100</strong></span>
            </div>
          </div>
        </div>

        <div className="calculus-subpanel" style={{ marginTop: 12 }}>
          <div className="calculus-pillar-title">Adjusted Question Weights (Marks Conserved)</div>
          <div className="adaptive-table-wrap">
            <table className="adaptive-table compact-table">
              <thead>
                <tr>
                  <th>Block</th>
                  <th>Base → Adj</th>
                  <th>Δ%</th>
                  <th>Effort</th>
                  <th>Raw</th>
                  <th>Pacing</th>
                </tr>
              </thead>
              <tbody>
                {adaptiveWeightsReport.items.map((it) => (
                  <tr key={it.questionId} title={it.rationale}>
                    <td>
                      <strong>{it.label}</strong>
                      <div className="muted" style={{ fontSize: '0.74rem' }}>{it.topic}</div>
                    </td>
                    <td className="tabular-nums">
                      {it.baseMarks}m → <strong>{it.adjustedWeightMarks}m</strong>
                    </td>
                    <td className={`tabular-nums ${it.weightDeltaPercent > 0 ? 'delta-pos' : it.weightDeltaPercent < 0 ? 'delta-neg' : ''}`}>
                      {it.weightDeltaPercent > 0 ? '+' : ''}{it.weightDeltaPercent}%
                    </td>
                    <td className="tabular-nums">{it.blockEffortScore}/100</td>
                    <td className="tabular-nums">{it.rawScorePercent}%</td>
                    <td className="pacing-label">{it.pacingStatus}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      {/* Automatically Flagged High-Effort / Low-Performance Topics & Scaffolded Questions */}
      <section className="section-card">
        <div className="section-heading">
          <div>
            <h3><Flag size={16} /> Flagged High-Effort / Low-Performance Topics</h3>
            <p>
              Automatically highlights topics where students show strong observable effort (≥65/100) yet low raw scores (≤65%),
              with targeted formative feedback and easier scaffolded versions of future questions.
            </p>
          </div>
        </div>

        {flaggedTopics.length === 0 ? (
          <div className="calculus-idle-note">
            No topics currently exceed the high-effort / low-performance gap threshold.
          </div>
        ) : (
          <div className="flagged-topics-list">
            {flaggedTopics.map((item) => {
              const isOpen = !!expandedTopics[item.topic];
              return (
                <article key={`${item.subject}-${item.topic}`} className={`flagged-topic-item severity-${item.severity}`}>
                  <div className="flagged-topic-head">
                    <div>
                      <div className="flagged-topic-meta">
                        <strong>{item.severity === 'high' ? '▲ High Priority' : '● Moderate Priority'}</strong>
                        <span aria-hidden="true">·</span>
                        <span>{item.subject}</span>
                        <span aria-hidden="true">·</span>
                        <span className="tabular-nums">{item.attemptCount} record{item.attemptCount === 1 ? '' : 's'}</span>
                      </div>
                      <h4>{item.topic}</h4>
                    </div>
                    <div className="flagged-topic-stats tabular-nums">
                      <span>Effort <strong>{item.avgEffort}/100</strong></span>
                      <span aria-hidden="true">·</span>
                      <span>Raw Score <strong>{item.avgScore}%</strong></span>
                      <span aria-hidden="true">·</span>
                      <span>Gap <strong>+{item.effortScoreGap}</strong></span>
                      <span aria-hidden="true">·</span>
                      <span>{(item.avgDwellSeconds / 60).toFixed(1)}m avg · {item.avgInteractionsPerMin} IPM</span>
                    </div>
                  </div>

                  <p className="flagged-feedback-copy">{item.formativeFeedback}</p>

                  <div className="flagged-topic-actions">
                    <Button
                      type="button"
                      variant="secondary"
                      onClick={() => handleCopyFeedback(item.topic, item.formativeFeedback)}
                    >
                      {copiedTopic === item.topic ? <Check size={14} /> : <Copy size={14} />}
                      {copiedTopic === item.topic ? 'Feedback copied' : 'Copy formative feedback'}
                    </Button>
                    <Button
                      type="button"
                      variant="quiet"
                      onClick={() =>
                        setExpandedTopics((prev) => ({ ...prev, [item.topic]: !prev[item.topic] }))
                      }
                      aria-expanded={isOpen}
                    >
                      {isOpen ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                      {isOpen
                        ? 'Hide scaffolded questions'
                        : `View ${item.scaffoldedQuestions.length} scaffolded future questions`}
                    </Button>
                  </div>

                  {isOpen && (
                    <div className="scaffolded-list">
                      {item.scaffoldedQuestions.map((sq, sIdx) => (
                        <div key={sIdx} className="scaffolded-card">
                          <div className="scaffolded-card-head">
                            <strong>{sq.title}</strong>
                            <span className="muted tabular-nums">
                              {sq.originalBloom} → {sq.scaffoldedBloom} · {sq.recommendedMarks} marks
                            </span>
                          </div>
                          <p className="scaffolded-prompt">{sq.prompt}</p>
                          <ol className="scaffolded-steps">
                            {sq.guidedSteps.map((st, idx) => (
                              <li key={idx}>{st}</li>
                            ))}
                          </ol>
                          <div className="scaffolded-starter">
                            <strong>Sentence starter:</strong> {sq.sentenceStarter}
                          </div>
                          <div className="muted" style={{ fontSize: '0.78rem' }}>
                            <strong>Hint:</strong> {sq.hint}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* Real Python 3 Calculus AI Training Console */}
      <CalculusTrainerCard
        samples={calculusSamples}
        onApplyLearnedWeights={handleApplyLearnedWeights}
      />

      {/* Original Cohort / Personal Charts */}
      <div className="analytics-charts-grid">
        <section className="section-card">
          <div className="section-heading">
            <h3><BarChart3 size={16} /> Score Band Distribution</h3>
          </div>
          <D3BarChart data={distBars} barColor="var(--action)" />
        </section>

        {role === 'teacher' ? (
          <section className="section-card">
            <div className="section-heading">
              <h3><TrendingUp size={16} /> Average % by Assessment</h3>
            </div>
            {(data.byAssessment || []).filter((a: any) => a.average_percent != null).length > 0 ? (
              <D3BarChart
                data={(data.byAssessment || [])
                  .filter((a: any) => a.average_percent != null)
                  .slice(0, 8)
                  .map((a: any) => ({
                    id: a.id,
                    label: a.title,
                    value: Number(a.average_percent || 0),
                  }))}
                valueSuffix="%"
                barColor="var(--green)"
                onSelectBar={(item) => item.id && onOpenAssessment?.(item.id)}
              />
            ) : (
              <Empty title="No graded papers yet" text="Grade student responses to see assessment averages." />
            )}
          </section>
        ) : (
          <section className="section-card">
            <div className="section-heading">
              <h3><TrendingUp size={16} /> Subject Mastery</h3>
            </div>
            {(data.bySubject || []).length > 0 ? (
              <D3BarChart
                data={(data.bySubject || []).map((s: any) => ({
                  label: s.subject,
                  value: Number(s.average_percent || 0),
                }))}
                valueSuffix="%"
                barColor="var(--green)"
              />
            ) : (
              <Empty title="No subject mastery data yet" text="Published scores by subject will appear here." />
            )}
          </section>
        )}
      </div>

      {role === 'teacher' && (data.byCriterion || []).length > 0 && (
        <section className="section-card">
          <h3>Criterion Mastery Breakdown</h3>
          <div className="analytics-criterion-list">
            {(data.byCriterion || []).map((c: any) => (
              <div key={c.name} className="analytics-criterion-row">
                <div className="analytics-criterion-head">
                  <strong>{c.name}</strong>
                  <span className="tabular-nums">{c.average_percent}% ({c.entries} graded entries)</span>
                </div>
                <div className="analytics-meter-track">
                  <div className="analytics-meter-fill" style={{ width: `${Math.min(100, c.average_percent)}%` }} />
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {role === 'teacher' && (data.questionHeatmap || []).length > 0 && (() => {
        const failureAlerts = computeLowestMasteryAlerts(data.questionHeatmap || [], 50, 4);
        return (
          <>
            {failureAlerts.length > 0 && (
              <section className="section-card analytics-failure-alerts" aria-label="Item-Level Failure Alerts">
                <div className="section-heading">
                  <div>
                    <div className="eyebrow">ITEM-LEVEL FAILURE ALERTS</div>
                    <h3>Questions where &lt;50% of students reached mastery</h3>
                    <p>Spot high-friction prompts quickly and schedule a quick reteach or scaffolded follow-up.</p>
                  </div>
                </div>
                <div className="analytics-failure-alert-list">
                  {failureAlerts.map((item) => (
                    <article key={`alert-${item.question_id}`} className="analytics-failure-alert-row">
                      <div className="analytics-failure-alert-copy">
                        <strong>
                          {item.assessment_title} · Q{item.label}
                        </strong>
                        <p className="muted">{item.prompt}</p>
                      </div>
                      <div className="analytics-failure-alert-meta">
                        <span className="tabular-nums failure-pct">{item.average_percent}% avg</span>
                        <span className="muted tabular-nums">
                          {item.graded_count} graded · {item.max_marks}m
                        </span>
                      </div>
                    </article>
                  ))}
                </div>
              </section>
            )}
            <section className="section-card">
              <h3>Hardest Questions (Lowest Mastery First)</h3>
              <div className="analytics-heatmap-list">
                {(data.questionHeatmap || []).map((q: any) => (
                  <div key={q.question_id} className="analytics-heat-row">
                    <div>
                      <strong>{q.assessment_title} · Q {q.label}</strong>
                      <p className="muted">{q.prompt}</p>
                    </div>
                    <div className="analytics-heat-badge">
                      <strong className="tabular-nums">{q.average_percent}%</strong>
                      <span>{q.graded_count} graded · {q.max_marks}m</span>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          </>
        );
      })()}
    </div>
  );
}
