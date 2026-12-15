import React from 'react';
import { AlertTriangle, Clock3, Eye, EyeOff, Hourglass, Infinity as InfinityIcon, Lock, Pause } from 'lucide-react';
import type { ComputedTimerState } from '../lib/examTimingEngine';

interface TimerChipProps {
  timerState: ComputedTimerState;
  calmTimer?: boolean;
  extraTimeMinutes?: number;
  paceHint?: string;
  milestoneAnnouncement?: string;
  hideSeconds?: boolean;
  onToggleHideSeconds?: () => void;
}

function formatTimerLabel(timerState: ComputedTimerState, hideSeconds: boolean): string {
  if (!hideSeconds || timerState.isUntimed || timerState.remainingSeconds == null) {
    return timerState.primaryLabel;
  }
  const rem = Math.max(0, Math.floor(timerState.remainingSeconds));
  const hrs = Math.floor(rem / 3600);
  const mins = Math.ceil((rem % 3600) / 60);
  if (hrs > 0) return `${hrs}h ${String(mins % 60).padStart(2, '0')}m`;
  return `${Math.max(0, Math.ceil(rem / 60))}m`;
}

export function TimerChip({
  timerState,
  calmTimer = false,
  extraTimeMinutes = 0,
  paceHint = '',
  milestoneAnnouncement = '',
  hideSeconds = false,
  onToggleHideSeconds,
}: TimerChipProps) {
  const { state, isUntimed, secondaryLabel, progressFraction, ariaLabel, remainingSeconds } = timerState;
  const remSec = remainingSeconds ?? Infinity;
  const thresholdClass =
    !isUntimed && remSec <= 120
      ? 'timer-critical-pulse'
      : !isUntimed && remSec <= 600
        ? 'timer-amber-warn'
        : '';
  const displayLabel = formatTimerLabel(timerState, hideSeconds);

  const IconComponent =
    state === 'none'
      ? InfinityIcon
      : state === 'paused'
        ? Pause
        : state === 'ended'
          ? Lock
          : state === 'urgent'
            ? AlertTriangle
            : state === 'warning'
              ? Hourglass
              : Clock3;

  const pct = Math.max(0, Math.min(100, Math.round(progressFraction * 100)));

  return (
    <div className="pt-timer-wrap" data-testid="exam-timer-wrap">
      <div
        className={
          'timer-chip ' +
          `timer-state-${state} ` +
          `${thresholdClass} ` +
          (calmTimer ? 'timer-calm ' : '') +
          (state === 'warning' || state === 'urgent' ? 'urgent' : '')
        }
        role="timer"
        aria-live="off"
        aria-label={ariaLabel}
        data-state={state}
        data-timer-state={state}
        data-testid="exam-timer-chip"
        title={
          isUntimed
            ? 'No time limit — take your time and submit when ready.'
            : extraTimeMinutes > 0
              ? `${ariaLabel} (includes +${extraTimeMinutes} min added by teacher)`
              : ariaLabel
        }
      >
        <IconComponent size={16} aria-hidden="true" className="timer-chip-icon" />
        <strong className="timer-chip-primary">{displayLabel}</strong>
        {secondaryLabel && <span className="timer-chip-secondary">{secondaryLabel}</span>}
        {!isUntimed && onToggleHideSeconds && (
          <button
            type="button"
            className="timer-sec-toggle"
            onClick={(e) => {
              e.stopPropagation();
              onToggleHideSeconds();
            }}
            title={hideSeconds ? 'Show seconds' : 'Hide seconds'}
            aria-label={hideSeconds ? 'Show seconds' : 'Hide seconds'}
          >
            {hideSeconds ? <Eye size={12} /> : <EyeOff size={12} />}
          </button>
        )}
        {!isUntimed && state !== 'ended' && (
          <span className="timer-chip-track" aria-hidden="true">
            <span className="timer-chip-fill" style={{ width: `${pct}%` }} />
          </span>
        )}
      </div>

      {paceHint && (
        <div className="pt-student-pace-hint" data-testid="student-calm-pace-hint">
          {paceHint}
        </div>
      )}

      {/* Always-mounted screen-reader milestone announcer — never announces every second */}
      <div className="sr-only" aria-live="polite" aria-atomic="true" data-testid="timer-milestone-announcer">
        {milestoneAnnouncement}
      </div>
    </div>
  );
}
