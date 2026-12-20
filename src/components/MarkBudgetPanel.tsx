import React, { useMemo } from 'react';
import { AlertTriangle, CheckCircle2, Scale, Wand2 } from 'lucide-react';
import { markCalibrationContract, autoRebalanceMarks, validateMarkBudget, type QuestionBudgetInput } from '../lib/markBudgetValidator';
import { profileForQuestionType, wordEnvelopeForType } from '../lib/questionTypeProfiles';
import { Badge, Popover } from './ui/pt-ui';
import { Button } from './UI';

function budgetInputFor(question: any, index: number): QuestionBudgetInput | null {
  const type = String(question?.question_type || '');
  if (type === 'section' || type === 'content') return null;
  const marks = Number(question?.marks);
  if (!Number.isFinite(marks) || marks <= 0) return null;
  const envelope = wordEnvelopeForType(type);
  const criteriaText = (Array.isArray(question?.criteria) ? question.criteria : [])
    .map((criterion: any) => String(criterion?.name || criterion?.criterion_id || ''))
    .join(' ');
  const listeningMarks = (Array.isArray(question?.criteria) ? question.criteria : [])
    .filter((criterion: any) => /listen/i.test(String(criterion?.name || '')))
    .reduce((sum: number, criterion: any) => sum + Number(criterion?.max_marks || 0), 0);
  const readingMarks = (Array.isArray(question?.criteria) ? question.criteria : [])
    .filter((criterion: any) => /read|text/i.test(String(criterion?.name || '')))
    .reduce((sum: number, criterion: any) => sum + Number(criterion?.max_marks || 0), 0);
  return {
    id: String(question?.client_id || question?.id || index),
    label: String(question?.label || index + 1),
    marks,
    questionType: type,
    commandTerm: String(question?.bloom_level || ''),
    expectedWords: envelope && envelope.max > 0 ? envelope : undefined,
    rubricSteps: profileForQuestionType(type)?.rubricSteps,
    hasJustification:
      type === 'true_false'
        ? /justif|vrai|faux|explain/i.test(`${question?.prompt || ''} ${criteriaText}`)
        : undefined,
    marksBySource:
      type === 'compare_contrast' && (listeningMarks > 0 || readingMarks > 0)
        ? { listening: listeningMarks, reading: readingMarks }
        : undefined,
  };
}

export function MarkBudgetPanel({
  questions,
  onApply,
}: {
  questions: any[];
  onApply: (changes: Array<{ index: number; marks: number }>) => void;
}) {
  const { inputs, indexById } = useMemo(() => {
    const seen = new Map<string, number>();
    const list: QuestionBudgetInput[] = [];
    (questions || []).forEach((question, index) => {
      const input = budgetInputFor(question, index);
      if (!input) return;
      seen.set(input.id, index);
      list.push(input);
    });
    return { inputs: list, indexById: seen };
  }, [questions]);

  const report = useMemo(() => validateMarkBudget(inputs), [inputs]);
  const rebalance = useMemo(() => autoRebalanceMarks(inputs), [inputs]);

  if (!inputs.length) return null;

  const visible = report.issues.slice(0, 8);

  return (
    <div className={`mark-budget-strip ${report.ok ? 'is-ok' : 'is-warn'}`} role="status" aria-label="Mark budget calibration">
      <div className="mark-budget-head">
        {report.ok ? <CheckCircle2 size={15} /> : <AlertTriangle size={15} />}
        <strong>Mark budget</strong>
        <Badge tone={report.ok ? 'success' : 'danger'}>
          {report.errors} error{report.errors === 1 ? '' : 's'}
        </Badge>
        <Badge tone="warning">{report.warnings} warning{report.warnings === 1 ? '' : 's'}</Badge>
        <span className="muted small-note">Word-to-mark and depth-to-mark contradictions are checked before render.</span>
      </div>
      <div className="mark-budget-actions">
        <Popover
          ariaLabel="Mark budget details"
          align="end"
          trigger={
            <button type="button" className="text-button">
              Review {report.issues.length} issue{report.issues.length === 1 ? '' : 's'}
            </button>
          }
        >
          <div className="pt-how-calc">
            <strong>Calibration contract</strong>
            <pre className="mark-budget-contract">{markCalibrationContract()}</pre>
            <ul>
              {visible.map((issue, index) => (
                <li key={`${issue.questionId}-${issue.code}-${index}`}>
                  <Badge tone={issue.severity === 'error' ? 'danger' : 'warning'}>{issue.code.replace(/_/g, ' ')}</Badge>{' '}
                  {issue.message}
                  {issue.suggestion ? ` ${issue.suggestion}` : ''}
                </li>
              ))}
            </ul>
            {report.issues.length > visible.length && <small>+{report.issues.length - visible.length} more…</small>}
          </div>
        </Popover>
        <Button
          type="button"
          variant={rebalance.changes.length ? 'primary' : 'secondary'}
          disabled={!rebalance.changes.length}
          onClick={() =>
            onApply(
              rebalance.changes
                .map((change) => ({ index: indexById.get(change.questionId) ?? -1, marks: change.toMarks }))
                .filter((change) => change.index >= 0),
            )
          }
        >
          <Wand2 size={13} /> Auto-Calibrate Marks &amp; Word Targets
          {rebalance.changes.length ? ` (${rebalance.changes.length})` : ''}
        </Button>
        <Popover
          ariaLabel="How mark calibration is calculated"
          align="end"
          trigger={
            <button type="button" className="text-button">
              How this is calculated
            </button>
          }
        >
          <div className="pt-how-calc">
            <strong>Why these bands</strong>
            <p>
              Each mark weight is mapped to a cognitive tier (recall, explain, analyse, extended). The tier fixes a word
              envelope, a rubric-step range and a minimum command-term demand. A question fails when its stated words,
              command term or rubric depth fall outside its tier.
            </p>
            <p>
              A 4-mark compare &amp; contrast must split 2 marks listening + 2 marks reading, and every vrai/faux item
              must carry a justification credit.
            </p>
            <small>
              <Scale size={11} /> Auto-calibration only proposes changes; nothing is applied until you click.
            </small>
          </div>
        </Popover>
      </div>
    </div>
  );
}
