/**
 * Student-facing adaptive practice runner.
 *
 * Consumes only the redacted StudentAdaptiveSession projection: item
 * parameters, exposure controls, covariance and DIF metadata never reach this
 * component. Mastery is shown as plain-English bands with ARIA progressbars.
 */

import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Badge, Progress } from './ui/pt-ui';
import type { StudentAdaptiveSession } from '../lib/adaptive/adaptivePractice.ts';

export interface AdaptivePracticeRunnerProps {
  session: StudentAdaptiveSession;
  isSubmitting?: boolean;
  errorMessage?: string | null;
  onSubmitOption: (itemId: string, selectedOptionIndex: number) => Promise<void> | void;
  onRestartPractice?: () => void;
}

export function describeMasteryBand(percent: number): string {
  if (percent >= 82) return 'Strong mastery';
  if (percent >= 62) return 'Steady progress';
  if (percent >= 42) return 'Building foundation';
  return 'Focus area';
}

export function AdaptivePracticeRunner({
  session,
  isSubmitting = false,
  errorMessage = null,
  onSubmitOption,
  onRestartPractice,
}: AdaptivePracticeRunnerProps) {
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const itemId = session.currentItem?.itemId ?? null;

  useEffect(() => {
    setSelectedIndex(null);
    optionRefs.current = [];
  }, [itemId]);

  const progressPercent =
    session.maxItems > 0 ? Math.min(100, Math.round((session.itemsAnswered / session.maxItems) * 100)) : 0;

  const moveSelection = (event: KeyboardEvent<HTMLButtonElement>, index: number, total: number) => {
    if (total <= 0 || isSubmitting) return;
    let next: number | null = null;
    if (event.key === 'ArrowDown' || event.key === 'ArrowRight') next = (index + 1) % total;
    if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') next = (index - 1 + total) % total;
    if (next == null) return;
    event.preventDefault();
    setSelectedIndex(next);
    optionRefs.current[next]?.focus();
  };

  const confirm = async () => {
    if (!session.currentItem || selectedIndex == null || isSubmitting) return;
    await onSubmitOption(session.currentItem.itemId, selectedIndex);
  };

  return (
    <section className="section-card" aria-labelledby="adaptive-practice-heading">
      <div className="section-heading">
        <div>
          <div className="eyebrow">ADAPTIVE PRACTICE</div>
          <h2 id="adaptive-practice-heading">Practice at your level</h2>
          <p>Questions adjust to your answers, so each set targets the skills you are ready for next.</p>
        </div>
        <Badge tone={session.status === 'completed' ? 'success' : 'accent'}>
          {session.status === 'completed'
            ? 'Session complete'
            : `Question ${Math.min(session.itemsAnswered + 1, session.maxItems)} of ${session.maxItems}`}
        </Badge>
      </div>

      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        <div style={{ flex: 1 }}>
          <Progress value={progressPercent} label="Practice session progress" />
        </div>
        <span className="muted tabular-nums" style={{ fontSize: 12 }}>{progressPercent}%</span>
      </div>

      <div
        aria-label="Current skill mastery overview"
        style={{ display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', marginTop: 12 }}
      >
        <div>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: 12 }}>
            <span id="adaptive-conceptual-label">Conceptual understanding</span>
            <strong className="tabular-nums">
              {session.masteryBands.conceptualMasteryPct}% · {describeMasteryBand(session.masteryBands.conceptualMasteryPct)}
            </strong>
          </div>
          <Progress value={session.masteryBands.conceptualMasteryPct} tone="success" label="Conceptual understanding" />
        </div>
        <div>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: 12 }}>
            <span id="adaptive-analytical-label">Problem-solving application</span>
            <strong className="tabular-nums">
              {session.masteryBands.analyticalMasteryPct}% · {describeMasteryBand(session.masteryBands.analyticalMasteryPct)}
            </strong>
          </div>
          <Progress value={session.masteryBands.analyticalMasteryPct} label="Problem-solving application" />
        </div>
      </div>

      {errorMessage && (
        <p role="alert" className="inline-note is-warn">{errorMessage}</p>
      )}

      {session.status === 'in_progress' && session.currentItem ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14, marginTop: 14 }}>
          <div>
            <Badge tone="outline">{session.currentItem.topic}</Badge>
            <p style={{ margin: '8px 0 0', fontWeight: 600 }}>{session.currentItem.promptText}</p>
          </div>

          <fieldset style={{ border: 0, margin: 0, padding: 0 }}>
            <legend className="sr-only">Choose the best answer</legend>
            <div role="radiogroup" aria-label="Choose the best answer" style={{ display: 'grid', gap: 8 }}>
              {session.currentItem.options.map((option, index) => {
                const checked = selectedIndex === index;
                const tabIndex = selectedIndex == null ? (index === 0 ? 0 : -1) : checked ? 0 : -1;
                return (
                  <button
                    key={`${session.currentItem!.itemId}_option_${index}`}
                    ref={(element) => { optionRefs.current[index] = element; }}
                    type="button"
                    role="radio"
                    aria-checked={checked}
                    tabIndex={tabIndex}
                    disabled={isSubmitting}
                    onClick={() => setSelectedIndex(index)}
                    onKeyDown={(event) => moveSelection(event, index, session.currentItem!.options.length)}
                    className={checked ? 'button' : 'button quiet'}
                    style={{ minHeight: 44, justifyContent: 'flex-start', textAlign: 'left' }}
                  >
                    <span aria-hidden="true" style={{ fontWeight: 700, marginRight: 8 }}>
                      {String.fromCharCode(65 + index)}
                    </span>
                    {option}
                  </button>
                );
              })}
            </div>
          </fieldset>

          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
            <span className="muted" style={{ fontSize: 12 }}>
              Estimate confidence: {session.masteryBands.confidencePct}%
            </span>
            <button
              type="button"
              className="button"
              disabled={selectedIndex == null || isSubmitting}
              onClick={confirm}
              style={{ minHeight: 44 }}
            >
              {isSubmitting ? 'Checking answer…' : 'Submit answer'}
            </button>
          </div>
        </div>
      ) : (
        <div style={{ marginTop: 14 }}>
          <h3 style={{ margin: '0 0 6px' }}>Practice summary ready</h3>
          <p className="muted" style={{ margin: 0 }}>
            You completed {session.itemsAnswered} adaptive question{session.itemsAnswered === 1 ? '' : 's'} with{' '}
            {session.masteryBands.confidencePct}% estimate confidence.
          </p>
          {onRestartPractice && (
            <button type="button" className="button" onClick={onRestartPractice} style={{ minHeight: 44, marginTop: 10 }}>
              Start another practice set
            </button>
          )}
        </div>
      )}
    </section>
  );
}
