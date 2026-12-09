import React, { useEffect, useMemo, useState } from 'react';
import {
  Compass,
  Feather,
  Flame,
  HeartHandshake,
  Link2,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Wind,
} from 'lucide-react';
import {
  type AdaptationConsentPrefs,
  type LearnerStateOption,
  REFLECTION_PROMPTS,
  STATE_SUPPORT_PLAYBOOKS,
  discoverConceptConnection,
  loadAdaptationConsent,
  saveAdaptationConsent,
} from '../lib/learningPsychology';

export type ReadinessMood = 'overwhelmed' | 'steady' | 'underchallenged';

const STATE_STORAGE_PREFIX = 'papertrail:study-state:v3:';

interface FocusCheckInWidgetProps {
  studentId: string;
  onTriggerAiPrompt?: (prompt: string, contextOverride: string) => void;
  strongestSubject?: string;
  weakestSubject?: string;
  recentTopics?: string[];
}

const STATE_ORDER: Array<{
  id: LearnerStateOption;
  icon: React.ComponentType<{ size?: number }>;
}> = [
  { id: 'overwhelmed', icon: Feather },
  { id: 'calm', icon: Compass },
  { id: 'overconfident', icon: Sparkles },
  { id: 'anxious', icon: HeartHandshake },
  { id: 'bored', icon: Flame },
];

/**
 * Empathetic, non-creepy Learning Companion strip.
 * - Voluntary, reversible emotional-state pacing (never diagnoses or shames)
 * - Optional Calm Mode that gently reduces visual noise
 * - Conceptual weaving ("connection found") between topics
 * - Transparent consent & privacy controls (everything can be turned off)
 */
