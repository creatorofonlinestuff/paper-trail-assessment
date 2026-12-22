/**
 * Certainty-flag threshold tuner.
 *
 * Controlled by the queue: every slider/toggle edit flows through
 * `onChange`, and the live workload bar recomputes `simulateModerationLoad`
 * in memory, so the teacher sees the exact routing impact before saving.
 */

import React, { useMemo } from 'react';
import { Badge } from './ui/pt-ui';
import { Button } from './UI';
import {
  DEFAULT_MODERATION_POLICY,
  MODERATION_POLICY_PRESETS,
  MODERATION_TRIGGER_LABELS,
  applyPolicyPreset,
  detectActivePolicyPreset,
  normalizeModerationPolicy,
  simulateModerationLoad,
  type CertaintyFlagCode,
  type ModerationPolicyConfig,
  type ModerationPresetId,
  type ModerationSubmission,
} from '../lib/moderation/blindModerationEngine';

const FLAG_OPTIONS: Array<{ code: CertaintyFlagCode; label: string; hint: string }> = [
  { code: 'LOW_OCR_CONFIDENCE', label: 'Low OCR confidence', hint: 'Handwriting or scan text was uncertain.' },
  { code: 'RUBRIC_AMBIGUITY', label: 'Rubric ambiguity', hint: 'More than one criterion could apply.' },
  { code: 'ALTERNATIVE_METHOD', label: 'Alternative method', hint: 'A valid method outside the markscheme.' },
  { code: 'OUTLIER_LENGTH', label: 'Outlier length', hint: 'Answer length is far from the cohort.' },
  { code: 'HIGH_VARIANCE', label: 'High variance', hint: 'Criteria disagreed with each other.' },
];

const PRESET_ORDER: Array<Exclude<ModerationPresetId, 'CUSTOM'>> = [
  'SUMMATIVE_HIGH_STAKES',
  'STANDARD_TERM_EXAM',
  'FAST_FORMATIVE_AUDIT',
];

function percent(value: number): string {
  return `${Math.round(value * 100)}%`;
}

