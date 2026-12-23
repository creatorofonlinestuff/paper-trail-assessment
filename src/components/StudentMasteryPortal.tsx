import React, { useMemo, useState } from 'react';
import { Brain, CalendarClock, LineChart, Sparkles, Target } from 'lucide-react';
import { Badge, Disclosure, Popover, Progress, StatTile, Table, TBody, TD, TH, THead, TR, Tabs } from './ui/pt-ui';
import { Button } from './UI';
import { absorbingMarkovForecast, encodeGrowthState, growthStateBytes, smoothGrowth } from '../lib/math/growthKalman';
import { diagnoseDina } from '../lib/math/mirtDiagnosis';
import { solveKnapsack, type KnapsackItem } from '../lib/math/pomdpKnapsack';
import { createPcg64 } from '../lib/math/pcg64';
import { createFsrsCard, fsrsRetrievability, updateFsrs } from '../lib/math/adaptiveEngine';

const DAY_MS = 86_400_000;

const SKILLS = ['Cell transport', 'Osmosis', 'Active transport', 'Surface area', 'ATP supply'];
const DINA_ITEMS = [
  { id: 'd1', q: [1], guess: 0.1, slip: 0.1 },
  { id: 'd2', q: [0, 1], guess: 0.1, slip: 0.12 },
  { id: 'd3', q: [0, 0, 1], guess: 0.12, slip: 0.1 },
  { id: 'd4', q: [0, 0, 0, 1], guess: 0.1, slip: 0.15 },
  { id: 'd5', q: [0, 0, 0, 0, 1], guess: 0.15, slip: 0.1 },
  { id: 'd6', q: [1, 1], guess: 0.1, slip: 0.1 },
  { id: 'd7', q: [0, 1, 1], guess: 0.1, slip: 0.1 },
  { id: 'd8', q: [1, 1, 0, 0, 1], guess: 0.1, slip: 0.1 },
];
const DINA_RESPONSES = [1, 1, 1, 0, 1, 1, 1, 0];

const OBSERVATIONS = [
  { score: 0.38, dtDays: 7 },
  { score: 0.46, dtDays: 7 },
  { score: 0.41, dtDays: 7 },
  { score: 0.58, dtDays: 7 },
  { score: 0.66, dtDays: 7 },
  { score: 0.52, dtDays: 7 },
  { score: 0.71, dtDays: 7 },
];

const PHASE_TRANSITION = [
  [0.5, 0.3, 0.2, 0],
  [0.15, 0.45, 0.3, 0.1],
  [0.05, 0.2, 0.55, 0.2],
  [0, 0, 0, 1],
];

const PRACTICE_ITEMS: KnapsackItem[] = [
  { id: 'item-osmosis-mcq', value: 0.42, timeMinutes: 3, category: 'mcq' },
  { id: 'item-diffusion-mcq', value: 0.38, timeMinutes: 2, category: 'mcq' },
  { id: 'item-water-potential-mcq', value: 0.55, timeMinutes: 4, category: 'mcq' },
  { id: 'item-surface-area-mcq', value: 0.31, timeMinutes: 2, category: 'mcq' },
  { id: 'item-atp-mcq', value: 0.47, timeMinutes: 3, category: 'mcq' },
  { id: 'item-active-transport-mcq', value: 0.29, timeMinutes: 2, category: 'mcq' },
  { id: 'item-osmosis-long', value: 0.82, timeMinutes: 12, category: 'long' },
  { id: 'item-transport-long', value: 0.74, timeMinutes: 10, category: 'long' },
  { id: 'item-data-analysis', value: 0.61, timeMinutes: 8, category: 'short' },
  { id: 'item-evaluate-method', value: 0.58, timeMinutes: 7, category: 'short' },
];

const LABELS: Record<string, string> = Object.fromEntries(PRACTICE_ITEMS.map((item) => [item.id, item.id.replace('item-', '').replace(/-/g, ' ')]));

function Sparkline({ values, label }: { values: number[]; label: string }) {
  const width = 360;
  const height = 96;
  const min = Math.min(...values, 0);
  const max = Math.max(...values, 1);
  const span = max - min || 1;
  const points = values
    .map((value, index) => `${((index / Math.max(1, values.length - 1)) * width).toFixed(1)},${(height - ((value - min) / span) * (height - 12) - 6).toFixed(1)}`)
    .join(' ');
  return (
    <svg viewBox={`0 0 ${width} ${height}`} width="100%" height={height} role="img" aria-label={label} style={{ color: 'var(--accent, #b4532a)' }}>
      <title>{label}</title>
      <polyline points={points} fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" />
      {values.map((value, index) => (
        <circle
          key={index}
          cx={(index / Math.max(1, values.length - 1)) * width}
          cy={height - ((value - min) / span) * (height - 12) - 6}
          r={2.5}
          fill="currentColor"
        />
      ))}
    </svg>
  );
}

