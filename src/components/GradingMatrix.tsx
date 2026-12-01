import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BookmarkPlus,
  CheckCircle2,
  ClipboardList,
  Clock3,
  Download,
  Eye,
  EyeOff,
  FileJson,
  Lock,
  MessageSquare,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { SavedGradingPrompt, WorkspaceClient } from '../lib/cloudClient';
import { invokeLearningAI } from '../lib/geminiClient';
import {
  BUILT_IN_GRADING_PRESETS,
  CURRICULUM_BOARDS,
  CurriculumBoard,
  answerText,
  buildGradingMatrix,
  buildResponsesCsv,
  cleanSingleQuestionFeedback,
  computeAttemptLifecycleState,
  computeWeightedPaperScore,
  MatrixCell,
  MatrixRow,
} from '../lib/paperUtils';
import { initials, messageOf } from '../lib/storageUtils';
import { MathText } from './MathText';
import { Button, Field, Notice } from './UI';

interface CellDraft {
  marks_awarded: number | null;
  criterion_marks: Record<string, number>;
  feedback: string;
}

export function GradingMatrix({
  workspace,
  assessment,
  questions,
  criteria,
  attempts,
  responses,
  peerReviews = [],
  readOnly = false,
  hideExport = false,
  hideRowControls = false,
  schoolProfile = '',
  onSaveAttemptGrades,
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
  peerReviews?: any[];
  readOnly?: boolean;
  hideExport?: boolean;
  hideRowControls?: boolean;
  schoolProfile?: string;
  onSaveAttemptGrades?: (
    attemptId: string,
    grades: Array<{
      question_id: string;
      marks_awarded: number;
      criterion_marks: Record<string, number>;
      feedback: string;
    }>,
  ) => Promise<any>;
  onOpenFullPaper?: (attempt: any) => void;
  onReload: () => Promise<void>;
  onNotice: (text: string, tone?: 'info' | 'success' | 'error') => void;
}) {
  const [selectedCell, setSelectedCell] = useState<{ attemptId: string; questionId: string } | null>(null);
  const [withMarks, setWithMarks] = useState(true);
  const [extraMinutesMap, setExtraMinutesMap] = useState<Record<string, number>>({});
  const [draftMap, setDraftMap] = useState<Record<string, CellDraft>>({});
  const [autoSaveState, setAutoSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [aiBusy, setAiBusy] = useState(false);
  const [wholePaperBusyId, setWholePaperBusyId] = useState('');
  const [bulkProgress, setBulkProgress] = useState<{ current: number; total: number; studentName: string } | null>(null);
  const [selectedAttemptIds, setSelectedAttemptIds] = useState<string[]>([]);
  const [aiSuggestion, setAiSuggestion] = useState<any>(null);
  const [localError, setLocalError] = useState('');

  // Saved Grading Prompts Library, Board & Strictness Mode
  const [savedPrompts, setSavedPrompts] = useState<SavedGradingPrompt[]>([]);
  const [selectedPromptId, setSelectedPromptId] = useState('');
  const [customPromptText, setCustomPromptText] = useState('');
  const [curriculumBoard, setCurriculumBoard] = useState<CurriculumBoard>(() => {
    const prog = String(assessment?.ib_programme || '');
    if (/cambridge|igcse|a-level/i.test(prog)) return 'Cambridge';
    if (/cbse/i.test(prog)) return 'CBSE';
    return 'IB';
  });
  const [strictness, setStrictness] = useState<'ultra_strict' | 'brutal_ib' | 'balanced'>('ultra_strict');
  const [savePromptTitle, setSavePromptTitle] = useState('');
  const [showSavePromptBox, setShowSavePromptBox] = useState(false);
  const [promptBusy, setPromptBusy] = useState(false);

  const latestDraftsRef = useRef<Record<string, CellDraft>>({});
  const pendingTimersRef = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const inflightCountRef = useRef(0);

  useEffect(() => {
    latestDraftsRef.current = draftMap;
  }, [draftMap]);

  useEffect(() => {
    if (readOnly) return;
    let alive = true;
    workspace
      .listGradingPrompts?.()
      .then((list) => {
        if (alive && Array.isArray(list)) setSavedPrompts(list);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [readOnly, workspace]);

  useEffect(() => {
    setDraftMap({});
    latestDraftsRef.current = {};
    setSelectedCell(null);
    setAutoSaveState('idle');
    setAiSuggestion(null);
    setLocalError('');
    Object.values(pendingTimersRef.current).forEach((timer) => clearTimeout(timer));
    pendingTimersRef.current = {};
  }, [assessment?.id]);

  useEffect(() => {
    return () => {
      Object.values(pendingTimersRef.current).forEach((timer) => clearTimeout(timer));
    };
  }, []);

  const mergedResponses = useMemo(() => {
    const out = responses.map((r) => {
      const key = `${r.attempt_id}:${r.question_id}`;
      const draft = draftMap[key];
      if (!draft) return r;
      return {
        ...r,
        marks_awarded: draft.marks_awarded,
        criterion_marks: draft.criterion_marks,
        feedback: draft.feedback,
      };
    });
    for (const [key, draft] of Object.entries(draftMap)) {
      const [attemptId, questionId] = key.split(':');
      if (!out.some((r) => r.attempt_id === attemptId && r.question_id === questionId)) {
        out.push({
          attempt_id: attemptId,
          question_id: questionId,
          answer: null,
          flagged: false,
          marks_awarded: draft.marks_awarded,
          criterion_marks: draft.criterion_marks,
          feedback: draft.feedback,
        });
      }
    }
    return out;
  }, [responses, draftMap]);

  const matrix = useMemo(
    () =>
      buildGradingMatrix({
        assessment,
        questions,
        attempts,
        responses: mergedResponses,
        peerReviews,
      }),
    [assessment, questions, attempts, mergedResponses, peerReviews],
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

  const activePeerReviews = useMemo(() => {
    if (!activeRow || !activeQuestion) return [];
    return (peerReviews || []).filter(
      (p) => p.attempt_id === activeRow.attemptId && p.question_id === activeQuestion.id,
    );
  }, [peerReviews, activeRow, activeQuestion]);

  const saveCellNow = useCallback(
    async (attemptId: string, questionId: string, overrideDraft?: CellDraft) => {
      if (readOnly) return;
      const key = `${attemptId}:${questionId}`;
      if (pendingTimersRef.current[key]) {
        clearTimeout(pendingTimersRef.current[key]);
        delete pendingTimersRef.current[key];
      }
      const draft = overrideDraft || latestDraftsRef.current[key];
      if (!draft) return;

      const question = matrix.questions.find((q) => q.id === questionId);
      const maxMarks = Number(question?.marks ?? 100);
      const clampedMarks =
        draft.marks_awarded == null ? 0 : Math.max(0, Math.min(maxMarks, Number(draft.marks_awarded || 0)));

      inflightCountRef.current += 1;
      setAutoSaveState('saving');
      setLocalError('');
      try {
        const persistFn = onSaveAttemptGrades || workspace.saveGrades.bind(workspace);
        await persistFn(attemptId, [
          {
            question_id: questionId,
            marks_awarded: clampedMarks,
            criterion_marks: draft.criterion_marks || {},
            feedback: String(draft.feedback || '').trim(),
          },
        ]);
        inflightCountRef.current = Math.max(0, inflightCountRef.current - 1);
        if (inflightCountRef.current === 0) {
          setAutoSaveState('saved');
        }
      } catch (err) {
        inflightCountRef.current = Math.max(0, inflightCountRef.current - 1);
        setAutoSaveState('error');
        setLocalError(messageOf(err));
      }
    },
    [matrix.questions, onSaveAttemptGrades, readOnly, workspace],
  );

  const updateCellDraft = useCallback(
    (
      attemptId: string,
      questionId: string,
      currentCell: MatrixCell,
      patch: Partial<CellDraft>,
      immediate = false,
    ) => {
      if (readOnly) return;
      const key = `${attemptId}:${questionId}`;
      const existing = latestDraftsRef.current[key] || {
        marks_awarded: currentCell.marksAwarded,
        criterion_marks: { ...(currentCell.criterionMarks || {}) },
        feedback: currentCell.feedback || '',
      };
      const nextDraft: CellDraft = {
        ...existing,
        ...patch,
      };
      latestDraftsRef.current = { ...latestDraftsRef.current, [key]: nextDraft };
      setDraftMap((prev) => ({ ...prev, [key]: nextDraft }));

      if (pendingTimersRef.current[key]) {
        clearTimeout(pendingTimersRef.current[key]);
        delete pendingTimersRef.current[key];
      }

      if (immediate) {
        saveCellNow(attemptId, questionId, nextDraft);
      } else {
        setAutoSaveState('saving');
        pendingTimersRef.current[key] = setTimeout(() => {
          delete pendingTimersRef.current[key];
          saveCellNow(attemptId, questionId);
        }, 450);
      }
    },
    [readOnly, saveCellNow],
  );

  const openInspector = (row: MatrixRow, cell: MatrixCell) => {
    if (cell.status === 'not_assigned') return;
    if (selectedCell && (selectedCell.attemptId !== row.attemptId || selectedCell.questionId !== cell.questionId)) {
      const prevKey = `${selectedCell.attemptId}:${selectedCell.questionId}`;
      if (pendingTimersRef.current[prevKey]) {
        saveCellNow(selectedCell.attemptId, selectedCell.questionId);
      }
    }
    setSelectedCell({ attemptId: row.attemptId, questionId: cell.questionId });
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
    if (!activeRow || !activeCell || !activeQuestion) return;
    const clamped = Math.max(0, Math.min(maxMarks, Number.isFinite(value) ? value : 0));
    const nextCrit = { ...(activeCell.criterionMarks || {}), [criterionId]: clamped };
    const summed = questionCriteria.reduce((acc: number, item: any) => acc + Number(nextCrit[item.criterion_id] || 0), 0);
    updateCellDraft(activeRow.attemptId, activeQuestion.id, activeCell, {
      criterion_marks: nextCrit,
      marks_awarded: summed,
    });
  };

  const draftAiFeedback = async () => {
    if (!activeQuestion || !activeCell) return;
    setAiBusy(true);
    setLocalError('');
    try {
      const data = await invokeLearningAI(workspace.rawSb, {
        task: 'grading_assist',
        question_label: `Question ${activeCell.label}`,
        total_questions: matrix.questions.length,
        paper_title: assessment?.title || '',
        subject: assessment?.subject_name || assessment?.subject_label || '',
        prompt: activeQuestion.prompt,
        source: activeQuestion.source || '',
        answer_key: activeQuestion.answer_key || '',
        marks: activeQuestion.marks,
        custom_prompt: customPromptText.trim(),
        strictness,
        board: curriculumBoard,
        ib_programme: assessment?.ib_programme || '',
        school_profile: schoolProfile || assessment?.school_profile || '',
        criteria: questionCriteria.map((c: any) => ({
          criterion_id: c.criterion_id,
          name: c.name,
          max_marks: c.max_marks,
        })),
        answer: answerText(activeCell.answer),
      });
      const rawSuggestion = data.suggestion || data;
      setAiSuggestion({
        ...rawSuggestion,
        feedback: cleanSingleQuestionFeedback(String(rawSuggestion.feedback || '')),
      });
    } catch (err) {
      setLocalError(messageOf(err));
    } finally {
      setAiBusy(false);
    }
  };

  const handleSavePrompt = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!savePromptTitle.trim() || !customPromptText.trim()) return;
    setPromptBusy(true);
    try {
      const created = await workspace.saveGradingPrompt(savePromptTitle.trim(), customPromptText.trim());
      setSavedPrompts((prev) => [created, ...prev]);
      setSelectedPromptId(created.id);
      setSavePromptTitle('');
      setShowSavePromptBox(false);
      onNotice(`Saved grading prompt "${created.title}".`, 'success');
    } catch (err) {
      onNotice(messageOf(err), 'error');
    } finally {
      setPromptBusy(false);
    }
  };

  const handleDeletePrompt = async () => {
    if (!selectedPromptId) return;
    setPromptBusy(true);
    try {
      await workspace.deleteGradingPrompt(selectedPromptId);
      setSavedPrompts((prev) => prev.filter((p) => p.id !== selectedPromptId));
      setSelectedPromptId('');
      onNotice('Deleted saved grading prompt.', 'success');
    } catch (err) {
      onNotice(messageOf(err), 'error');
    } finally {
      setPromptBusy(false);
    }
  };

  const gradeWholePaperWithGemini = async (row: MatrixRow, silentReload = false): Promise<boolean> => {
    if (readOnly) return false;
    const assignedQuestions = matrix.questions.filter((q) => {
      const cell = row.cells.find((c) => c.questionId === q.id);
      return cell && cell.status !== 'not_assigned';
    });
    if (!assignedQuestions.length) {
      if (!silentReload) onNotice('No gradable questions found for this script.', 'info');
      return false;
    }

    setWholePaperBusyId(row.attemptId);
    setLocalError('');
    setAutoSaveState('saving');
    try {
      const items = assignedQuestions.map((q) => {
        const cell = row.cells.find((c) => c.questionId === q.id);
        const linkedCriteria = (q.criteria || []).map((link: any) => {
          const match = criteria.find((c) => c.id === link.criterion_id);
          return {
            criterion_id: link.criterion_id,
            name: match?.name || 'Criterion',
            max_marks: Number(link.max_marks || 0),
          };
        });
        return {
          question_id: q.id,
          label: q.label || '',
          prompt: q.prompt,
          source: q.source || '',
          marks: Number(q.marks || 0),
          answer_key: q.answer_key || '',
          criteria: linkedCriteria,
          student_answer: answerText(cell?.answer),
        };
      });

      const data = await invokeLearningAI(workspace.rawSb, {
        task: 'grade_whole_paper',
        paper_title: assessment?.title || '',
        student_name: row.studentName,
        custom_prompt: customPromptText.trim(),
        strictness,
        board: curriculumBoard,
        ib_programme: assessment?.ib_programme || '',
        school_profile: schoolProfile || assessment?.school_profile || '',
        items,
      });

      const aiGrades = Array.isArray(data?.grades) ? data.grades : [];
      if (!aiGrades.length) {
        throw new Error('Gemini returned no question grades for this script.');
      }

      const payloadToSave: Array<{
        question_id: string;
        marks_awarded: number;
        criterion_marks: Record<string, number>;
        feedback: string;
      }> = [];
      const nextDraftPatch: Record<string, CellDraft> = {};

      for (const q of assignedQuestions) {
        const match = aiGrades.find((g: any) => g.question_id === q.id);
        if (!match) continue;
        const maxQ = Number(q.marks || 0);
        const linked = Array.isArray(q.criteria) ? q.criteria : [];
        const critMarks: Record<string, number> = {};
        let awarded = Math.max(0, Math.min(maxQ, Number(match.marks_awarded || 0)));

        if (linked.length && Array.isArray(match.criterion_suggestions) && match.criterion_suggestions.length) {
          linked.forEach((link: any) => {
            const cSug = match.criterion_suggestions.find((c: any) => c.criterion_id === link.criterion_id);
            critMarks[link.criterion_id] = Math.max(
              0,
              Math.min(Number(link.max_marks || 0), Number(cSug?.suggested_marks || 0)),
            );
          });
          awarded = Object.values(critMarks).reduce((sum, val) => sum + Number(val || 0), 0);
        }

        const cleanFeedback = cleanSingleQuestionFeedback(String(match.feedback || ''));
        payloadToSave.push({
          question_id: q.id,
          marks_awarded: awarded,
          criterion_marks: critMarks,
          feedback: cleanFeedback,
        });
        nextDraftPatch[`${row.attemptId}:${q.id}`] = {
          marks_awarded: awarded,
          criterion_marks: critMarks,
          feedback: cleanFeedback,
        };
      }

      if (!payloadToSave.length) {
        throw new Error('Could not match AI grades to questions on this paper.');
      }

      const persistFn = onSaveAttemptGrades || workspace.saveGrades.bind(workspace);
      await persistFn(row.attemptId, payloadToSave);

      latestDraftsRef.current = { ...latestDraftsRef.current, ...nextDraftPatch };
      setDraftMap((prev) => ({ ...prev, ...nextDraftPatch }));
      setAutoSaveState('saved');
      if (!silentReload) {
        onNotice(
          `Gemini graded ${payloadToSave.length} questions for ${row.studentName} and saved all cells.`,
          'success',
        );
        await onReload();
      }
      return true;
    } catch (err) {
      setAutoSaveState('error');
      const msg = messageOf(err);
      setLocalError(msg);
      if (!silentReload) onNotice(msg, 'error');
      return false;
    } finally {
      setWholePaperBusyId('');
    }
  };

  const bulkGradeRows = async (targetRows: MatrixRow[]) => {
    if (readOnly || bulkProgress || wholePaperBusyId || !targetRows.length) return;
    let succeeded = 0;
    for (let i = 0; i < targetRows.length; i += 1) {
      const row = targetRows[i];
      setBulkProgress({ current: i + 1, total: targetRows.length, studentName: row.studentName });
      const ok = await gradeWholePaperWithGemini(row, true);
      if (ok) succeeded += 1;
    }
    setBulkProgress(null);
    setSelectedAttemptIds([]);
    await onReload();
    onNotice(
      `Bulk graded ${succeeded} of ${targetRows.length} student papers and auto-saved every cell.`,
      succeeded > 0 ? 'success' : 'error',
    );
  };

  const toggleRowSelect = (attemptId: string) => {
    setSelectedAttemptIds((prev) =>
      prev.includes(attemptId) ? prev.filter((id) => id !== attemptId) : [...prev, attemptId],
    );
  };

  const toggleSelectAllSubmitted = () => {
    const submittedIds = matrix.rows.filter((r) => r.status === 'submitted').map((r) => r.attemptId);
    const allChosen = submittedIds.length > 0 && submittedIds.every((id) => selectedAttemptIds.includes(id));
    setSelectedAttemptIds(allChosen ? [] : submittedIds);
  };

  const applyAiSuggestion = (applyMarks: boolean) => {
    if (!aiSuggestion || !activeQuestion || !activeRow || !activeCell) return;
    const patch: Partial<CellDraft> = {};
    if (aiSuggestion.feedback) {
      patch.feedback = cleanSingleQuestionFeedback(String(aiSuggestion.feedback));
    }
    if (applyMarks) {
      if (questionCriteria.length && Array.isArray(aiSuggestion.criterion_suggestions)) {
        const nextCrit = { ...(activeCell.criterionMarks || {}) };
        for (const item of aiSuggestion.criterion_suggestions) {
          const link = questionCriteria.find((c: any) => c.criterion_id === item.criterion_id);
          if (link) {
            nextCrit[link.criterion_id] = Math.max(0, Math.min(link.max_marks, Number(item.suggested_marks) || 0));
          }
        }
        patch.criterion_marks = nextCrit;
        patch.marks_awarded = questionCriteria.reduce(
          (s: number, c: any) => s + Number(nextCrit[c.criterion_id] || 0),
          0,
        );
      } else if (aiSuggestion.suggested_marks != null) {
        patch.marks_awarded = Math.max(
          0,
          Math.min(Number(activeQuestion.marks || 0), Number(aiSuggestion.suggested_marks)),
        );
      }
    }
    updateCellDraft(activeRow.attemptId, activeQuestion.id, activeCell, patch, true);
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

  const handleForceFinalize = async (row: MatrixRow) => {
    try {
      await workspace.forceFinalizeAttempt(row.attemptId);
      onNotice(`Finalized submission for ${row.studentName}.`, 'success');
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
      responses: mergedResponses,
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
      {!readOnly && (
        <div className="grading-prompts-bar">
          <div className="grading-prompts-head">
            <div className="grading-prompts-select-group">
              <label htmlFor="saved-prompt-select">Examiner preset / prompt</label>
              <select
                id="saved-prompt-select"
                value={selectedPromptId}
                onChange={(e) => {
                  const id = e.target.value;
                  setSelectedPromptId(id);
                  const builtIn = BUILT_IN_GRADING_PRESETS.find((p) => p.id === id);
                  if (builtIn) {
                    setCustomPromptText(builtIn.prompt_text);
                    if (builtIn.strictness) setStrictness(builtIn.strictness);
                    if (builtIn.board && builtIn.board !== 'Universal') setCurriculumBoard(builtIn.board);
                    return;
                  }
                  const found = savedPrompts.find((p) => p.id === id);
                  if (found) setCustomPromptText(found.prompt_text);
                }}
              >
                <option value="">Default examiner markscheme</option>
                <optgroup label="Built-in Board Examiner Modes">
                  {BUILT_IN_GRADING_PRESETS.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.title}
                    </option>
                  ))}
                </optgroup>
                {savedPrompts.length > 0 && (
                  <optgroup label="Your Saved Prompts">
                    {savedPrompts.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.title}
                      </option>
                    ))}
                  </optgroup>
                )}
              </select>
              {selectedPromptId && !BUILT_IN_GRADING_PRESETS.some((p) => p.id === selectedPromptId) && (
                <button
                  type="button"
                  className="icon-button danger-ink"
                  onClick={handleDeletePrompt}
                  disabled={promptBusy}
                  title="Delete selected prompt"
                  aria-label="Delete selected grading prompt"
                >
                  <Trash2 size={14} />
                </button>
              )}
              <select
                aria-label="Curriculum Board"
                value={curriculumBoard}
                onChange={(e) => setCurriculumBoard(e.target.value as CurriculumBoard)}
              >
                {CURRICULUM_BOARDS.map((b) => (
                  <option key={b} value={b}>
                    {b === 'IB'
                      ? 'IB (MYP / DP)'
                      : b === 'Cambridge'
                        ? 'Cambridge (IGCSE / A-Level)'
                        : b === 'CBSE'
                          ? 'CBSE (Class 10 / 12)'
                          : 'Universal Exam Board'}
                  </option>
                ))}
              </select>
              <select
                aria-label="Grading strictness"
                value={strictness}
                onChange={(e) => setStrictness(e.target.value as 'ultra_strict' | 'brutal_ib' | 'balanced')}
              >
                <option value="ultra_strict">100% Zero-Mercy Chief Examiner</option>
                <option value="brutal_ib">Brutal IB Chief Examiner</option>
                <option value="balanced">Standard Marker</option>
              </select>
            </div>
            <div className="grading-prompts-actions">
              <Button
                type="button"
                variant="secondary"
                disabled={!customPromptText.trim()}
                onClick={() => setShowSavePromptBox((open) => !open)}
              >
                <BookmarkPlus size={14} /> Save prompt
              </Button>
            </div>
          </div>
          <textarea
            rows={2}
            value={customPromptText}
            onChange={(e) => setCustomPromptText(e.target.value)}
            placeholder="Optional AI grading instruction applied to whole-paper, bulk & single-question grading (e.g. 'Audit IB command terms strictly; award top band only with explicit counter-arguments and evidence')."
            aria-label="Custom AI grading prompt"
          />
          {showSavePromptBox && (
            <form className="save-prompt-inline" onSubmit={handleSavePrompt}>
              <input
                value={savePromptTitle}
                onChange={(e) => setSavePromptTitle(e.target.value)}
                placeholder="Prompt name (e.g. MYP Criterion B Strict)"
                aria-label="Prompt name"
                required
              />
              <Button type="submit" disabled={promptBusy || !savePromptTitle.trim()}>
                {promptBusy ? 'Saving…' : 'Save to library'}
              </Button>
              <Button type="button" variant="quiet" onClick={() => setShowSavePromptBox(false)}>
                Cancel
              </Button>
            </form>
          )}
        </div>
      )}

      <div className="export-toolbar">
        <div className="matrix-toolbar-left">
          {!readOnly && (
            <span className={`matrix-autosave-status ${autoSaveState}`} role="status" aria-live="polite">
              <CheckCircle2 size={14} />
              {bulkProgress
                ? `Bulk grading ${bulkProgress.current} of ${bulkProgress.total}: ${bulkProgress.studentName}…`
                : autoSaveState === 'saving'
                  ? 'Saving cell grades…'
                  : autoSaveState === 'error'
                    ? 'Save issue — check cell error'
                    : 'Auto-save enabled · edits save automatically'}
            </span>
          )}
          {!hideExport && (
            <label className="checkline">
              <input type="checkbox" checked={withMarks} onChange={(e) => setWithMarks(e.target.checked)} />
              Include marks &amp; feedback in CSV
            </label>
          )}
        </div>
        <div className="matrix-export-actions">
          {!readOnly && (
            <>
              {selectedAttemptIds.length > 0 && (
                <Button
                  type="button"
                  variant="primary"
                  disabled={Boolean(bulkProgress) || Boolean(wholePaperBusyId)}
                  onClick={() =>
                    bulkGradeRows(matrix.rows.filter((r) => selectedAttemptIds.includes(r.attemptId)))
                  }
                >
                  <Sparkles size={14} /> Bulk grade selected ({selectedAttemptIds.length})
                </Button>
              )}
              {matrix.rows.some((r) => r.status === 'submitted') && (
                <Button
                  type="button"
                  variant="secondary"
                  disabled={Boolean(bulkProgress) || Boolean(wholePaperBusyId)}
                  onClick={() => bulkGradeRows(matrix.rows.filter((r) => r.status === 'submitted'))}
                  title="Grade all submitted papers sequentially using your active IB prompt & calibration exemplars"
                >
                  <Sparkles size={14} /> Bulk grade all submitted ({matrix.rows.filter((r) => r.status === 'submitted').length})
                </Button>
              )}
            </>
          )}
          {!hideExport && (
            <>
              <Button type="button" variant="secondary" onClick={() => exportCsv()}>
                <Download size={15} /> Export CSV
              </Button>
              <Button type="button" variant="secondary" onClick={exportJson}>
                <FileJson size={15} /> Export JSON
              </Button>
            </>
          )}
        </div>
      </div>

      <div className="matrix-scroll" role="region" aria-label="Question by question grading matrix">
        <table className="grading-matrix-table">
          <thead>
            <tr>
              {!readOnly && (
                <th className="matrix-select-col">
                  <input
                    type="checkbox"
                    checked={
                      matrix.rows.some((r) => r.status === 'submitted') &&
                      matrix.rows
                        .filter((r) => r.status === 'submitted')
                        .every((r) => selectedAttemptIds.includes(r.attemptId))
                    }
                    onChange={toggleSelectAllSubmitted}
                    title="Select all submitted scripts for bulk grading"
                    aria-label="Select all submitted scripts for bulk grading"
                  />
                </th>
              )}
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
              {(!hideRowControls || !readOnly) && <th>Controls</th>}
            </tr>
          </thead>
          <tbody>
            {matrix.rows.map((row) => {
              const attemptObj = attempts.find((a) => a.id === row.attemptId);
              const lifecycle = computeAttemptLifecycleState({ status: row.status, ends_at: row.endsAt });
              const rowSelected = selectedAttemptIds.includes(row.attemptId);
              return (
                <tr key={row.attemptId} className={rowSelected ? 'matrix-row-selected' : ''}>
                  {!readOnly && (
                    <td className="matrix-select-col">
                      <input
                        type="checkbox"
                        checked={rowSelected}
                        onChange={() => toggleRowSelect(row.attemptId)}
                        aria-label={`Select ${row.studentName} for bulk grading`}
                      />
                    </td>
                  )}
                  <td className="matrix-sticky-col">
                    <div className="matrix-student-cell">
                      <div className="avatar small-avatar">{initials(row.studentName)}</div>
                      <div>
                        <strong>{row.studentName}</strong>
                        <span>
                          {row.submittedAt
                            ? new Date(row.submittedAt).toLocaleDateString()
                            : lifecycle === 'time_up'
                              ? 'Time up (frozen)'
                              : 'In progress'}
                          {row.extraTimeMinutes > 0 ? ` · +${row.extraTimeMinutes}m` : ''}
                        </span>
                      </div>
                    </div>
                  </td>
                  <td>
                    <span className={'status-label ' + lifecycle}>
                      {lifecycle === 'submitted' ? (
                        <CheckCircle2 size={13} />
                      ) : lifecycle === 'time_up' ? (
                        <Lock size={13} />
                      ) : (
                        <Clock3 size={13} />
                      )}
                      {lifecycle === 'submitted'
                        ? 'Submitted'
                        : lifecycle === 'time_up'
                          ? 'Frozen'
                          : 'Live'}
                    </span>
                  </td>
                  <td>
                    <div className="matrix-total-box">
                      <strong>
                        {row.totalAwarded} / {row.maxMarks}
                      </strong>
                      <small>
                        {row.maxMarks > 0 ? `${row.percent}%` : '—'}
                        {assessment?.weight_percent != null && Number(assessment.weight_percent) !== 100 && row.maxMarks > 0
                          ? ` · wtd ${
                              computeWeightedPaperScore({
                                awarded: row.totalAwarded,
                                max: row.maxMarks,
                                weightPercent: Number(assessment.weight_percent),
                              }).weightedContribution
                            }/${Number(assessment.weight_percent)}%`
                          : ''}
                      </small>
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
                          <div className={`matrix-cell-card ${cell.status} ${isSelected ? 'selected' : ''}`}>
                            {!readOnly ? (
                              <div className="matrix-cell-score-line">
                                <input
                                  type="number"
                                  className="matrix-cell-input"
                                  min={0}
                                  max={cell.maxMarks}
                                  step={0.5}
                                  value={cell.marksAwarded ?? ''}
                                  placeholder="—"
                                  aria-label={`Marks for Q${cell.label} (${row.studentName})`}
                                  onClick={(e) => e.stopPropagation()}
                                  onChange={(e) => {
                                    const raw = e.target.value;
                                    const numeric =
                                      raw === ''
                                        ? null
                                        : Math.max(0, Math.min(cell.maxMarks, Number(raw)));
                                    const qObj = matrix.questions.find((q) => q.id === cell.questionId);
                                    const linked = Array.isArray(qObj?.criteria) ? qObj.criteria : [];
                                    let nextCriterionMarks = { ...(cell.criterionMarks || {}) };
                                    if (linked.length === 1) {
                                      const c = linked[0];
                                      nextCriterionMarks = {
                                        ...nextCriterionMarks,
                                        [c.criterion_id]:
                                          numeric == null
                                            ? 0
                                            : Math.min(Number(c.max_marks || cell.maxMarks), numeric),
                                      };
                                    } else if (linked.length > 1 && numeric != null) {
                                      const totalCritMax =
                                        linked.reduce((acc: number, c: any) => acc + Number(c.max_marks || 0), 0) ||
                                        cell.maxMarks ||
                                        1;
                                      let remaining = numeric;
                                      linked.forEach((c: any, idx: number) => {
                                        const cMax = Number(c.max_marks || 0);
                                        if (idx === linked.length - 1) {
                                          nextCriterionMarks[c.criterion_id] = Math.max(
                                            0,
                                            Math.min(cMax, Math.round(remaining * 2) / 2),
                                          );
                                        } else {
                                          const share = Math.max(
                                            0,
                                            Math.min(
                                              cMax,
                                              Math.round(((numeric * cMax) / totalCritMax) * 2) / 2,
                                            ),
                                          );
                                          nextCriterionMarks[c.criterion_id] = share;
                                          remaining = Math.max(0, remaining - share);
                                        }
                                      });
                                    }
                                    updateCellDraft(row.attemptId, cell.questionId, cell, {
                                      marks_awarded: numeric,
                                      criterion_marks: nextCriterionMarks,
                                    });
                                  }}
                                  onBlur={() => {
                                    const key = `${row.attemptId}:${cell.questionId}`;
                                    if (pendingTimersRef.current[key]) {
                                      saveCellNow(row.attemptId, cell.questionId);
                                    }
                                  }}
                                />
                                <small>/{cell.maxMarks}</small>
                              </div>
                            ) : (
                              <div className="matrix-cell-score-line">
                                <strong>{cell.marksAwarded != null ? `${cell.marksAwarded}` : '—'}</strong>
                                <small>/{cell.maxMarks}</small>
                              </div>
                            )}
                            <button
                              type="button"
                              className="matrix-cell-open"
                              onClick={() => openInspector(row, cell)}
                              aria-label={`Inspect Q${cell.label} for ${row.studentName}`}
                            >
                              <span>
                                {cell.status === 'graded'
                                  ? 'Graded'
                                  : cell.status === 'answered'
                                    ? 'Saved'
                                    : 'Blank'}
                              </span>
                              {(cell.peerReviewCount || 0) > 0 && (
                                <span className="matrix-peer-count" title="Peer reviews">
                                  · {cell.peerReviewCount}p
                                </span>
                              )}
                            </button>
                          </div>
                        )}
                      </td>
                    );
                  })}
                  {(!hideRowControls || !readOnly) && (
                    <td>
                      <div className="matrix-row-actions">
                        {!readOnly && (
                          <Button
                            type="button"
                            variant="secondary"
                            disabled={Boolean(wholePaperBusyId)}
                            onClick={() => gradeWholePaperWithGemini(row)}
                            title="Use Gemini to grade all questions for this student automatically"
                          >
                            <Sparkles size={13} />
                            {wholePaperBusyId === row.attemptId ? 'Grading…' : 'Gemini grade paper'}
                          </Button>
                        )}
                        {!hideRowControls && row.status === 'in_progress' && (
                          <div className="add-time-control">
                            <select
                              value={extraMinutesMap[row.attemptId] || 10}
                              onChange={(e) =>
                                setExtraMinutesMap((prev) => ({
                                  ...prev,
                                  [row.attemptId]: Number(e.target.value),
                                }))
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
                            {lifecycle === 'time_up' && (
                              <Button type="button" variant="quiet" onClick={() => handleForceFinalize(row)}>
                                Finalize
                              </Button>
                            )}
                          </div>
                        )}
                        {!hideRowControls && row.status === 'submitted' && (
                          <>
                            {attemptObj && onOpenFullPaper && (
                              <Button type="button" variant="secondary" onClick={() => onOpenFullPaper(attemptObj)}>
                                <ClipboardList size={13} /> Paper
                              </Button>
                            )}
                            {!onSaveAttemptGrades && (
                              <Button
                                type="button"
                                variant={row.isPublished ? 'quiet' : 'primary'}
                                onClick={() => handleTogglePublish(row)}
                                title={row.isPublished ? 'Hide results from student' : 'Publish results to student'}
                              >
                                {row.isPublished ? <EyeOff size={13} /> : <Eye size={13} />}
                                {row.isPublished ? 'Published' : 'Publish'}
                              </Button>
                            )}
                          </>
                        )}
                      </div>
                    </td>
                  )}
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
              <h3>
                <MathText text={activeQuestion.prompt} />
              </h3>
            </div>
            <button
              type="button"
              className="icon-button"
              onClick={() => {
                const key = `${activeRow.attemptId}:${activeQuestion.id}`;
                if (pendingTimersRef.current[key]) saveCellNow(activeRow.attemptId, activeQuestion.id);
                setSelectedCell(null);
              }}
              aria-label="Close inspector"
            >
              <X size={16} />
            </button>
          </div>

          {localError && <Notice onClose={() => setLocalError('')}>{localError}</Notice>}

          {activeQuestion.source && (
            <div className="source-block">
              <span>SOURCE</span>
              <MathText text={activeQuestion.source} />
            </div>
          )}
          {activeQuestion.image_data_url && (
            <div className="question-media-preview">
              <img src={activeQuestion.image_data_url} alt={`Diagram for Q${activeCell.label}`} />
            </div>
          )}

          <div className="student-answer">
            <span>STUDENT RESPONSE</span>
            <MathText as="p" text={answerText(activeCell.answer)} />
          </div>

          {activePeerReviews.length > 0 && (
            <div className="peer-reviews-inspector">
              <div className="eyebrow">
                <MessageSquare size={12} /> CLASSMATE PEER REVIEWS ({activePeerReviews.length})
              </div>
              <div className="peer-review-cards">
                {activePeerReviews.map((pr: any, idx: number) => (
                  <article key={pr.id || idx} className="peer-review-card">
                    <div>
                      <strong>{pr.reviewer_name || `Peer Reviewer ${idx + 1}`}</strong>
                      <span>
                        {pr.marks_awarded} / {activeQuestion.marks} marks
                      </span>
                    </div>
                    {pr.feedback && <MathText as="p" text={pr.feedback} />}
                  </article>
                ))}
              </div>
            </div>
          )}

          {!readOnly && (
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
                        value={activeCell.criterionMarks?.[crit.criterion_id] ?? 0}
                        onChange={(e) =>
                          handleCriterionChange(crit.criterion_id, crit.max_marks, Number(e.target.value))
                        }
                        onBlur={() => saveCellNow(activeRow.attemptId, activeQuestion.id)}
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
                    value={activeCell.marksAwarded ?? 0}
                    onChange={(e) =>
                      updateCellDraft(activeRow.attemptId, activeQuestion.id, activeCell, {
                        marks_awarded: Math.max(
                          0,
                          Math.min(Number(activeQuestion.marks || 0), Number(e.target.value || 0)),
                        ),
                      })
                    }
                    onBlur={() => saveCellNow(activeRow.attemptId, activeQuestion.id)}
                  />
                </Field>
              )}

              <Field label={onSaveAttemptGrades ? 'Your peer feedback' : 'Teacher feedback (visible after publish)'}>
                <textarea
                  rows={3}
                  value={activeCell.feedback || ''}
                  onChange={(e) =>
                    updateCellDraft(activeRow.attemptId, activeQuestion.id, activeCell, {
                      feedback: e.target.value,
                    })
                  }
                  onBlur={() => saveCellNow(activeRow.attemptId, activeQuestion.id)}
                  placeholder="Write natural, specific feedback referencing the student's response…"
                />
              </Field>
            </div>
          )}

          {!readOnly && aiSuggestion && (
            <div className="grader-ai-box">
              <strong>Strict Examiner Draft</strong>
              <MathText as="p" text={aiSuggestion.feedback} />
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

          {!readOnly && (
            <div className="matrix-inspector-footer">
              <Button type="button" variant="secondary" disabled={aiBusy} onClick={draftAiFeedback}>
                <Sparkles size={14} />
                {aiBusy ? 'Drafting…' : 'Draft natural feedback with Gemini'}
              </Button>
              <span className={`matrix-autosave-status ${autoSaveState}`}>
                <CheckCircle2 size={14} />
                {autoSaveState === 'saving' ? 'Saving automatically…' : 'Changes auto-saved'}
              </span>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
