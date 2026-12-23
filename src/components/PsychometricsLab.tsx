import { useMemo, useState } from 'react';
import {
  abilityQuadrature,
  createExposureState,
  estimateAbility,
  itemInformation3PL,
  probability3PL,
  recordExposure,
  selectNextItem,
  type ExposureState,
  type IrtItem,
  type ResponseRecord,
} from '../lib/psychometrics/irtAdaptiveEngine';
import {
  applyForgetting,
  createSkillState,
  masteryMatrix,
  nextHighLeverageStandard,
  updateSkills,
  type SkillMastery,
} from '../lib/psychometrics/bayesianKnowledgeTracing';

const NOW = Date.UTC(2026, 11, 22, 9, 0, 0);
const DAY = 86_400_000;

const POOL: IrtItem[] = [
  { id: 'A1', a: 1.4, b: -1.4, c: 0.15, standard: 'TEKS 8.4C' },
  { id: 'A2', a: 1.9, b: -0.6, c: 0.2, standard: 'TEKS 8.4C' },
  { id: 'A3', a: 1.1, b: 0.2, c: 0.1, standard: 'TEKS 8.4C' },
  { id: 'B1', a: 1.7, b: -0.9, c: 0.18, standard: 'TEKS 7.4A' },
  { id: 'B2', a: 1.2, b: 0.5, c: 0.12, standard: 'TEKS 7.4A' },
  { id: 'B3', a: 2.1, b: 1.1, c: 0.22, standard: 'TEKS 7.4A' },
  { id: 'C1', a: 1.5, b: -0.2, c: 0.1, standard: 'TEKS 6.2B' },
  { id: 'C2', a: 1.8, b: 1.4, c: 0.25, standard: 'TEKS 6.2B' },
];

const BLUEPRINT = [
  { standard: 'TEKS 8.4C', target: 2, max: 2 },
  { standard: 'TEKS 7.4A', target: 2, max: 2 },
  { standard: 'TEKS 6.2B', target: 1, max: 1 },
];

const SIMULATION_UNIFORMS = [0.62, 0.31, 0.87, 0.44, 0.73, 0.19, 0.55, 0.91];
const TRUE_THETA = 0.4;

const SEED_STATES: SkillMastery[] = [
  { ...createSkillState('TEKS 8.4C', {}, NOW), mastery: 0.92, lastPracticedAt: NOW - 2 * DAY },
  { ...createSkillState('TEKS 7.4A', {}, NOW), mastery: 0.41, lastPracticedAt: NOW - 9 * DAY },
  { ...createSkillState('TEKS 6.2B', {}, NOW), mastery: 0.68, lastPracticedAt: NOW - 4 * DAY },
  { ...createSkillState('TEKS 8.2A', {}, NOW), mastery: 0.25, lastPracticedAt: NOW - 16 * DAY },
  { ...createSkillState('TEKS 7.7B', {}, NOW), mastery: 0.81, lastPracticedAt: NOW - 1 * DAY },
  { ...createSkillState('TEKS 6.5A', {}, NOW), mastery: 0.55, lastPracticedAt: NOW - 6 * DAY },
];