export function StudentMasteryPortal({ studentName = 'Avery Chen' }: { studentName?: string }) {
  const [view, setView] = useState<'growth' | 'skills' | 'review'>('growth');
  const [practicePlan, setPracticePlan] = useState<string[] | null>(null);

  const trajectory = useMemo(() => smoothGrowth(OBSERVATIONS, { processNoise: 0.05, measurementNoise: 0.3 }), []);
  const latest = trajectory[trajectory.length - 1];
  const diagnosis = useMemo(() => diagnoseDina(DINA_ITEMS, DINA_RESPONSES, SKILLS.length), []);
  const forecast = useMemo(() => absorbingMarkovForecast(PHASE_TRANSITION, 3), []);

  const reviewCards = useMemo(() => {
    const nowMs = Date.UTC(2026, 11, 21);
    const cards = [
      { id: 'card-osmosis', topic: 'Osmosis and water potential', stability: 9.4, lastReview: nowMs - 5 * DAY_MS, reps: 3 },
      { id: 'card-atp', topic: 'ATP hydrolysis', stability: 3.1, lastReview: nowMs - 4 * DAY_MS, reps: 1 },
      { id: 'card-sa', topic: 'Surface area to volume', stability: 21, lastReview: nowMs - 2 * DAY_MS, reps: 6 },
    ];
    return cards.map((card) => {
      const elapsed = (nowMs - card.lastReview) / DAY_MS;
      const retrievability = fsrsRetrievability(elapsed, card.stability);
      const next = updateFsrs(
        { ...createFsrsCard(card.lastReview), stability: card.stability, difficulty: 5, reps: card.reps },
        'good',
        { nowMs, elapsedDays: elapsed },
      );
      return { ...card, elapsed, retrievability, intervalDays: next.intervalDays, dueMs: next.card.dueMs };
    });
  }, []);

  const buildPracticeSet = () => {
    const solution = solveKnapsack(PRACTICE_ITEMS, {
      maxTimeMinutes: 45,
      categoryTargets: { mcq: 4, short: 1, long: 1 },
    });
    // Deterministic option order for the assembled set.
    const generator = createPcg64(`${studentName}:practice`);
    setPracticePlan(generator.shuffle(solution.selectedIds));
  };

  const masteryPercent = Math.round(Math.max(0, Math.min(1, latest.mastery)) * 100);
  const velocityPerWeek = Number((latest.velocity * 7).toFixed(3));

  return (
    <section className="section-card" aria-label="Student mastery and review portal">
      <div className="section-heading">
        <div>
          <div className="eyebrow">
            <Brain size={13} /> STUDENT MASTERY · {studentName.toUpperCase()}
          </div>
          <h2>Growth, sub-skills and spaced review</h2>
          <p>Kalman-smoothed mastery, DINA sub-skill diagnosis, absorbing-Markov time-to-mastery and one-click practice.</p>
        </div>
        <Badge tone={masteryPercent >= 60 ? 'success' : 'warning'}>Mastery {masteryPercent}%</Badge>
      </div>

      <Tabs
        ariaLabel="Student mastery views"
        value={view}
        onChange={setView}
        items={[
          { id: 'growth', label: 'Growth' },
          { id: 'skills', label: `Sub-skills (${diagnosis.missingSkills.length} gaps)` },
          { id: 'review', label: `FSRS review (${reviewCards.length})` },
        ]}
      />

      {view === 'growth' && (
        <div className="page-stack">
          <div className="pt-stat-row" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 12 }}>
            <StatTile label="Smoothed mastery" value={`${masteryPercent}%`} hint="Kalman posterior" tone="accent" />
            <StatTile label="Velocity" value={`${velocityPerWeek > 0 ? '+' : ''}${velocityPerWeek}`} hint="per week" tone={velocityPerWeek >= 0 ? 'success' : 'danger'} />
            <StatTile label="Sessions to mastery" value={forecast.expectedSteps[0].toFixed(1)} hint="from the current phase" />
            <StatTile label="State payload" value={`${growthStateBytes(latest)} B`} hint="under the 150 B cap" />
          </div>
          <Sparkline values={trajectory.map((state) => state.mastery)} label="Smoothed mastery trajectory across seven weeks" />
          <Disclosure summary="Raw Kalman state (encoded)">
            <code style={{ wordBreak: 'break-all' }}>{encodeGrowthState(latest)}</code>
            <p className="muted small-note">5 float32 values: mastery, velocity and the symmetric covariance. {decodeSummary(latest)}</p>
          </Disclosure>
        </div>
      )}

      {view === 'skills' && (
        <div className="page-stack">
          <div className="pt-plan-strengths" style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            {SKILLS.map((skill, index) => {
              const probability = diagnosis.marginal[index];
              const tone = probability >= 0.7 ? 'success' : probability >= 0.4 ? 'warning' : 'danger';
              return (
                <Badge key={skill} tone={tone} title={`Marginal mastery ${(probability * 100).toFixed(0)}%`}>
                  {skill} · {(probability * 100).toFixed(0)}%
                </Badge>
              );
            })}
          </div>
          <Progress value={diagnosis.marginal.reduce((sum, value) => sum + value, 0) / SKILLS.length * 100} label="Average sub-skill mastery" />
          <Table>
            <THead>
              <TR>
                <TH>Sub-skill</TH>
                <TH>Mastery</TH>
                <TH>Status</TH>
              </TR>
            </THead>
            <TBody>
              {SKILLS.map((skill, index) => (
                <TR key={skill}>
                  <TD>{skill}</TD>
                  <TD>{(diagnosis.marginal[index] * 100).toFixed(1)}%</TD>
                  <TD>
                    <Badge tone={diagnosis.missingSkills.includes(index) ? 'danger' : 'success'}>
                      {diagnosis.missingSkills.includes(index) ? 'Needs work' : 'Mastered'}
                    </Badge>
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
          <p className="muted small-note">
            Exact posterior over {diagnosis.profiles} attribute profiles via single-AND Q-matrix bitmasks; the MAP profile has probability {diagnosis.mapProbability}.
          </p>
        </div>
      )}

      {view === 'review' && (
        <div className="page-stack">
          <div className="pt-stat-row" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 12 }}>
            <StatTile label="Due now" value={reviewCards.filter((card) => card.retrievability < 0.9).length} hint="below 90% retention" tone="warning" />
            <StatTile label="Next interval" value={`${Math.min(...reviewCards.map((card) => card.intervalDays)).toFixed(1)} d`} hint="FSRS scheduler" />
            <StatTile label="Sessions to mastery" value={forecast.expectedSteps[2].toFixed(1)} hint="from proficient" tone="accent" />
          </div>
          <Table>
            <THead>
              <TR>
                <TH>Card</TH>
                <TH>Retrievability</TH>
                <TH>Next interval</TH>
                <TH>Due</TH>
              </TR>
            </THead>
            <TBody>
              {reviewCards.map((card) => (
                <TR key={card.id}>
                  <TD>{card.topic}</TD>
                  <TD>
                    <Badge tone={card.retrievability >= 0.9 ? 'success' : card.retrievability >= 0.7 ? 'warning' : 'danger'}>
                      {(card.retrievability * 100).toFixed(0)}%
                    </Badge>
                  </TD>
                  <TD>{card.intervalDays.toFixed(1)} days</TD>
                  <TD>{new Date(card.dueMs || 0).toLocaleDateString()}</TD>
                </TR>
              ))}
            </TBody>
          </Table>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <Button type="button" onClick={buildPracticeSet}>
              <Sparkles size={14} /> Build my practice set
            </Button>
            <Popover ariaLabel="How the practice set is chosen" trigger={<button type="button" className="text-button">How this is chosen</button>}>
              <div className="pt-how-calc">
                <strong>Study planner + paper shuffling</strong>
                <p>
                  The planner picks the questions that teach the most within your 45-minute cap while keeping the
                  blueprint balance (4 quick checks, 1 short answer, 1 long answer). The order is shuffled the same way
                  every time, so the same student always rebuilds the same set.
                </p>
              </div>
            </Popover>
          </div>
          {practicePlan && (
            <div className="pt-plan-strengths" style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              {practicePlan.map((id, index) => (
                <Badge key={id} tone="accent">
                  {index + 1}. {LABELS[id] || id}
                </Badge>
              ))}
            </div>
          )}
          <p className="muted small-note">
            <Target size={12} /> Absorption probability from the current phase: {(forecast.absorptionProbabilities[0] * 100).toFixed(0)}% ·
            <CalendarClock size={12} /> Fundamental matrix computed from the absorbing chain.
          </p>
        </div>
      )}
    </section>
  );
}

function decodeSummary(state: { mastery: number; velocity: number; p00: number; p01: number; p11: number }): string {
  return `mastery ${state.mastery.toFixed(2)}, velocity ${state.velocity.toFixed(3)}, covariance [${state.p00.toFixed(2)}, ${state.p01.toFixed(2)}, ${state.p11.toFixed(2)}]`;
}
