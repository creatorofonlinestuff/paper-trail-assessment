import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  ClipboardList,
  Clock3,
  Download,
  Eye,
  EyeOff,
  FileJson,
  Sparkles,
  X,
} from 'lucide-react';
import { WorkspaceClient } from '../lib/cloudClient';
import { invokeLearningAI } from '../lib/geminiClient';
import { answerText, buildGradingMatrix, buildResponsesCsv, MatrixCell, MatrixRow } from '../lib/paperUtils';
import { initials, messageOf } from '../lib/storageUtils';
import { Button, Field, Notice } from './UI';

export function GradingMatrix({
  workspace,
  assessment,
  questions,
  criteria,
  attempts,
  responses,
  onOpenFullPaper,
  onReload,
  onNotice,
}: {
  workspace: WorkspaceClient;
  assessment: any;
  questions: any[];
  criteria: any[];
  attempts: any[];
  responses: any[];
  onOpenFullPaper: (attempt: any) => void;
  onReload: () => Promise<void>;
  onNotice: (text: string, tone?: 'info' | 'success' | 'error') => void;
}) {
  const [selectedCell, setSelectedCell] = useState<{ attemptId: string; questionId: string } | null>(null);
  const [withMarks, setWithMarks] = useState(true);
  const [extraMinutesMap, setExtraMinutesMap] = useState<Record<string, number>>({});
  const [draftMarks, setDraftMarks] = useState<string>('0');
  const [draftCriterionMarks, setDraftCriterionMarks] = useState<Record<string, number>>({});
  const [draftFeedback, setDraftFeedback] = useState('');
  const [savingCell, setSavingCell] = useState(false);
  const [aiBusy, setAiBusy] = useState(false);
  const [aiSuggestion, setAiSuggestion] = useState<any>(null);
  const [localError, setLocalError] = useState('');

  const matrix = useMemo(
    () => buildGradingMatrix({ assessment, questions, attempts, responses }),
    [assessment, questions, attempts, responses],
  );

  const activeRow: MatrixRow | undefined = useMemo(
    () => matrix.rows.find((r) => r.attemptId === selectedCell?.attemptId),
    [matrix.rows, selectedCell],
  );
  const activeCell: MatrixCell | undefined = useMemo(
    () => activeRow?.cells.find((c) => c.questionId === selectedCell?.questionId),
    [activeRow, selectedCell],
  );
  const activeQuestion = useMemo(
    () => matrix.questions.find((q) => q.id === selectedCell?.questionId),
    [matrix.questions, selectedCell],
  );

  const openInspector = (row: MatrixRow, cell: MatrixCell) => {
    if (cell.status === 'not_assigned') return;
    setSelectedCell({ attemptId: row.attemptId, questionId: cell.questionId });
    setDraftMarks(cell.marksAwarded != null ? String(cell.marksAwarded) : '0');
    setDraftCriterionMarks({ ...(cell.criterionMarks || {}) });
    setDraftFeedback(cell.feedback || '');
    setAiSuggestion(null);
    setLocalError('');
  };

  const questionCriteria = useMemo(() => {
    if (!activeQuestion) return [];
    return (activeQuestion.criteria || []).map((link: any) => {
      const match = criteria.find((c) => c.id === link.criterion_id);
      return {
        criterion_id: link.criterion_id,
        name: match?.name || 'Criterion',
        max_marks: Number(link.max_marks || 0),
      };
    });
  }, [activeQuestion, criteria]);

  const handleCriterionChange = (criterionId: string, maxMarks: number, value: number) => {
    const clamped = Math.max(0, Math.min(maxMarks, Number.isFinite(value) ? value : 0));
    const nextCrit = { ...draftCriterionMarks, [criterionId]: clamped };
    setDraftCriterionMarks(nextCrit);
    const summed = questionCriteria.reduce((acc: number, item: any) => acc + Number(nextCrit[item.criterion_id] || 0), 0);
    setDraftMarks(String(summed));
  };

  const saveCellGrade = async () => {
    if (!activeRow || !activeQuestion) return;
    setSavingCell(true);
    setLocalError('');
    try {
      const numericMarks = Math.max(0, Math.min(Number(activeQuestion.marks || 0), Number(draftMarks || 0)));
      await workspace.saveGrades(activeRow.attemptId, [
        {
          question_id: activeQuestion.id,
          marks_awarded: numericMarks,
          criterion_marks: draftCriterionMarks,
          feedback: draftFeedback.trim(),
        },
      ]);
      onNotice(
        `Saved Q${activeCell?.label || ''} (${numericMarks}/${activeQuestion.marks}) for ${activeRow.studentName}.`,
        'success',
      );
      await onReload();
    } catch (err) {
      setLocalError(messageOf(err));
    } finally {
      setSavingCell(false);
    }
  };

  const draftAiFeedback = async () => {
    if (!activeQuestion || !activeCell) return;
    setAiBusy(true);
    setLocalError('');
    try {
      const data = await invokeLearningAI(workspace.rawSb, {
        task: 'grading_assist',
        prompt: activeQuestion.prompt,
        source: activeQuestion.source || '',
        marks: activeQuestion.marks,
        criteria: questionCriteria.map((c: any) => ({
          criterion_id: c.criterion_id,
          name: c.name,
          max_marks: c.max_marks,
        })),
        answer: answerText(activeCell.answer),
      });
      setAiSuggestion(data.suggestion || data);
    } catch (err) {
      setLocalError(messageOf(err));
    } finally {
      setAiBusy(false);
    }
  };

  const applyAiSuggestion = (applyMarks: boolean) => {
    if (!aiSuggestion || !activeQuestion) return;
    if (aiSuggestion.feedback) setDraftFeedback(String(aiSuggestion.feedback));
    if (applyMarks) {
      if (questionCriteria.length && Array.isArray(aiSuggestion.criterion_suggestions)) {
        const nextCrit = { ...draftCriterionMarks };
        for (const item of aiSuggestion.criterion_suggestions) {
          const link = questionCriteria.find((c: any) => c.criterion_id === item.criterion_id);
          if (link) {
            nextCrit[link.criterion_id] = Math.max(0, Math.min(link.max_marks, Number(item.suggested_marks) || 0));
          }
        }
        setDraftCriterionMarks(nextCrit);
        const summed = questionCriteria.reduce((s: number, c: any) => s + Number(nextCrit[c.criterion_id] || 0), 0);
        setDraftMarks(String(summed));
      } else if (aiSuggestion.suggested_marks != null) {
        const capped = Math.max(0, Math.min(Number(activeQuestion.marks || 0), Number(aiSuggestion.suggested_marks)));
        setDraftMarks(String(capped));
      }
    }
    setAiSuggestion(null);
  };

  const handleAddTime = async (row: MatrixRow) => {
    const mins = extraMinutesMap[row.attemptId] || 10;
    try {
      await workspace.addExtraTime(row.attemptId, mins);
      onNotice(`Added +${mins} minutes for ${row.studentName}.`, 'success');
      await onReload();
    } catch (err) {
      onNotice(messageOf(err), 'error');
    }
  };

  const handleTogglePublish = async (row: MatrixRow) => {
    try {
      await workspace.setAttemptPublish(row.attemptId, !row.isPublished);
      onNotice(
        !row.isPublished
          ? `Results published for ${row.studentName}.`
          : `Results hidden for ${row.studentName}.`,
        'success',
      );
      await onReload();
    } catch (err) {
      onNotice(messageOf(err), 'error');
    }
  };

  const exportCsv = (onlyAttemptId?: string) => {
    const selectedAttempts = onlyAttemptId
      ? attempts.filter((a) => a.id === onlyAttemptId)
      : attempts.filter((a) => a.status === 'submitted');
    if (!selectedAttempts.length) {
      onNotice('There are no submitted papers to export yet.', 'info');
      return;
    }
    const csv = buildResponsesCsv({
      assessmentTitle: assessment?.title || 'assessment',
      questions,
      attempts: selectedAttempts,
      responses,
      includeMarks: withMarks,
    });
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = (assessment?.title || 'assessment').replace(/[^a-z0-9]+/gi, '-') + '-responses.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  const exportJson = () => {
    const submittedRows = matrix.rows.filter((r) => r.status === 'submitted');
    if (!submittedRows.length) {
      onNotice('There are no submitted papers to export yet.', 'info');
      return;
    }
    const payload = {
      assessment: assessment?.title,
      exportedAt: new Date().toISOString(),
      submissions: submittedRows,
    };
    const url = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = (assessment?.title || 'assessment').replace(/[^a-z0-9]+/gi, '-') + '-matrix.json';
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="matrix-stack">
      <div className="export-toolbar">
        <label className="checkline">
          <input type="checkbox" checked={withMarks} onChange={(e) => setWithMarks(e.target.checked)} />
          Include marks &amp; feedback in CSV
        </label>
        <div className="matrix-export-actions">
          <Button type="button" variant="secondary" onClick={() => exportCsv()}>
            <Download size={15} /> Export CSV
          </Button>
          <Button type="button" variant="secondary" onClick={exportJson}>
            <FileJson size={15} /> Export JSON
          </Button>
        </div>
      </div>

      <div className="matrix-scroll" role="region" aria-label="Question by question grading matrix">
        <table className="grading-matrix-table">
          <thead>
            <tr>
              <th className="matrix-sticky-col">Student</th>
              <th>Status</th>
              <th>Total</th>
              {matrix.questions.map((q, idx) => (
                <th key={q.id} title={q.prompt}>
                  <div className="matrix-q-head">
                    <strong>Q{q.label || idx + 1}</strong>
                    <small>{q.marks}m</small>
                  </div>
                </th>
              ))}
              <th>Controls</th>
            </tr>
          </thead>
          <tbody>
            {matrix.rows.map((row) => {
              const attemptObj = attempts.find((a) => a.id === row.attemptId);
              return (
                <tr key={row.attemptId}>
                  <td className="matrix-sticky-col">
                    <div className="matrix-student-cell">
                      <div className="avatar small-avatar">{initials(row.studentName)}</div>
                      <div>
                        <strong>{row.studentName}</strong>
                        <span>
                          {row.submittedAt
                            ? new Date(row.submittedAt).toLocaleDateString()
                            : 'In progress'}
                          {row.extraTimeMinutes > 0 ? ` · +${row.extraTimeMinutes}m` : ''}
                        </span>
                      </div>
                    </div>
                  </td>
                  <td>
                    <span className={'status-label ' + row.status}>
                      {row.status === 'submitted' ? <CheckCircle2 size={13} /> : <Clock3 size={13} />}
                      {row.status === 'submitted' ? 'Submitted' : 'Live'}
                    </span>
                  </td>
                  <td>
                    <div className="matrix-total-box">
                      <strong>
                        {row.totalAwarded} / {row.maxMarks}
                      </strong>
                      <small>{row.maxMarks > 0 ? `${row.percent}%` : '—'}</small>
                    </div>
                  </td>
                  {row.cells.map((cell) => {
                    const isSelected =
                      selectedCell?.attemptId === row.attemptId && selectedCell?.questionId === cell.questionId;
                    return (
                      <td key={cell.questionId}>
                        {cell.status === 'not_assigned' ? (
                          <span className="matrix-cell-na">—</span>
                        ) : (
                          <button
                            type="button"
                            className={`matrix-cell-box ${cell.status} ${isSelected ? 'selected' : ''}`}
                            onClick={() => openInspector(row, cell)}
                            aria-label={`Grade Q${cell.label} for ${row.studentName}`}
                          >
                            <strong>
                              {cell.marksAwarded != null ? `${cell.marksAwarded}/${cell.maxMarks}` : `—/${cell.maxMarks}`}
                            </strong>
                            <span>
                              {cell.status === 'graded' ? 'Graded' : cell.status === 'answered' ? 'Saved' : 'Blank'}
                            </span>
                          </button>
                        )}
                      </td>
                    );
                  })}
                  <td>
                    <div className="matrix-row-actions">
                      {row.status === 'in_progress' ? (
                        <div className="add-time-control">
                          <select
                            value={extraMinutesMap[row.attemptId] || 10}
                            onChange={(e) =>
                              setExtraMinutesMap((prev) => ({ ...prev, [row.attemptId]: Number(e.target.value) }))
                            }
                            aria-label={`Extra time for ${row.studentName}`}
                          >
                            <option value={5}>+5m</option>
                            <option value={10}>+10m</option>
                            <option value={15}>+15m</option>
                            <option value={30}>+30m</option>
                          </select>
                          <Button type="button" variant="secondary" onClick={() => handleAddTime(row)}>
                            <Clock3 size={13} /> Add
                          </Button>
                        </div>
                      ) : (
                        <>
                          {attemptObj && (
                            <Button type="button" variant="secondary" onClick={() => onOpenFullPaper(attemptObj)}>
                              <ClipboardList size={13} /> Paper
                            </Button>
                          )}
                          <Button
                            type="button"
                            variant={row.isPublished ? 'quiet' : 'primary'}
                            onClick={() => handleTogglePublish(row)}
                            title={row.isPublished ? 'Hide results from student' : 'Publish results to student'}
                          >
                            {row.isPublished ? <EyeOff size={13} /> : <Eye size={13} />}
                            {row.isPublished ? 'Published' : 'Publish'}
                          </Button>
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {activeRow && activeCell && activeQuestion && (
        <section className="section-card matrix-inspector" aria-label="Question grade inspector">
          <div className="matrix-inspector-head">
            <div>
              <div className="eyebrow">
                Q{activeCell.label} · {activeRow.studentName}
              </div>
              <h3>{activeQuestion.prompt}</h3>
            </div>
            <button
              type="button"
              className="icon-button"
              onClick={() => setSelectedCell(null)}
              aria-label="Close inspector"
            >
              <X size={16} />
            </button>
          </div>

          {localError && <Notice onClose={() => setLocalError('')}>{localError}</Notice>}

          {activeQuestion.source && (
            <div className="source-block">
              <span>SOURCE</span>
              {activeQuestion.source}
            </div>
          )}
          {activeQuestion.image_data_url && (
            <div className="question-media-preview">
              <img src={activeQuestion.image_data_url} alt={`Diagram for Q${activeCell.label}`} />
            </div>
          )}

          <div className="student-answer">
            <span>STUDENT RESPONSE</span>
            <p>{answerText(activeCell.answer)}</p>
          </div>

          <div className="matrix-inspector-controls">
            {questionCriteria.length > 0 ? (
              <div className="criterion-grade-grid">
                {questionCriteria.map((crit: any) => (
                  <Field key={crit.criterion_id} label={`${crit.name} · max ${crit.max_marks}`}>
                    <input
                      type="number"
                      min={0}
                      max={crit.max_marks}
                      step={0.5}
                      value={draftCriterionMarks[crit.criterion_id] ?? 0}
                      onChange={(e) => handleCriterionChange(crit.criterion_id, crit.max_marks, Number(e.target.value))}
                    />
                  </Field>
                ))}
              </div>
            ) : (
              <Field label={`Marks awarded (out of ${activeQuestion.marks})`}>
                <input
                  type="number"
                  min={0}
                  max={activeQuestion.marks}
                  step={0.5}
                  value={draftMarks}
                  onChange={(e) => setDraftMarks(e.target.value)}
                />
              </Field>
            )}

            <Field label="Teacher feedback (visible after publish)">
              <textarea
                rows={2}
                value={draftFeedback}
                onChange={(e) => setDraftFeedback(e.target.value)}
                placeholder="Write constructive feedback..."
              />
            </Field>
          </div>

          {aiSuggestion && (
            <div className="grader-ai-box">
              <strong>Gemini formative feedback draft (Hattie &amp; Timperley)</strong>
              <p>{aiSuggestion.feedback}</p>
              {aiSuggestion.suggested_marks != null && (
                <small>
                  Suggested score: {aiSuggestion.suggested_marks} / {activeQuestion.marks}
                </small>
              )}
              <div className="ai-key-actions">
                <Button type="button" variant="secondary" onClick={() => applyAiSuggestion(false)}>
                  Use feedback only
                </Button>
                <Button type="button" onClick={() => applyAiSuggestion(true)}>
                  Apply feedback &amp; marks
                </Button>
                <Button type="button" variant="quiet" onClick={() => setAiSuggestion(null)}>
                  Dismiss
                </Button>
              </div>
            </div>
          )}

          <div className="matrix-inspector-footer">
            <Button type="button" variant="secondary" disabled={aiBusy} onClick={draftAiFeedback}>
              <Sparkles size={14} />
              {aiBusy ? 'Drafting…' : 'Draft formative feedback with Gemini'}
            </Button>
            <Button type="button" disabled={savingCell} onClick={saveCellGrade}>
              {savingCell ? 'Saving…' : 'Save cell grade'}
            </Button>
          </div>
        </section>
      )}
    </div>
  );
}