export function FocusCheckInWidget({
  studentId,
  onTriggerAiPrompt,
  strongestSubject = 'Mathematics',
  weakestSubject = 'Sciences',
  recentTopics,
}: FocusCheckInWidgetProps) {
  const [consent, setConsent] = useState<AdaptationConsentPrefs>(() => loadAdaptationConsent());
  const [selectedState, setSelectedState] = useState<LearnerStateOption | null>(() => {
    try {
      const saved = window.localStorage.getItem(`${STATE_STORAGE_PREFIX}${studentId || 'local'}`);
      if (saved && saved in STATE_SUPPORT_PLAYBOOKS) return saved as LearnerStateOption;
    } catch {}
    return null;
  });
  const [privacyOpen, setPrivacyOpen] = useState(false);
  const [pauseNoteOpen, setPauseNoteOpen] = useState(false);
  const [reflectionIdx, setReflectionIdx] = useState(0);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    if (consent.calmMode) {
      document.documentElement.setAttribute('data-calm-mode', 'true');
    } else {
      document.documentElement.removeAttribute('data-calm-mode');
    }
  }, [consent.calmMode]);

  const updateConsent = (patch: Partial<AdaptationConsentPrefs>) => {
    const next = { ...consent, ...patch };
    setConsent(next);
    saveAdaptationConsent(next);
  };

  const pickState = (next: LearnerStateOption) => {
    const toggled = selectedState === next ? null : next;
    setSelectedState(toggled);
    try {
      const key = `${STATE_STORAGE_PREFIX}${studentId || 'local'}`;
      if (toggled) window.localStorage.setItem(key, toggled);
      else window.localStorage.removeItem(key);
    } catch {}
  };

  const activePlaybook = selectedState ? STATE_SUPPORT_PLAYBOOKS[selectedState] : null;
  const focusTopic =
    selectedState === 'calm' || selectedState === 'overconfident' || selectedState === 'bored'
      ? strongestSubject
      : weakestSubject;

  const connection = useMemo(() => {
    const pool =
      recentTopics && recentTopics.length >= 2
        ? recentTopics
        : [weakestSubject, strongestSubject];
    return discoverConceptConnection(pool);
  }, [recentTopics, weakestSubject, strongestSubject]);

  if (!consent.stateAdaptationEnabled) {
    return (
      <section className="section-card focus-checkin-card is-minimal" aria-label="Study companion paused">
        <div className="focus-checkin-head">
          <span className="muted" style={{ fontSize: 12.5 }}>
            Adaptive pacing is paused at your request.
          </span>
          <button
            type="button"
            className="chatbot-subtle-link"
            onClick={() => updateConsent({ stateAdaptationEnabled: true })}
          >
            Turn back on
          </button>
        </div>
      </section>
    );
  }

  return (
    <section
      className="section-card focus-checkin-card pt-animate-in"
      aria-label="Voluntary learning companion"
    >
      <div className="focus-checkin-head">
        <div>
          <div className="eyebrow">OPTIONAL · YOUR PACE, YOUR CONTROL</div>
          <h3 style={{ margin: '2px 0 3px' }}>How does today&apos;s session feel?</h3>
          <p className="muted" style={{ margin: 0, fontSize: 12.5 }}>
            Voluntary and private — helps simplify steps or offer a fresh angle without judgment.
          </p>
        </div>

        <div className="focus-head-tools">
          <button
            type="button"
            className={`chatbot-subtle-link ${consent.calmMode ? 'is-active-pill' : ''}`}
            onClick={() => updateConsent({ calmMode: !consent.calmMode })}
            title="Calm Mode softens extra numbers and non-essential clutter"
          >
            <Feather size={12} style={{ verticalAlign: '-1px', marginRight: 4 }} />
            {consent.calmMode ? 'Calm mode: On' : 'Calm mode'}
          </button>
          {consent.breakSuggestionsEnabled && (
            <button
              type="button"
              className="chatbot-subtle-link"
              onClick={() => setPauseNoteOpen((prev) => !prev)}
            >
              <Wind size={12} style={{ verticalAlign: '-1px', marginRight: 4 }} />
              {pauseNoteOpen ? 'Hide reset' : '2-min reset'}
            </button>
          )}
          <button
            type="button"
            className="chatbot-subtle-link"
            onClick={() => setPrivacyOpen((prev) => !prev)}
            title="Choose what Papertrail adapts to"
          >
            <SlidersHorizontal size={12} style={{ verticalAlign: '-1px', marginRight: 4 }} />
            Controls
          </button>
        </div>
      </div>

      <div className="focus-state-strip" role="group" aria-label="Optional session state">
        {STATE_ORDER.map(({ id, icon: Icon }) => {
          const pb = STATE_SUPPORT_PLAYBOOKS[id];
          const active = selectedState === id;
          return (
            <button
              key={id}
              type="button"
              aria-pressed={active}
              className={`focus-mood-btn ${active ? 'active' : ''}`}
              onClick={() => pickState(id)}
            >
              <Icon size={14} />
              <span>
                <strong>{pb.label}</strong>
                <small>{pb.subtleTag}</small>
              </span>
            </button>
          );
        })}
      </div>

      {activePlaybook && (
        <div className="focus-playbook-box pt-animate-in">
          <div className="focus-playbook-copy">
            <strong>{activePlaybook.headline}</strong>
            <p>{activePlaybook.body}</p>
          </div>
          <div className="focus-playbook-actions">
            {activePlaybook.actions.map((act) => (
              <button
                key={act.id}
                type="button"
                className="focus-step-chip"
                onClick={() =>
                  onTriggerAiPrompt?.(
                    act.promptTemplate(focusTopic),
                    `Learner chose "${activePlaybook.label}" (${activePlaybook.subtleTag}) for ${focusTopic}. Keep tone calm, specific, concise, and non-judgmental.`,
                  )
                }
              >
                <Sparkles size={12} /> {act.label}
              </button>
            ))}
            {activePlaybook.suggestsCalmMode && !consent.calmMode && (
              <button
                type="button"
                className="focus-step-chip is-subtle"
                onClick={() => updateConsent({ calmMode: true })}
              >
                <Feather size={12} /> Turn on Calm Mode
              </button>
            )}
          </div>
        </div>
      )}

      {!consent.calmMode && connection && onTriggerAiPrompt && (
        <div className="focus-connection-bar">
          <div className="focus-connection-copy">
            <Link2 size={13} aria-hidden="true" />
            <span>
              <strong>Connection to explore:</strong> {connection.topicA} ↔ {connection.topicB}.{' '}
              <em>
                {REFLECTION_PROMPTS[reflectionIdx % REFLECTION_PROMPTS.length]}
              </em>
            </span>
          </div>
          <div className="focus-connection-btns">
            <button
              type="button"
              className="chatbot-subtle-link"
              onClick={() => setReflectionIdx((i) => i + 1)}
            >
              Another prompt
            </button>
            <button
              type="button"
              className="chatbot-subtle-link"
              onClick={() =>
                onTriggerAiPrompt(
                  `Show me one clear, interesting connection between ${connection.topicA} and ${connection.topicB}, then give me one short question linking them.`,
                  'Conceptual weaving prompt — link two concepts clearly without jargon.',
                )
              }
            >
              Weave concepts →
            </button>
          </div>
        </div>
      )}

      {pauseNoteOpen && (
        <div className="focus-guidance-bar pt-animate-in" role="status" aria-live="polite">
          <div>
            <strong>Stepping away for 2 minutes strengthens consolidation.</strong>
            <span className="muted" style={{ display: 'block', fontSize: 12.5 }}>
              Your drafts stay saved locally on this device. No streak guilt — return when ready.
            </span>
          </div>
        </div>
      )}

      {privacyOpen && (
        <div className="focus-privacy-drawer pt-animate-in">
          <div className="focus-privacy-head">
            <ShieldCheck size={14} aria-hidden="true" />
            <strong>Your adaptation &amp; privacy controls</strong>
          </div>
          <p className="muted" style={{ margin: '0 0 0.45rem', fontSize: 12 }}>
            Papertrail never labels ability permanently or guesses mental health. Toggle anything
            off anytime.
          </p>
          <div className="focus-privacy-grid">
            <label className="export-inline-check">
              <input
                type="checkbox"
                checked={consent.confidenceCalibrationEnabled}
                onChange={(e) =>
                  updateConsent({ confidenceCalibrationEnabled: e.target.checked })
                }
              />
              <span>Show confidence calibration prompts</span>
            </label>
            <label className="export-inline-check">
              <input
                type="checkbox"
                checked={consent.breakSuggestionsEnabled}
                onChange={(e) => updateConsent({ breakSuggestionsEnabled: e.target.checked })}
              />
              <span>Allow optional 2-min reset button</span>
            </label>
            <label className="export-inline-check">
              <input
                type="checkbox"
                checked={consent.shareInsightsWithTeacher}
                onChange={(e) => updateConsent({ shareInsightsWithTeacher: e.target.checked })}
              />
              <span>Share study preferences with teacher</span>
            </label>
            <button
              type="button"
              className="chatbot-subtle-link"
              onClick={() => updateConsent({ stateAdaptationEnabled: false })}
            >
              Pause adaptive check-ins
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
