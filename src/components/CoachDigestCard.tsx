import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, ArrowRight, Clock3, Compass, ShieldCheck, TrendingUp } from 'lucide-react';
import { buildCoachDigest } from '../lib/coachDigest';
import { deriveStudentTrailSnapshot } from '../lib/growthCompanion';
import { loadMistakeBank, type MistakeBankEntry } from '../lib/learningLoopEngine';

const CTA_LABELS: Record<string, string> = {
  open_attempt: 'Resume paper',
  review_feedback: 'Open feedback',
  practice_topic: 'Practice this',
  open_mistakes: 'Review mistakes',
  join_code: 'Enter a code',
};

export function CoachDigestCard({
  profileId,
  attempts,
  onPracticeTopic,
  onStartAttempt,
  onResultsAttempt,
}: {
  profileId: string;
  attempts: any[];
  onPracticeTopic?: (subject: string, topic: string) => void;
  onStartAttempt?: (attempt: any) => void;
  onResultsAttempt?: (attempt: any) => void;
}) {
  const [mistakes, setMistakes] = useState<MistakeBankEntry[]>([]);

  useEffect(() => {
    const reload = () => setMistakes(loadMistakeBank(profileId));
    reload();
    window.addEventListener('papertrail:mistake-bank-changed', reload);
    return () => window.removeEventListener('papertrail:mistake-bank-changed', reload);
  }, [profileId]);

  const skills = useMemo(() => deriveStudentTrailSnapshot({ attempts }).skills, [attempts]);
  const digest = useMemo(
    () => buildCoachDigest({ attempts, mistakeBank: mistakes, skills }),
    [attempts, mistakes, skills],
  );

  const handleNext = () => {
    const step = digest.nextStep;
    const attemptById = (id?: string) => attempts.find((attempt) => String(attempt?.id || '') === String(id || ''));
    if (step.action === 'open_attempt') {
      const attempt = attemptById(step.attemptId);
      if (attempt) onStartAttempt?.(attempt);
      return;
    }
    if (step.action === 'review_feedback') {
      const attempt = attemptById(step.attemptId);
      if (attempt) onResultsAttempt?.(attempt);
      return;
    }
    if (step.action === 'practice_topic') {
      if (step.subject && step.topic) onPracticeTopic?.(step.subject, step.topic);
      return;
    }
    if (step.action === 'open_mistakes') {
      document.getElementById('mistake-bank')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }
    const codeInput = document.querySelector<HTMLInputElement>('.code-input');
    codeInput?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    codeInput?.focus();
  };

  return (
    <section className={`section-card coach-digest coach-digest-${digest.tone}`} aria-label="Coach digest">
      <div className="coach-digest-head">
        <div>
          <div className="eyebrow">
            <Compass size={12} /> COACH DIGEST · SELF-REFERENCED
          </div>
          <h2>{digest.headline}</h2>
        </div>
        <span className="coach-digest-privacy" title={digest.privacy}>
          <ShieldCheck size={13} /> Private to you
        </span>
      </div>

      <div className="coach-digest-grid">
        {digest.strength && (
          <article className="coach-digest-item coach-digest-strength">
            <span className="coach-digest-icon" aria-hidden="true">
              <TrendingUp size={15} />
            </span>
            <span className="coach-digest-kicker">KEEP DOING</span>
            <strong>{digest.strength.title}</strong>
            <p>{digest.strength.detail}</p>
          </article>
        )}

        {digest.blindSpot && (
          <article className="coach-digest-item coach-digest-watch">
            <span className="coach-digest-icon" aria-hidden="true">
              <AlertTriangle size={15} />
            </span>
            <span className="coach-digest-kicker">WATCH THIS</span>
            <strong>{digest.blindSpot.title}</strong>
            <p>{digest.blindSpot.detail}</p>
          </article>
        )}

        <article className="coach-digest-item coach-digest-next">
          <span className="coach-digest-icon" aria-hidden="true">
            <Clock3 size={15} />
          </span>
          <span className="coach-digest-kicker">NEXT {digest.nextStep.minutes} MIN</span>
          <strong>{digest.nextStep.title}</strong>
          <p>{digest.nextStep.detail}</p>
          <button type="button" className="button primary small" onClick={handleNext}>
            {CTA_LABELS[digest.nextStep.action] || 'Start'} <ArrowRight size={14} />
          </button>
        </article>
      </div>

      <p className="coach-digest-note">{digest.privacy}</p>
    </section>
  );
}
