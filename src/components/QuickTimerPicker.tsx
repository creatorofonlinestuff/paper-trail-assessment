import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Clock3,
  Infinity as InfinityIcon,
  Minus,
  Plus,
  RotateCcw,
  Sparkles,
  Users,
  X,
} from 'lucide-react';
import {
  QUICK_TIMER_PRESETS,
  formatEndClockPreview,
  parseQuickTimeInput,
  previewTimingChange,
  suggestTimeLimit,
  type ActiveAttemptTimingSample,
  type QuestionTimingInput,
  type TimingTargetScope,
  type TimingUpdateMode,
} from '../lib/examTimingEngine';
import { explainSuggestedTiming } from '../lib/cloudClient';

export interface UndoTimingSnapshot {
  previousMinutes: number;
  newMinutes: number;
  mode: TimingUpdateMode;
  label: string;
}

interface QuickTimerPickerProps {
  assessmentId?: string;
  assessmentTitle?: string;
  durationMinutes: number;
  isUntimed: boolean;
  disabled?: boolean;
  busy?: boolean;
  questions: QuestionTimingInput[];
  activeAttempts: ActiveAttemptTimingSample[];
  selectedAttemptIds: string[];
  accommodationsByStudent: Record<string, number>;
  historyMedianMinutes?: number | null;
  undoSnapshot: UndoTimingSnapshot | null;
  onApplyTiming: (params: {
    mode: TimingUpdateMode;
    minutes: number;
    scope: TimingTargetScope;
  }) => Promise<void> | void;
  onUndoTiming: () => Promise<void> | void;
  onDismissUndo: () => void;
}

