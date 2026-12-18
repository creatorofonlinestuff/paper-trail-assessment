import React, { useMemo } from 'react';
import { CheckCircle2, ShieldAlert, ShieldCheck, XCircle } from 'lucide-react';
import { analyzePassword, type PasswordContext } from '../lib/security/auth/passwordPolicy';

export function PasswordStrengthMeter({
  password,
  context,
  showChecklist = true,
}: {
  password: string;
  context?: PasswordContext;
  showChecklist?: boolean;
}) {
  const analysis = useMemo(() => analyzePassword(password, context), [password, context]);
  const segments = 4;
  const activeSegments = analysis.ok ? Math.max(1, analysis.score) : Math.min(1, analysis.score);

  if (!password) {
    return (
      <div className="password-meter is-empty" aria-live="polite">
        <div className="password-meter-head">
          <span className="password-meter-label">Password strength</span>
          <span className="password-strength-badge is-weak">Waiting</span>
        </div>
        <div className="password-meter-track" aria-hidden="true">
          {Array.from({ length: segments }, (_, index) => (
            <span key={index} className="password-meter-segment" />
          ))}
        </div>
        <p className="password-meter-hint">Use at least 12 characters with a mix of letters, numbers and symbols.</p>
      </div>
    );
  }

  return (
    <div className={`password-meter is-${analysis.strength}`} aria-live="polite">
      <div className="password-meter-head">
        <span className="password-meter-label">
          {analysis.ok ? <ShieldCheck size={13} /> : <ShieldAlert size={13} />} Password strength
        </span>
        <span className={`password-strength-badge is-${analysis.strength}`}>
          {analysis.strength} · {analysis.entropyBits.toFixed(0)} bits
        </span>
      </div>
      <div className="password-meter-track" aria-hidden="true">
        {Array.from({ length: segments }, (_, index) => (
          <span
            key={index}
            className={`password-meter-segment${index < activeSegments ? ' is-active' : ''}`}
          />
        ))}
      </div>
      {showChecklist && (
        <ul className="password-meter-checks">
          {analysis.checks.map((check) => (
            <li key={check.id} className={check.passed ? 'is-pass' : 'is-fail'}>
              {check.passed ? <CheckCircle2 size={12} /> : <XCircle size={12} />}
              <span>{check.label}</span>
              {check.detail && <em>{check.detail}</em>}
            </li>
          ))}
        </ul>
      )}
      <ul className="password-meter-tips">
        {analysis.feedback.slice(0, 3).map((tip) => (
          <li key={tip}>{tip}</li>
        ))}
      </ul>
    </div>
  );
}

export default PasswordStrengthMeter;
