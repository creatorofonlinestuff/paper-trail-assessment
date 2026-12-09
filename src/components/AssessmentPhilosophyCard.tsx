import React, { useState } from 'react';
import { ChevronDown, ChevronUp, Compass, RotateCcw, ShieldCheck } from 'lucide-react';
import {
  type AssessmentPhilosophyConfig,
  type AssessmentPhilosophyPresetId,
  type GradeRevealMode,
  PHILOSOPHY_PRESETS,
  type RevisionCountingRule,
  loadAssessmentPhilosophy,
  saveAssessmentPhilosophy,
} from '../lib/growthCompanion';

export function AssessmentPhilosophyCard() {
  const [config, setConfig] = useState<AssessmentPhilosophyConfig>(() => loadAssessmentPhilosophy());
  const [expanded, setExpanded] = useState(false);
  const [savedFlag, setSavedFlag] = useState(false);

  const commit = (next: AssessmentPhilosophyConfig) => {
    setConfig(next);
    saveAssessmentPhilosophy(next);
    setSavedFlag(true);
    setTimeout(() => setSavedFlag(false), 1800);
  };

  const selectPreset = (presetId: AssessmentPhilosophyPresetId) => {
    commit({ ...PHILOSOPHY_PRESETS[presetId].config });
  };

  return (
    <section className="section-card philosophy-card" aria-label="Assessment Philosophy">
      <div className="philosophy-head">
        <div>
          <div className="eyebrow">
            <Compass size={12} style={{ verticalAlign: '-1px', marginRight: 5 }} />
            ASSESSMENT PHILOSOPHY · STANDARDS STAY HIGH, PATHS STAY HUMAN
          </div>
          <h2>How grades, revisions, and support behave for students</h2>
          <p className="muted">
            Pick one balanced preset — or adjust fine-grained defaults without exposing complex rules to students.
          </p>
        </div>
        {savedFlag && <span className="philosophy-saved-note">Saved</span>}
      </div>

      <div className="philosophy-preset-grid" role="radiogroup" aria-label="Assessment philosophy preset">
        {(Object.keys(PHILOSOPHY_PRESETS) as AssessmentPhilosophyPresetId[]).map((id) => {
          const preset = PHILOSOPHY_PRESETS[id];
          const active = config.presetId === id;
          return (
            <button
              key={id}
              type="button"
              role="radio"
              aria-checked={active}
              className={`philosophy-preset-btn ${active ? 'active' : ''}`}
              onClick={() => selectPreset(id)}
            >
              <strong>{preset.title}</strong>
              <span>{preset.subtitle}</span>
            </button>
          );
        })}
      </div>

      <div className="philosophy-expand-row">
        <button
          type="button"
          className="chatbot-subtle-link"
          onClick={() => setExpanded((v) => !v)}
          aria-expanded={expanded}
        >
          {expanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
          {expanded ? 'Hide fine-grained options' : 'Customize individual defaults'}
        </button>
        <button
          type="button"
          className="chatbot-subtle-link"
          onClick={() => selectPreset('balanced')}
        >
          <RotateCcw size={12} /> Reset to Balanced
        </button>
      </div>

      {expanded && (
        <div className="philosophy-options-grid pt-animate-in">
          <label className="field">
            <span>Grade reveal sequence</span>
            <select
              value={config.gradeRevealMode}
              onChange={(e) =>
                commit({ ...config, gradeRevealMode: e.target.value as GradeRevealMode })
              }
            >
              <option value="after_feedback">Feedback first, then score</option>
              <option value="immediate">Immediate score with feedback</option>
              <option value="after_delay">Hold score until feedback opened</option>
            </select>
          </label>

          <label className="field">
            <span>Revision grade policy</span>
            <select
              value={config.revisionRule}
              onChange={(e) =>
                commit({ ...config, revisionRule: e.target.value as RevisionCountingRule })
              }
            >
              <option value="best">Best attempt counts</option>
              <option value="latest">Latest attempt counts</option>
              <option value="average">Average across attempts</option>
            </select>
          </label>

          <label className="field">
            <span>Revision window</span>
            <select
              value={String(config.maxRevisions)}
              onChange={(e) =>
                commit({ ...config, maxRevisions: Number(e.target.value) })
              }
            >
              <option value="0">No revisions (summative only)</option>
              <option value="1">One targeted revision</option>
              <option value="3">Up to 3 revisions in window</option>
            </select>
          </label>

          <div className="philosophy-toggles">
            <label className="export-inline-check">
              <input
                type="checkbox"
                checked={config.showClassComparison}
                onChange={(e) => commit({ ...config, showClassComparison: e.target.checked })}
              />
              <span>Show class comparison to students (off recommended)</span>
            </label>
            <label className="export-inline-check">
              <input
                type="checkbox"
                checked={config.stretchTierEnabled}
                onChange={(e) => commit({ ...config, stretchTierEnabled: e.target.checked })}
              />
              <span>Offer optional Stretch / depth path</span>
            </label>
            <label className="export-inline-check">
              <input
                type="checkbox"
                checked={config.silentHelpOffers}
                onChange={(e) => commit({ ...config, silentHelpOffers: e.target.checked })}
              />
              <span>Allow quiet step-simplification offers</span>
            </label>
            <label className="export-inline-check">
              <input
                type="checkbox"
                checked={config.feedbackSpecificityCheck}
                onChange={(e) =>
                  commit({ ...config, feedbackSpecificityCheck: e.target.checked })
                }
              />
              <span>Remind teachers when feedback is too generic</span>
            </label>
          </div>
        </div>
      )}

      <div className="philosophy-trust-foot">
        <ShieldCheck size={13} aria-hidden="true" />
        <span>
          Grades remain honest and never hidden permanently — students can always tap straight to their score.
        </span>
      </div>
    </section>
  );
}