export function QuickTimerPicker({
  assessmentId,
  assessmentTitle,
  durationMinutes,
  isUntimed,
  disabled = false,
  busy = false,
  questions,
  activeAttempts,
  selectedAttemptIds,
  accommodationsByStudent,
  historyMedianMinutes = null,
  undoSnapshot,
  onApplyTiming,
  onUndoTiming,
  onDismissUndo,
}: QuickTimerPickerProps) {
  const effectiveMinutes = isUntimed ? 0 : Math.max(0, Math.round(Number(durationMinutes) || 0));
  const [popoverOpen, setPopoverOpen] = useState(false);
  const [mode, setMode] = useState<TimingUpdateMode>('set_total');
  const [scope, setScope] = useState<TimingTargetScope>('all');
  const [customText, setCustomText] = useState<string>(String(effectiveMinutes));
  const [parseError, setParseError] = useState('');
  const [pendingConfirm, setPendingConfirm] = useState<{
    mode: TimingUpdateMode;
    minutes: number;
    scope: TimingTargetScope;
    warningText: string;
  } | null>(null);
  const [aiExplanation, setAiExplanation] = useState<string>('');
  const [aiSource, setAiSource] = useState<'ai' | 'template'>('template');

  const containerRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const runningActive = useMemo(
    () => activeAttempts.filter((a) => a.status === 'in_progress'),
    [activeAttempts],
  );
  const hasRunning = runningActive.length > 0;

  useEffect(() => {
    setCustomText(String(effectiveMinutes));
    setParseError('');
  }, [effectiveMinutes]);

  // Close popover on click outside or Escape
  useEffect(() => {
    if (!popoverOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPopoverOpen(false);
        setPendingConfirm(null);
      }
    };
    const onPointer = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setPopoverOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('mousedown', onPointer);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('mousedown', onPointer);
    };
  }, [popoverOpen]);

  const suggestion = useMemo(
    () => suggestTimeLimit(questions, historyMedianMinutes),
    [questions, historyMedianMinutes],
  );

  // Enhance deterministic suggestion explanation via /api/ai/timing-explain when popover opens (safe offline fallback)
  useEffect(() => {
    if (!popoverOpen) return;
    let alive = true;
    setAiExplanation(suggestion.explanation);
    setAiSource('template');
    explainSuggestedTiming({
      title: assessmentTitle,
      suggestedMinutes: suggestion.suggestedMinutes,
      gradableCount: suggestion.gradableCount,
      totalMarks: suggestion.totalMarks,
      breakdown: suggestion.breakdown,
      fallbackExplanation: suggestion.explanation,
    }).then((res) => {
      if (alive) {
        setAiExplanation(res.explanation);
        setAiSource(res.source);
      }
    });
    return () => {
      alive = false;
    };
  }, [popoverOpen, assessmentTitle, suggestion]);

  const parsedCustom = useMemo(() => parseQuickTimeInput(customText), [customText]);

  const livePreview = useMemo(() => {
    const candidateMin = parsedCustom != null ? parsedCustom : effectiveMinutes;
    return previewTimingChange({
      mode,
      minutes: candidateMin,
      previousDurationMinutes: effectiveMinutes,
      attempts: activeAttempts,
      scope,
      selectedAttemptIds,
      accommodationsByStudent,
    });
  }, [parsedCustom, effectiveMinutes, mode, activeAttempts, scope, selectedAttemptIds, accommodationsByStudent]);

  const tryApply = async (targetMode: TimingUpdateMode, targetMinutes: number, targetScope: TimingTargetScope) => {
    const cleanMin = Math.max(0, Math.min(300, Math.round(Number(targetMinutes) || 0)));
    const check = previewTimingChange({
      mode: targetMode,
      minutes: cleanMin,
      previousDurationMinutes: effectiveMinutes,
      attempts: activeAttempts,
      scope: targetScope,
      selectedAttemptIds,
      accommodationsByStudent,
    });

    if (check.requiresConfirmation && !pendingConfirm) {
      setPopoverOpen(true);
      setPendingConfirm({
        mode: targetMode,
        minutes: cleanMin,
        scope: targetScope,
        warningText: check.warningText,
      });
      return;
    }

    setPendingConfirm(null);
    await onApplyTiming({
      mode: targetMode,
      minutes: cleanMin,
      scope: targetScope,
    });
  };

  const stepCustom = (delta: number) => {
    const cur = parsedCustom != null ? parsedCustom : effectiveMinutes;
    const next = Math.max(0, Math.min(300, cur + delta));
    setCustomText(String(next));
    setParseError('');
  };

  const applyCustomSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const parsed = parseQuickTimeInput(customText);
    if (parsed == null) {
      setParseError('Enter minutes like 45, 0:45, or 0 for no limit.');
      inputRef.current?.focus();
      return;
    }
    setParseError('');
    await tryApply(mode, parsed, scope);
    if (!previewTimingChange({
      mode,
      minutes: parsed,
      previousDurationMinutes: effectiveMinutes,
      attempts: activeAttempts,
      scope,
      selectedAttemptIds,
      accommodationsByStudent,
    }).requiresConfirmation) {
      setPopoverOpen(false);
    }
  };

  const accommodatedCount = useMemo(
    () =>
      runningActive.filter((a) => Number(accommodationsByStudent[a.student_id] || 1) > 1).length,
    [runningActive, accommodationsByStudent],
  );

  return (
    <div className="quick-timer-picker" ref={containerRef} data-testid="quick-timer-picker">
      <div className="quick-timer-bar" role="group" aria-label="Quick time limit presets">
        <span className="quick-timer-current" title={effectiveMinutes === 0 ? 'No time limit' : `${effectiveMinutes} min time limit`}>
          {effectiveMinutes === 0 ? <InfinityIcon size={14} aria-hidden="true" /> : <Clock3 size={14} aria-hidden="true" />}
          <strong>{effectiveMinutes === 0 ? 'No limit' : `${effectiveMinutes}m`}</strong>
        </span>

        <div className="quick-timer-presets">
          {QUICK_TIMER_PRESETS.filter((p) => p.minutes !== 60).map((preset) => {
            const active = effectiveMinutes === preset.minutes;
            return (
              <button
                key={preset.minutes}
                type="button"
                className={'qt-preset-btn ' + (active ? 'active' : '')}
                disabled={disabled || busy}
                aria-pressed={active}
                data-testid={`quick-timer-preset-${preset.minutes}`}
                onClick={() => void tryApply('set_total', preset.minutes, 'all')}
                title={preset.minutes === 0 ? 'Set to No time limit (0 min)' : `Set time limit to ${preset.minutes} minutes`}
              >
                {preset.minutes === 0 ? 'No limit' : preset.shortLabel}
              </button>
            );
          })}

          {hasRunning && effectiveMinutes > 0 && (
            <button
              type="button"
              className="qt-preset-btn qt-add-btn"
              disabled={disabled || busy}
              data-testid="quick-timer-add-5"
              onClick={() => void tryApply('add', 5, 'all')}
              title="Add +5 minutes to active running student timers"
            >
              +5m
            </button>
          )}

          <button
            type="button"
            className={'qt-preset-btn qt-custom-trigger ' + (popoverOpen ? 'open' : '')}
            disabled={disabled || busy}
            aria-expanded={popoverOpen}
            aria-controls="quick-timer-popover"
            data-testid="quick-timer-custom-btn"
            onClick={() => {
              setPopoverOpen((v) => !v);
              setPendingConfirm(null);
            }}
          >
            Custom
          </button>
        </div>
      </div>

      {undoSnapshot && (
        <div className="qt-undo-toast" role="status" data-testid="quick-timer-undo-toast">
          <span>{undoSnapshot.label}</span>
          <button
            type="button"
            className="qt-undo-btn"
            onClick={() => void onUndoTiming()}
            data-testid="quick-timer-undo-btn"
          >
            <RotateCcw size={13} /> Undo
          </button>
          <button
            type="button"
            className="qt-undo-dismiss"
            aria-label="Dismiss undo notification"
            onClick={onDismissUndo}
          >
            <X size={13} />
          </button>
        </div>
      )}

      {popoverOpen && (
        <div
          id="quick-timer-popover"
          className="quick-timer-popover"
          role="dialog"
          aria-label="Custom time limit settings"
          data-testid="quick-timer-popover"
        >
          <div className="qt-pop-head">
            <div>
              <strong>{hasRunning ? 'Adjust exam timing' : 'Set time limit'}</strong>
              <span className="qt-pop-subtitle">
                {effectiveMinutes === 0
                  ? 'Currently: No time limit'
                  : `Currently: ${effectiveMinutes} min`}
              </span>
            </div>
            <button
              type="button"
              className="icon-button"
              aria-label="Close time picker"
              onClick={() => {
                setPopoverOpen(false);
                setPendingConfirm(null);
              }}
            >
              <X size={15} />
            </button>
          </div>

          {hasRunning && (
            <div className="qt-mode-row" role="group" aria-label="Timing update mode">
              <button
                type="button"
                className={'qt-mode-btn ' + (mode === 'set_total' ? 'active' : '')}
                onClick={() => {
                  setMode('set_total');
                  setPendingConfirm(null);
                }}
              >
                Set total time
              </button>
              <button
                type="button"
                className={'qt-mode-btn ' + (mode === 'add' ? 'active' : '')}
                onClick={() => {
                  setMode('add');
                  setCustomText('5');
                  setPendingConfirm(null);
                }}
              >
                Add time (+Xm)
              </button>
            </div>
          )}

          <div className="qt-all-presets">
            {(mode === 'add'
              ? [5, 10, 15, 20]
              : QUICK_TIMER_PRESETS.map((p) => p.minutes)
            ).map((mins) => (
              <button
                key={mins}
                type="button"
                className={
                  'qt-pop-preset ' +
                  (parsedCustom === mins ? 'selected' : '')
                }
                onClick={() => {
                  setCustomText(String(mins));
                  setParseError('');
                  void tryApply(mode, mins, scope);
                }}
              >
                {mode === 'add' ? `+${mins}m` : mins === 0 ? 'No limit (0)' : `${mins}m`}
              </button>
            ))}
          </div>

          <form className="qt-custom-form" onSubmit={applyCustomSubmit}>
            <label htmlFor="qt-custom-minutes" className="qt-input-label">
              {mode === 'add' ? 'Minutes to add' : 'Custom minutes'}
            </label>
            <div className="qt-stepper-row">
              <button
                type="button"
                className="qt-step-btn"
                aria-label="Decrease by 5 minutes"
                onClick={() => stepCustom(-5)}
              >
                <Minus size={16} />
              </button>
              <input
                ref={inputRef}
                id="qt-custom-minutes"
                type="text"
                inputMode="numeric"
                className="qt-custom-input"
                value={customText}
                onChange={(e) => {
                  setCustomText(e.target.value);
                  setParseError('');
                  setPendingConfirm(null);
                }}
                placeholder="e.g. 45 or 0"
                data-testid="quick-timer-custom-input"
              />
              <button
                type="button"
                className="qt-step-btn"
                aria-label="Increase by 5 minutes"
                onClick={() => stepCustom(5)}
              >
                <Plus size={16} />
              </button>
              <button
                type="submit"
                className="button primary qt-apply-btn"
                disabled={busy}
                data-testid="quick-timer-apply-btn"
              >
                <Check size={15} /> Apply
              </button>
            </div>
            <div className="qt-helper-text">
              {parseError ? (
                <span className="qt-error-text">{parseError}</span>
              ) : (
                <span>
                  {mode === 'add'
                    ? 'Enter minutes to add (e.g. 5 or 10).'
                    : 'Type minutes (45, 45m, 0:45) · 0 = No time limit'}
                </span>
              )}
            </div>
          </form>

          {hasRunning && (
            <div className="qt-scope-box">
              <div className="qt-scope-head">
                <Users size={13} />
                <span>Applies to</span>
              </div>
              <div className="qt-scope-options">
                <button
                  type="button"
                  className={scope === 'all' ? 'active' : ''}
                  onClick={() => setScope('all')}
                >
                  Everyone ({runningActive.length})
                </button>
                <button
                  type="button"
                  className={scope === 'selected' ? 'active' : ''}
                  disabled={selectedAttemptIds.length === 0}
                  onClick={() => setScope('selected')}
                  title={selectedAttemptIds.length === 0 ? 'Select students in 3. Students & Chat first' : undefined}
                >
                  Selected ({selectedAttemptIds.length})
                </button>
                <button
                  type="button"
                  className={scope === 'accommodated' ? 'active' : ''}
                  disabled={accommodatedCount === 0}
                  onClick={() => setScope('accommodated')}
                  title={accommodatedCount === 0 ? 'Assign +25%/+50% accommodation in Students tab' : undefined}
                >
                  Extra time ({accommodatedCount})
                </button>
              </div>
            </div>
          )}

          {/* Plain-English preview */}
          <div className="qt-preview-strip" data-testid="quick-timer-preview">
            {mode === 'set_total' && parsedCustom != null ? (
              parsedCustom === 0 ? (
                <span>No time limit · Students work without countdown expiration.</span>
              ) : (
                <span>
                  Time limit: <strong>{parsedCustom} min</strong> · Ends at{' '}
                  <strong>{formatEndClockPreview(parsedCustom)}</strong>
                </span>
              )
            ) : (
              <span>{livePreview.summaryText}</span>
            )}
          </div>

          {/* Risky live change confirmation (only shown when shortening below elapsed time or changing 0m mid-exam) */}
          {pendingConfirm && (
            <div className="qt-confirm-box" role="alert" data-testid="quick-timer-confirm-box">
              <div className="qt-confirm-copy">
                <AlertTriangle size={16} />
                <p>{pendingConfirm.warningText}</p>
              </div>
              <div className="qt-confirm-actions">
                <button
                  type="button"
                  className="button secondary"
                  onClick={() => setPendingConfirm(null)}
                >
                  Cancel
                </button>
                {pendingConfirm.mode === 'set_total' && pendingConfirm.minutes > 0 && (
                  <button
                    type="button"
                    className="button secondary"
                    onClick={() => {
                      setPendingConfirm(null);
                      void onApplyTiming({
                        mode: 'add',
                        minutes: pendingConfirm.minutes,
                        scope: pendingConfirm.scope,
                      });
                      setPopoverOpen(false);
                    }}
                  >
                    Add +{pendingConfirm.minutes}m instead
                  </button>
                )}
                <button
                  type="button"
                  className="button primary"
                  onClick={async () => {
                    const p = pendingConfirm;
                    setPendingConfirm(null);
                    await onApplyTiming({ mode: p.mode, minutes: p.minutes, scope: p.scope });
                    setPopoverOpen(false);
                  }}
                >
                  Confirm change
                </button>
              </div>
            </div>
          )}

          {/* Quiet AI Time Suggestion chip (never mutates automatically) */}
          {assessmentId !== undefined || questions.length > 0 ? (
            <div className="qt-ai-suggestion" data-testid="quick-timer-ai-suggestion">
              <div className="qt-ai-head">
                <span className="qt-ai-badge">
                  <Sparkles size={12} /> Suggested: {suggestion.suggestedMinutes} min
                </span>
                <button
                  type="button"
                  className="qt-ai-use-btn"
                  disabled={busy}
                  data-testid="quick-timer-use-suggested"
                  onClick={() => {
                    setMode('set_total');
                    setCustomText(String(suggestion.suggestedMinutes));
                    void tryApply('set_total', suggestion.suggestedMinutes, 'all');
                    setPopoverOpen(false);
                  }}
                >
                  Use {suggestion.suggestedMinutes}m
                </button>
              </div>
              <p className="qt-ai-reason" title={aiSource === 'ai' ? 'AI-phrased pacing explanation' : 'Deterministic pacing estimate'}>
                {aiExplanation || suggestion.explanation}
              </p>
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}
