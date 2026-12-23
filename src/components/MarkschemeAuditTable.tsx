import type { MarkPointAuditRow } from '../lib/grading/markPointAudit';

const STATUS_LABEL: Record<string, string> = {
  earned: '✓ earned',
  lost: '✗ lost',
  partial: '◐ partial',
  clamped: 'clamped',
  unsubstantiated: 'no evidence',
  'ecf-applied': 'ECF applied',
  'ecf-unavailable': 'ECF unavailable',
};

export function MarkschemeAuditTable({
  rows,
  caption = 'Markscheme audit · every point is evidence-backed',
}: {
  rows: MarkPointAuditRow[];
  caption?: string;
}) {
  if (!rows.length) return null;
  const awarded = rows.reduce((sum, row) => sum + row.awarded, 0);
  const maximum = rows.reduce((sum, row) => sum + row.maxMarks, 0);
  return (
    <div className="markscheme-audit-wrap">
      <table className="markscheme-audit">
        <caption>
          {caption}
          <span className="markscheme-audit-total">
            {awarded} / {maximum}
          </span>
        </caption>
        <thead>
          <tr>
            <th scope="col">Mark point</th>
            <th scope="col">Mark code</th>
            <th scope="col">Max</th>
            <th scope="col">Earned</th>
            <th scope="col">How to earn</th>
            <th scope="col">Justification / deduction reason</th>
            <th scope="col">Evidence from student work</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id} className={`audit-${row.status}`}>
              <th scope="row">
                <strong>{row.id}</strong>
                <small>{row.criterion}</small>
                <span className={`audit-status is-${row.status}`}>{STATUS_LABEL[row.status] ?? row.status}</span>
              </th>
              <td className="markscheme-audit-code">{row.code}</td>
              <td className="markscheme-audit-number" data-label="Max">
                {row.maxMarks}
              </td>
              <td className="markscheme-audit-number" data-label="Earned">
                {row.awarded}
              </td>
              <td data-label="How to earn">{row.howToEarn || <em className="muted">Follow the markscheme step.</em>}</td>
              <td data-label="Justification / deduction reason">
                {row.justification || row.reason ? (
                  <>
                    {row.justification && <span>{row.justification}</span>}
                    {row.justification && row.reason && row.reason !== row.justification && <br />}
                    {row.reason !== row.justification && <small className="muted">{row.reason}</small>}
                  </>
                ) : (
                  <em className="muted">Not evaluated</em>
                )}
              </td>
              <td data-label="Evidence from student work">
                {row.evidence ? <q>{row.evidence}</q> : <em className="muted">No evidence quoted</em>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
