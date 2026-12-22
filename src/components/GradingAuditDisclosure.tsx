import { MarkschemeAuditTable } from './MarkschemeAuditTable';
import { buildLiveAuditRows, gradingCertainty, type LiveAuditInput } from '../lib/grading/liveAudit';

export function GradingAuditDisclosure({
  role,
  objective,
  hasAiSuggestion,
  defaultOpen = false,
  ...audit
}: LiveAuditInput & {
  role: 'student' | 'teacher';
  objective?: boolean;
  hasAiSuggestion?: boolean;
  defaultOpen?: boolean;
}) {
  const rows = buildLiveAuditRows(audit);
  if (!rows.length) return null;
  const certainty = gradingCertainty({
    objective,
    hasAiSuggestion,
    hasUnresolvedCriterion: rows.some((row) => row.status === 'unsubstantiated'),
    feedback: audit.feedback,
    fractionMarks: rows.some((row) => !Number.isInteger(row.awarded)),
  });
  return (
    <details className="pt-audit-disclosure" open={defaultOpen}>
      <summary>
        <span className={`pt-certainty is-${certainty.level}`}>{certainty.label}</span>
        <span className="pt-audit-summary-label">
          Markscheme audit · {rows.length} point{rows.length === 1 ? '' : 's'}
        </span>
      </summary>
      <p className="pt-audit-certainty-copy">
        {role === 'student' ? certainty.studentMessage : certainty.teacherMessage}
      </p>
      <MarkschemeAuditTable
        rows={rows}
        caption={role === 'student' ? 'Your point-by-point audit' : 'Point-by-point audit before publishing'}
      />
    </details>
  );
}