export function ModerationThresholdTuner({
  criteria,
  submissions,
  policy,
  activePresetId,
  busy = false,
  onPolicyChange,
  onSave,
}: {
  criteria: Array<{ id: string; name?: string }>;
  submissions: ModerationSubmission[];
  policy: ModerationPolicyConfig;
  activePresetId: ModerationPresetId;
  busy?: boolean;
  onPolicyChange: (policy: ModerationPolicyConfig) => void;
  onSave: (policy: ModerationPolicyConfig, options: { requeueUnmarked: boolean }) => void;
}) {
  const [requeueUnmarked, setRequeueUnmarked] = React.useState(false);
  const simulation = useMemo(() => simulateModerationLoad(submissions, policy), [submissions, policy]);
  const criterionIds = useMemo(() => {
    const seen = new Set<string>();
    const rows: Array<{ id: string; name?: string }> = [];
    for (const criterion of criteria) {
      const id = String(criterion?.id ?? '').trim();
      if (!id || seen.has(id)) continue;
      seen.add(id);
      rows.push({ id, name: criterion.name });
    }
    return rows.slice(0, 24);
  }, [criteria]);

  const patch = (partial: Partial<ModerationPolicyConfig>) =>
    onPolicyChange(normalizeModerationPolicy({ ...policy, ...partial }));

  const toggleFlag = (code: CertaintyFlagCode) => {
    const next = policy.triggerOnFlags.includes(code)
      ? policy.triggerOnFlags.filter((flag) => flag !== code)
      : [...policy.triggerOnFlags, code];
    patch({ triggerOnFlags: next });
  };

  const setCriterion = (id: string, update: { alwaysModerate?: boolean; minConfidence?: number }) => {
    const current = policy.criterionOverrides[id] ?? { alwaysModerate: false, minConfidence: 0.7 };
    patch({
      criterionOverrides: {
        ...policy.criterionOverrides,
        [id]: { ...current, ...update },
      },
    });
  };

  const clearCriterion = (id: string) => {
    const next = { ...policy.criterionOverrides };
    delete next[id];
    patch({ criterionOverrides: next });
  };

  const breakdown = Object.entries(simulation.breakdownByTrigger)
    .filter(([, count]) => count > 0)
    .map(([reason, count]) => ({
      reason: reason as keyof typeof MODERATION_TRIGGER_LABELS,
      count,
    }));

  return (
    <div className="page-stack" aria-label="Moderation threshold tuner">
      <section className="section-card">
        <div className="section-heading">
          <div>
            <div className="eyebrow">QUICK POLICY TEMPLATES</div>
            <h2>Choose a starting stance</h2>
            <p>Pick a template, then tune any control. Any manual change switches the badge to Custom.</p>
          </div>
          <Badge tone={activePresetId === 'CUSTOM' ? 'warning' : 'accent'}>
            {activePresetId === 'CUSTOM'
              ? 'Custom policy'
              : MODERATION_POLICY_PRESETS[activePresetId].label}
          </Badge>
        </div>
        <div style={{ display: 'grid', gap: 10, gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))' }}>
          {PRESET_ORDER.map((presetId) => {
            const preset = MODERATION_POLICY_PRESETS[presetId];
            const preview = simulateModerationLoad(submissions, preset.config);
            const active = activePresetId === presetId;
            return (
              <button
                key={presetId}
                type="button"
                className="preset-card"
                aria-pressed={active}
                onClick={() => onPolicyChange(applyPolicyPreset(presetId))}
                style={{
                  textAlign: 'left',
                  display: 'grid',
                  gap: 6,
                  padding: 12,
                  borderRadius: 12,
                  cursor: 'pointer',
                  border: active ? '2px solid var(--accent, #2563EB)' : '1px solid var(--hairline, #E4DFD6)',
                  background: active ? 'var(--accent-soft, #E4ECFB)' : 'var(--surface-elevated, #fff)',
                }}
              >
                <strong>{preset.label}</strong>
                <span className="muted" style={{ fontSize: 12 }}>
                  {preset.summary}
                </span>
                <Badge tone="outline">Routes {preview.queuedPct}% of papers</Badge>
              </button>
            );
          })}
        </div>
        {activePresetId === 'CUSTOM' && (
          <div style={{ marginTop: 8 }}>
            <Button variant="secondary" onClick={() => onPolicyChange(applyPolicyPreset('STANDARD_TERM_EXAM'))}>
              Reset to Standard Term Exam
            </Button>
          </div>
        )}
      </section>

      <section className="section-card">
        <div className="section-heading">
          <div>
            <div className="eyebrow">THRESHOLDS</div>
            <h2>What routes a paper to a second marker</h2>
          </div>
        </div>
        <div style={{ display: 'grid', gap: 16 }}>
          <label style={{ display: 'grid', gap: 6 }}>
            <span>
              Overall AI confidence floor · <strong>{percent(policy.minOverallConfidence)}</strong>{' '}
              <span className="muted">(Low &lt; 78% · Medium &lt; 88% · High ≥ 88%)</span>
            </span>
            <input
              type="range"
              min={50}
              max={99}
              value={Math.round(policy.minOverallConfidence * 100)}
              onChange={(event) => patch({ minOverallConfidence: Number(event.target.value) / 100 })}
            />
          </label>
          <label style={{ display: 'grid', gap: 6 }}>
            <span>
              Grade-boundary margin · <strong>±{policy.boundaryWindowPct}%</strong>
            </span>
            <input
              type="range"
              min={0}
              max={5}
              step={0.5}
              value={policy.boundaryWindowPct}
              onChange={(event) => patch({ boundaryWindowPct: Number(event.target.value) })}
            />
          </label>
          <label style={{ display: 'grid', gap: 6 }}>
            <span>
              Deterministic audit sample · <strong>{percent(policy.auditSampleRate)}</strong>
            </span>
            <input
              type="range"
              min={0}
              max={50}
              step={1}
              value={Math.round(policy.auditSampleRate * 100)}
              onChange={(event) => patch({ auditSampleRate: Number(event.target.value) / 100 })}
            />
          </label>
          <label style={{ display: 'grid', gap: 6 }}>
            <span>
              Discrepancy tolerance · <strong>{policy.discrepancyTolerancePoints} pt</strong>
            </span>
            <input
              type="range"
              min={0}
              max={10}
              step={0.5}
              value={policy.discrepancyTolerancePoints}
              onChange={(event) => patch({ discrepancyTolerancePoints: Number(event.target.value) })}
            />
          </label>
        </div>
      </section>

      <section className="section-card">
        <div className="section-heading">
          <div>
            <div className="eyebrow">CERTAINTY FLAGS</div>
            <h2>Always second-mark these signals</h2>
          </div>
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          {FLAG_OPTIONS.map((option) => {
            const active = policy.triggerOnFlags.includes(option.code);
            return (
              <label
                key={option.code}
                title={option.hint}
                style={{
                  display: 'inline-flex',
                  gap: 6,
                  alignItems: 'center',
                  padding: '6px 10px',
                  borderRadius: 999,
                  cursor: 'pointer',
                  border: '1px solid var(--hairline, #E4DFD6)',
                  background: active ? 'var(--accent-soft, #E4ECFB)' : 'transparent',
                }}
              >
                <input type="checkbox" checked={active} onChange={() => toggleFlag(option.code)} />
                {option.label}
              </label>
            );
          })}
        </div>
      </section>

      <section className="section-card">
        <div className="section-heading">
          <div>
            <div className="eyebrow">PER-CRITERION MATRIX</div>
            <h2>Pin the criteria that matter</h2>
            <p>An always-second-mark criterion queues a paper even at 99% overall confidence.</p>
          </div>
        </div>
        {criterionIds.length === 0 ? (
          <p className="muted" style={{ margin: 0 }}>
            No rubric criteria are loaded for this class yet. Open a subject with criteria to tune them here.
          </p>
        ) : (
          <table className="data-table" style={{ width: '100%' }}>
            <thead>
              <tr>
                <th>Criterion</th>
                <th>Always second-mark</th>
                <th>Confidence floor</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {criterionIds.map((criterion) => {
                const rule = policy.criterionOverrides[criterion.id];
                return (
                  <tr key={criterion.id}>
                    <td>
                      <strong>{criterion.id}</strong>
                      {criterion.name ? <span className="muted"> · {criterion.name}</span> : null}
                    </td>
                    <td>
                      <input
                        type="checkbox"
                        checked={Boolean(rule?.alwaysModerate)}
                        onChange={(event) => setCriterion(criterion.id, { alwaysModerate: event.target.checked })}
                        aria-label={`Always second-mark ${criterion.id}`}
                      />
                    </td>
                    <td>
                      <input
                        type="range"
                        min={0}
                        max={100}
                        value={Math.round((rule?.minConfidence ?? 0.7) * 100)}
                        onChange={(event) =>
                          setCriterion(criterion.id, { minConfidence: Number(event.target.value) / 100 })
                        }
                        aria-label={`Confidence floor for ${criterion.id}`}
                      />
                      <span className="tabular-nums" style={{ marginLeft: 6 }}>
                        {percent(rule?.minConfidence ?? 0.7)}
                      </span>
                    </td>
                    <td>
                      {rule ? (
                        <Button variant="quiet" onClick={() => clearCriterion(criterion.id)}>
                          Clear
                        </Button>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </section>

      <section className="section-card" aria-live="polite">
        <div className="section-heading">
          <div>
            <div className="eyebrow">LIVE WORKLOAD IMPACT</div>
            <h2>
              {simulation.queuedCount} of {simulation.totalPapers} papers ({simulation.queuedPct}%) route to blind
              second marking
            </h2>
          </div>
        </div>
        <div
          role="img"
          aria-label={`${simulation.queuedPct}% of papers queued`}
          style={{ height: 12, borderRadius: 999, background: 'var(--surface-sunken, #F1EDE6)', overflow: 'hidden' }}
        >
          <div
            style={{
              width: `${Math.min(100, simulation.queuedPct)}%`,
              height: '100%',
              background: 'var(--accent, #2563EB)',
              transition: 'width 160ms ease',
            }}
          />
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 10 }}>
          {breakdown.length === 0 ? (
            <span className="muted">No paper in this cohort matches the current policy.</span>
          ) : (
            breakdown.map((entry) => (
              <Badge key={entry.reason} tone="outline">
                {MODERATION_TRIGGER_LABELS[entry.reason]}: {entry.count}
              </Badge>
            ))
          )}
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center', marginTop: 14 }}>
          <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
            <input
              type="checkbox"
              checked={requeueUnmarked}
              onChange={(event) => setRequeueUnmarked(event.target.checked)}
            />
            Requeue unmarked papers with the new policy
          </label>
          <Button onClick={() => onSave(policy, { requeueUnmarked })} disabled={busy}>
            {busy ? 'Saving…' : 'Save policy'}
          </Button>
          <Button variant="secondary" onClick={() => onPolicyChange(normalizeModerationPolicy(DEFAULT_MODERATION_POLICY))}>
            Reset to default
          </Button>
          <span className="muted">Active: {detectActivePolicyPreset(policy)}</span>
        </div>
      </section>
    </div>
  );
}