export function PsychometricsLab() {
  const [responses, setResponses] = useState<ResponseRecord[]>([]);
  const [exposure, setExposure] = useState<ExposureState>(() => createExposureState());
  const [tick, setTick] = useState(0);
  const [lastDecision, setLastDecision] = useState<string>('Nothing administered yet.');
  const [states, setStates] = useState<SkillMastery[]>(SEED_STATES);

  const administered = responses.map((response) => response.itemId);
  const answeredItems = administered
    .map((id) => POOL.find((candidate) => candidate.id === id))
    .filter((candidate): candidate is IrtItem => Boolean(candidate));
  const estimate = useMemo(
    () => estimateAbility(answeredItems, responses.map((response) => response.correct)),
    // responses and answeredItems are derived from the same state
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [responses],
  );

  const next = selectNextItem(POOL, estimate.theta, {
    administered,
    blueprint: BLUEPRINT,
    exposure,
    maxExposure: 0.35,
    random: () => SIMULATION_UNIFORMS[tick % SIMULATION_UNIFORMS.length],
  });

  const rows = masteryMatrix(states, { now: NOW, halfLifeDays: 14 });
  const recommendation = nextHighLeverageStandard(states, { now: NOW });

  const administer = () => {
    if (!next.item) return;
    const item = next.item;
    const probability = probability3PL(TRUE_THETA, item);
    const correct = SIMULATION_UNIFORMS[tick % SIMULATION_UNIFORMS.length] < probability;
    setResponses((current) => [...current, { itemId: item.id, correct }]);
    setExposure((current) => recordExposure(current, item.id, true));
    setLastDecision(
      `${item.id} (${item.standard ?? 'unassigned'}) · ${correct ? 'correct' : 'incorrect'} · I=${itemInformation3PL(
        estimate.theta,
        item,
      ).toFixed(2)} · ${next.reason}`,
    );
    setTick((current) => current + 1);
  };

  const reset = () => {
    setResponses([]);
    setExposure(createExposureState());
    setTick(0);
    setLastDecision('Nothing administered yet.');
  };

  const practice = (standard: string, correct: boolean) => {
    setStates((current) => updateSkills(current, [{ standard, correct, at: NOW }], {}, NOW));
  };

  return (
    <section className="section-card" aria-label="Adaptive practice and mastery lab">
      <div className="section-heading">
        <div>
          <div className="eyebrow">ADAPTIVE PRACTICE · SMART QUESTION CHOICE + MASTERY TRACKING</div>
          <h2>Adaptive ability and TEKS mastery</h2>
          <p>
            Fisher-information item selection with content balancing and Sympson-Hetter exposure control,
            alongside a four-parameter Bayesian knowledge-tracing HMM with forgetting decay.
          </p>
        </div>
        <span className="pt-badge is-study">theta {estimate.theta.toFixed(2)} ± {estimate.se.toFixed(2)}</span>
      </div>

      <div className="pt-stat-row" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 12 }}>
        {[
          { label: 'Ability (EAP → Newton)', value: estimate.theta.toFixed(3) },
          { label: 'Posterior SE', value: estimate.se.toFixed(3) },
          { label: 'Items administered', value: `${responses.length} / ${POOL.length}` },
          { label: 'Grid points', value: String(abilityQuadrature().theta.length) },
        ].map((stat) => (
          <div className="stat-card" key={stat.label}>
            <span>{stat.label}</span>
            <strong>{stat.value}</strong>
          </div>
        ))}
      </div>

      <div className="page-stack" style={{ marginTop: 12 }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          <button type="button" className="button" onClick={administer} disabled={!next.item}>
            Administer next item
          </button>
          <button type="button" className="text-button" onClick={reset} style={{ minWidth: 64 }}>
            Reset
          </button>
        </div>
        <p className="muted small-note">{lastDecision}</p>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
          {responses.map((response, index) => {
            const item = POOL.find((candidate) => candidate.id === response.itemId);
            return (
              <span key={`${response.itemId}-${index}`} className={`pt-badge ${response.correct ? 'success' : 'danger'}`}>
                {response.itemId} · {item?.standard ?? '—'} · {response.correct ? '✓' : '✗'}
              </span>
            );
          })}
        </div>
      </div>

      <hr />

      <div className="section-heading">
        <div>
          <div className="eyebrow">TEKS MASTERY MATRIX</div>
          <h2>Retention bands and the next high-leverage standard</h2>
        </div>
        {recommendation && <span className="pt-badge is-partial">Next: {recommendation}</span>}
      </div>

      <div className="page-stack">
        {rows.map((row) => (
          <div
            key={row.standard}
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              gap: 10,
              padding: '8px 10px',
              borderLeft: `4px solid var(--tone-${row.band === 'mastered' ? 'mastery' : row.band === 'developing' ? 'partial' : 'flagged'})`,
              background: 'var(--surface-elevated)',
              borderRadius: 8,
            }}
          >
            <strong style={{ flex: '1 1 140px' }}>{row.standard}</strong>
            <span className="pt-badge">{row.band}</span>
            <span className="row-metric">{(row.retention * 100).toFixed(0)}%</span>
            <span style={{ display: 'flex', gap: 6 }}>
              <button type="button" className="text-button" onClick={() => practice(row.standard, true)} style={{ minWidth: 64 }}>
                Correct
              </button>
              <button type="button" className="text-button" onClick={() => practice(row.standard, false)} style={{ minWidth: 64 }}>
                Miss
              </button>
            </span>
          </div>
        ))}
        <p className="muted small-note">
          After {states.length} standards the weakest retained skill is{' '}
          {rows[0] ? `${rows[0].standard} at ${(applyForgetting(rows[0].mastery, rows[0].daysSincePractice) * 100).toFixed(0)}%` : 'not yet known'}.
        </p>
      </div>
    </section>
  );
}
