import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BookmarkPlus,
  CheckCircle2,
  ClipboardList,
  Clock3,
  Coins,
  Download,
  Eye,
  EyeOff,
  FileDown,
  FileJson,
  Hourglass,
  Lock,
  MessageSquare,
  Pause,
  Play,
  Send,
  Sparkles,
  Square,
  Trash2,
  Unlock,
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
  computeConfidenceBettingOutcome,
  computeWeightedPaperScore,
  gradeObjectiveResponse,
  normalizeQuestionTelemetry,
  resolveDefaultGradingPresetId,
  MatrixCell,
  MatrixRow,
} from '../lib/paperUtils';
import { sumMarks } from '../lib/grading/exactMarks';
import { getAuthHeaders } from '../lib/authHeaders';
import { initials, messageOf } from '../lib/storageUtils';
import { AdvancedAnalyticsPanels } from './AdvancedAnalyticsPanels';
import { ModerationPanel, ratingsFromGradingData } from './ModerationPanel';
import { AssessmentPdfExportModal } from './AssessmentPdfExportModal';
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
  onPublishPeerAttempt,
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
      audit_overrides?: Record<string, any>;
      feedback: string;
    }>,
  ) => Promise<any>;
  onPublishPeerAttempt?: (attemptId: string, publish: boolean) => Promise<any>;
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
  const [peerPublishBusyId, setPeerPublishBusyId] = useState('');
  const [bulkProgress, setBulkProgress] = useState<{ current: number; total: number; studentName: string } | null>(null);
  const [bulkBanner, setBulkBanner] = useState<{ graded: number; flagged: number; scripts: number } | null>(null);
  const [flaggedAttemptIds, setFlaggedAttemptIds] = useState<string[]>([]);
  const [selectedAttemptIds, setSelectedAttemptIds] = useState<string[]>([]);
  const [aiSuggestion, setAiSuggestion] = useState<any>(null);
  const [teacherContextNote, setTeacherContextNote] = useState('');
  const [localError, setLocalError] = useState('');
  const [pdfModalOpen, setPdfModalOpen] = useState(false);

  // Embedded Multi-Board & Level Strictness Examiner (works automatically with zero forced save-to-library)
  const [savedPrompts, setSavedPrompts] = useState<SavedGradingPrompt[]>([]);
  const initialBoard: CurriculumBoard = (() => {
    const prog = String(assessment?.ib_programme || '');
    if (/cambridge|igcse|a-level|o-level/i.test(prog)) return 'Cambridge';
    if (/cbse|ncert/i.test(prog)) return 'CBSE';
    return 'IB';
  })();
  const initialPresetId = resolveDefaultGradingPresetId(
    assessment?.ib_programme || '',
    assessment?.subject_name || assessment?.subject_label || assessment?.title || '',
    initialBoard,
  );
  const initialPreset = BUILT_IN_GRADING_PRESETS.find((p) => p.id === initialPresetId) || BUILT_IN_GRADING_PRESETS[0];

  const [selectedPromptId, setSelectedPromptId] = useState(initialPreset.id);
  const [customPromptText, setCustomPromptText] = useState(initialPreset.prompt_text);
  const [curriculumBoard, setCurriculumBoard] = useState<CurriculumBoard>(initialBoard);
  const [strictness, setStrictness] = useState<'ultra_strict' | 'brutal_ib' | 'balanced'>(
    initialPreset.strictness || 'ultra_strict',
  );
  const [verifyBoardUpdates, setVerifyBoardUpdates] = useState(false);
  const [savePromptTitle, setSavePromptTitle] = useState('');
  const [showSavePromptBox, setShowSavePromptBox] = useState(false);
  const [promptBusy, setPromptBusy] = useState(false);

  const latestDraftsRef = useRef<Record<string, CellDraft>>({});
  const pendingTimersRef = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const inflightCountRef = useRef(0);
  const bulkCancelRef = useRef(false);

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

    const nextBoard: CurriculumBoard = /cambridge|igcse|a-level|o-level/i.test(String(assessment?.ib_programme || ''))
      ? 'Cambridge'
      : /cbse|ncert/i.test(String(assessment?.ib_programme || ''))
        ? 'CBSE'
        : 'IB';
    const nextPresetId = resolveDefaultGradingPresetId(
      assessment?.ib_programme || '',
      assessment?.subject_name || assessment?.subject_label || assessment?.title || '',
      nextBoard,
    );
    const nextPreset = BUILT_IN_GRADING_PRESETS.find((p) => p.id === nextPresetId) || BUILT_IN_GRADING_PRESETS[0];
    setCurriculumBoard(nextBoard);
    setSelectedPromptId(nextPreset.id);
    setCustomPromptText(nextPreset.prompt_text);
    setStrictness(nextPreset.strictness || 'ultra_strict');
  }, [assessment?.id, assessment?.ib_programme, assessment?.subject_name, assessment?.subject_label, assessment?.title]);

  useEffect(() => {
    return () => {
      bulkCancelRef.current = true;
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
      const criterionValues = draft.criterion_marks ? Object.values(draft.criterion_marks) : [];
      const proposedMarks = criterionValues.length ? sumMarks(criterionValues) : Number(draft.marks_awarded || 0);
      const clampedMarks =
        draft.marks_awarded == null && !criterionValues.length
          ? 0
          : Math.max(0, Math.min(maxMarks, proposedMarks));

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
            audit_overrides:
              draft.criterion_marks && Object.keys(draft.criterion_marks).length
                ? Object.fromEntries(
                    Object.entries(draft.criterion_marks).map(([criterionId, awarded]) => [
                      criterionId,
                      {
                        awarded: Number(awarded) || 0,
                        justification: `Teacher override: ${criterionId} set to ${Number(awarded) || 0}.`,
                        overriddenBy: 'teacher',
                        atMs: Date.now(),
                      },
                    ]),
                  )
                : undefined,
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
        custom_prompt: [
          customPromptText.trim(),
          teacherContextNote.trim()
            ? `Natural language teacher context for this specific student response: ${teacherContextNote.trim()}`
            : '',
        ]
          .filter(Boolean)
          .join('\n\n'),
        strictness,
        board: curriculumBoard,
        verify_board_updates: verifyBoardUpdates,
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

  const sleepMs = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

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

    if (!silentReload) setWholePaperBusyId(row.attemptId);
    setLocalError('');
    setAutoSaveState('saving');
    try {
      const payloadToSave: Array<{
        question_id: string;
        marks_awarded: number;
        criterion_marks: Record<string, number>;
        feedback: string;
      }> = [];
      const nextDraftPatch: Record<string, CellDraft> = {};
      const aiItems: any[] = [];

      // Deterministic objective pre-grading first (0 AI latency & instant 100% accuracy for MCQ/numeric/T-F)
      for (const q of assignedQuestions) {
        const cell = row.cells.find((c) => c.questionId === q.id);
        const maxQ = Number(q.marks || 0);
        const linked = Array.isArray(q.criteria) ? q.criteria : [];
        const objRes = gradeObjectiveResponse({
          questionType: q.question_type,
          answerKey: q.answer_key,
          answer: cell?.answer,
          maxMarks: maxQ,
        });

        if (objRes.autoGraded && objRes.marksAwarded !== null) {
          const critMarks: Record<string, number> = {};
          if (linked.length === 1) {
            critMarks[linked[0].criterion_id] = Math.min(Number(linked[0].max_marks || maxQ), objRes.marksAwarded);
          }
          const fb = objRes.isCorrect
            ? `Matched official answer key (${objRes.marksAwarded}/${maxQ}).`
            : `Incorrect objective response against official key "${q.answer_key}" (0/${maxQ}).`;
          payloadToSave.push({
            question_id: q.id,
            marks_awarded: objRes.marksAwarded,
            criterion_marks: critMarks,
            feedback: fb,
          });
          nextDraftPatch[`${row.attemptId}:${q.id}`] = {
            marks_awarded: objRes.marksAwarded,
            criterion_marks: critMarks,
            feedback: fb,
          };
        } else {
          const linkedCriteria = linked.map((link: any) => {
            const match = criteria.find((c) => c.id === link.criterion_id);
            return {
              criterion_id: link.criterion_id,
              name: match?.name || 'Criterion',
              max_marks: Number(link.max_marks || 0),
            };
          });
          aiItems.push({
            question_id: q.id,
            label: q.label || '',
            question_type: q.question_type || '',
            prompt: q.prompt,
            source: q.source || '',
            stimulus_text: (q as any).stimulus_text || '',
            media_caption: q.media_caption || '',
            youtube_url: q.youtube_url || '',
            marks: maxQ,
            options: q.options,
            correct_option: q.correct_option,
            answer_key: q.answer_key || '',
            criteria: linkedCriteria,
            student_answer: answerText(cell?.answer),
          });
        }
      }

      if (aiItems.length > 0) {
        let data: any = null;
        let lastErr: any = null;
        for (let attempt = 0; attempt < 3; attempt += 1) {
          try {
            data = await invokeLearningAI(workspace.rawSb, {
              task: 'grade_whole_paper',
              paper_title: assessment?.title || '',
              subject: assessment?.subject_name || assessment?.subject_label || '',
              student_name: row.studentName,
              custom_prompt: customPromptText.trim(),
              strictness,
              board: curriculumBoard,
              verify_board_updates: verifyBoardUpdates,
              ib_programme: assessment?.ib_programme || '',
              school_profile: schoolProfile || assessment?.school_profile || '',
              items: aiItems,
            });
            lastErr = null;
            break;
          } catch (err: any) {
            lastErr = err;
            const msg = String(err?.message || '').toLowerCase();
            if (attempt < 2 && (msg.includes('429') || msg.includes('503') || msg.includes('rate') || msg.includes('busy'))) {
              await sleepMs(1000 * Math.pow(2, attempt));
              continue;
            }
            throw err;
          }
        }
        if (lastErr) throw lastErr;

        const aiGrades = Array.isArray(data?.grades) ? data.grades : [];
        for (const item of aiItems) {
          const q = assignedQuestions.find((aq) => aq.id === item.question_id);
          if (!q) continue;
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
            awarded = sumMarks(Object.values(critMarks));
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
          `Marked ${payloadToSave.length} questions for ${row.studentName}${aiItems.length === 0 ? ' (objective fast-path)' : ''} and saved all cells.`,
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
      if (!silentReload) setWholePaperBusyId('');
    }
  };

  const legacyBulkGradeRows = async (targetRows: MatrixRow[]) => {
    if (readOnly || bulkProgress || wholePaperBusyId || !targetRows.length) return;
    bulkCancelRef.current = false;
    const total = targetRows.length;
    const concurrency = total >= 6 ? 3 : 2;
    let cursor = 0;
    let completed = 0;
    let succeeded = 0;

    setBulkProgress({ current: 0, total, studentName: targetRows[0].studentName });

    const worker = async () => {
      while (!bulkCancelRef.current) {
        const idx = cursor;
        cursor += 1;
        if (idx >= total) break;
        const row = targetRows[idx];
        const ok = await gradeWholePaperWithGemini(row, true);
        if (ok) succeeded += 1;
        completed += 1;
        setBulkProgress({
          current: completed,
          total,
          studentName: row.studentName,
        });
      }
    };

    await Promise.all(Array.from({ length: Math.min(concurrency, total) }, () => worker()));

    const wasCancelled = bulkCancelRef.current;
    bulkCancelRef.current = false;
    setBulkProgress(null);
    setSelectedAttemptIds([]);
    await onReload();
    onNotice(
      wasCancelled
        ? `Stopped bulk grading early after saving ${succeeded} of ${completed} processed scripts.`
        : `Bulk graded ${succeeded} of ${total} student scripts and auto-saved every cell.`,
      succeeded > 0 ? 'success' : 'error',
    );
  };

  /**
   * Calibrated two-pass grading, one question across every script at a time.
   *
   * The server locks a few reference answers first and then grades the rest
   * against them, so the same answer cannot drift between two students. If the
   * endpoint is unavailable the caller falls back to the per-script loop.
   */
  const calibratedBulkGradeRows = async (targetRows: MatrixRow[]): Promise<boolean> => {
    const gradableQuestions = matrix.questions.filter((question) =>
      targetRows.some((row) => {
        const cell = row.cells.find((entry) => entry.questionId === question.id);
        return cell && cell.status !== 'not_assigned' && answerText(cell.answer).trim().length > 0;
      }),
    );
    if (!gradableQuestions.length) return false;

    const auth = await getAuthHeaders();
    const byAttempt = new Map<
      string,
      Array<{ question_id: string; marks_awarded: number; criterion_marks: Record<string, number>; feedback: string }>
    >();
    const flagged = new Set<string>();
    let graded = 0;

    for (let questionIndex = 0; questionIndex < gradableQuestions.length; questionIndex += 1) {
      if (bulkCancelRef.current) break;
      const question = gradableQuestions[questionIndex];
      const submissions: Array<{ submission_id: string; text: string; max_marks: number; row: MatrixRow }> = [];
      for (const row of targetRows) {
        const cell = row.cells.find((entry) => entry.questionId === question.id);
        if (!cell || cell.status === 'not_assigned') continue;
        const text = answerText(cell.answer);
        if (!text.trim()) continue;
        submissions.push({
          submission_id: `${row.attemptId}::${question.id}`,
          text,
          max_marks: Number(question.marks) || 0,
          row,
        });
      }
      if (!submissions.length) {
        setBulkProgress({ current: questionIndex + 1, total: gradableQuestions.length, studentName: question.label || `Question ${questionIndex + 1}` });
        continue;
      }
      const response = await fetch('/api/ai/bulk-grade-calibrated', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...auth },
        body: JSON.stringify({
          question: {
            prompt: question.prompt,
            rubric: question.answer_key || '',
            marks: Number(question.marks) || 0,
          },
          submissions: submissions.map((entry) => ({
            submission_id: entry.submission_id,
            text: entry.text,
            max_marks: entry.max_marks,
          })),
          options: { concurrency: 3, batchSize: 8 },
        }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data?.ok) {
        throw new Error(String(data?.error || 'Calibrated grading is unavailable right now.'));
      }
      const grades = Array.isArray(data.grades) ? data.grades : [];
      const flaggedIds = new Set<string>((Array.isArray(data.flaggedForReaudit) ? data.flaggedForReaudit : []).map(String));
      for (const grade of grades) {
        const match = submissions.find((entry) => entry.submission_id === grade.submissionId);
        if (!match) continue;
        const maxMarks = Number(question.marks) || 0;
        const awarded = Math.max(0, Math.min(maxMarks, Number(grade.score) || 0));
        const linked = Array.isArray(question.criteria) ? question.criteria : [];
        const criterionMarks: Record<string, number> = {};
        if (linked.length === 1) {
          criterionMarks[linked[0].criterion_id] = Math.min(Number(linked[0].max_marks || maxMarks), awarded);
        }
        const feedback = String(
          grade.justification || 'Marked against the locked reference answers for this paper.',
        ).slice(0, 800);
        const list = byAttempt.get(match.row.attemptId) || [];
        list.push({ question_id: question.id, marks_awarded: awarded, criterion_marks: criterionMarks, feedback });
        byAttempt.set(match.row.attemptId, list);
        graded += 1;
        if (flaggedIds.has(match.submission_id)) flagged.add(match.row.attemptId);
      }
      setBulkProgress({
        current: questionIndex + 1,
        total: gradableQuestions.length,
        studentName: question.label || `Question ${questionIndex + 1}`,
      });
    }

    const persistFn = onSaveAttemptGrades || workspace.saveGrades.bind(workspace);
    for (const [attemptId, grades] of byAttempt) {
      if (grades.length) await persistFn(attemptId, grades);
    }
    if (graded > 0) {
      setBulkBanner({ graded, flagged: flagged.size, scripts: targetRows.length });
      setFlaggedAttemptIds([...flagged]);
    }
    return graded > 0;
  };

  const bulkGradeRows = async (targetRows: MatrixRow[]) => {
    if (readOnly || bulkProgress || wholePaperBusyId || !targetRows.length) return;
    bulkCancelRef.current = false;
    setBulkBanner(null);
    setFlaggedAttemptIds([]);
    setBulkProgress({ current: 0, total: targetRows.length, studentName: targetRows[0].studentName });
    try {
      const calibrated = await calibratedBulkGradeRows(targetRows);
      if (calibrated) {
        setBulkProgress(null);
        setSelectedAttemptIds([]);
        await onReload();
        onNotice('Graded every response against the same reference answers and saved all cells.', 'success');
        return;
      }
    } catch (error) {
      setLocalError(messageOf(error));
    }
    setBulkProgress(null);
    await legacyBulkGradeRows(targetRows);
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
        patch.marks_awarded = sumMarks(
          questionCriteria.map((c: any) => Number(nextCrit[c.criterion_id] || 0)),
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
      onNotice(`Force-submitted script for ${row.studentName}.`, 'success');
      await onReload();
    } catch (err) {
      onNotice(messageOf(err), 'error');
    }
  };

  const handleTogglePause = async (row: MatrixRow, paused: boolean) => {
    try {
      await workspace.pauseAttempt(row.attemptId, paused);
      onNotice(paused ? `Paused ${row.studentName}'s timer.` : `Resumed ${row.studentName}'s timer.`, 'success');
      await onReload();
    } catch (err) {
      onNotice(messageOf(err), 'error');
    }
  };

  const [unlockTarget, setUnlockTarget] = useState<MatrixRow | null>(null);
  const [unlockPin, setUnlockPin] = useState('');
  const [unlockReason, setUnlockReason] = useState('');
  const [unlockBusy, setUnlockBusy] = useState(false);

  const handleUnlockAttempt = async (row: MatrixRow, pin = '') => {
    setUnlockBusy(true);
    try {
      await workspace.unlockAttempt(row.attemptId, {
        proctorPin: pin,
        reason: unlockReason.trim(),
      });
      onNotice(`Unlocked exam window for ${row.studentName}.`, 'success');
      setUnlockTarget(null);
      setUnlockPin('');
      setUnlockReason('');
      await onReload();
    } catch (err) {
      onNotice(messageOf(err), 'error');
    } finally {
      setUnlockBusy(false);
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

  const handleTogglePeerPublish = async (row: MatrixRow, publish: boolean) => {
    if (!onPublishPeerAttempt) return;
    setPeerPublishBusyId(row.attemptId);
    try {
      await onPublishPeerAttempt(row.attemptId, publish);
      onNotice(
        publish
          ? `Published peer graded paper for ${row.studentName}.`
          : `Unpublished peer graded paper for ${row.studentName}.`,
        'success',
      );
      await onReload();
    } catch (err) {
      onNotice(messageOf(err), 'error');
    } finally {
      setPeerPublishBusyId('');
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
              <label htmlFor="saved-prompt-select">
                Embedded Examiner Mode ({assessment?.ib_programme || curriculumBoard})
              </label>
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
                <optgroup label="Auto-Calibrated Built-in Examiner Modes">
                  {BUILT_IN_GRADING_PRESETS.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.title}
                    </option>
                  ))}
                </optgroup>
                {savedPrompts.length > 0 && (
                  <optgroup label="Your Saved Overrides">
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
                onChange={(e) => {
                  const nextBoard = e.target.value as CurriculumBoard;
                  setCurriculumBoard(nextBoard);
                  const autoId = resolveDefaultGradingPresetId(
                    assessment?.ib_programme || '',
                    assessment?.subject_name || assessment?.subject_label || '',
                    nextBoard,
                  );
                  const preset = BUILT_IN_GRADING_PRESETS.find((p) => p.id === autoId);
                  if (preset) {
                    setSelectedPromptId(preset.id);
                    setCustomPromptText(preset.prompt_text);
                    if (preset.strictness) setStrictness(preset.strictness);
                  }
                }}
              >
                {CURRICULUM_BOARDS.map((b) => (
                  <option key={b} value={b}>
                    {b === 'IB'
                      ? 'IB (PYP / MYP / DP)'
                      : b === 'Cambridge'
                        ? 'Cambridge (IGCSE / A-Level)'
                        : b === 'CBSE'
                          ? 'CBSE (Class 10 / 12)'
                          : 'Universal / Early Years'}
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
                <option value="balanced">Age-Calibrated Standard Marker</option>
              </select>
            </div>
            <div className="grading-prompts-actions">
              <button
                type="button"
                className="text-button"
                style={{ fontSize: 12 }}
                disabled={!customPromptText.trim()}
                onClick={() => setShowSavePromptBox((open) => !open)}
              >
                <BookmarkPlus size={13} /> Save override
              </button>
            </div>
          </div>
          <textarea
            rows={2}
            value={customPromptText}
            onChange={(e) => setCustomPromptText(e.target.value)}
            placeholder="Active examiner rubric (automatically pre-loaded for this board and grade level — edit anytime, no saving required)."
            aria-label="Active AI examiner instructions"
          />
          <label className="board-verify-row">
            <input
              type="checkbox"
              checked={verifyBoardUpdates}
              onChange={(e) => setVerifyBoardUpdates(e.target.checked)}
            />
            <span>Verify live 2025–2026 board syllabus updates &amp; examiner report traps via Google Search</span>
          </label>
          {showSavePromptBox && (
            <form className="save-prompt-inline" onSubmit={handleSavePrompt}>
              <input
                value={savePromptTitle}
                onChange={(e) => setSavePromptTitle(e.target.value)}
                placeholder="Override name (e.g. DP HL Paper 2 Strict)"
                aria-label="Prompt override name"
                required
              />
              <Button type="submit" disabled={promptBusy || !savePromptTitle.trim()}>
                {promptBusy ? 'Saving…' : 'Save'}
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
                ? `Bulk grading ${bulkProgress.current}/${bulkProgress.total} scripts (${bulkProgress.studentName})…`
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
          {!readOnly && bulkProgress && (
            <Button
              type="button"
              variant="danger"
              onClick={() => {
                bulkCancelRef.current = true;
              }}
            >
              <Square size={13} /> Stop bulk run
            </Button>
          )}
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
                  title="Marks every script against the same locked reference answers, then flags anything unusual for a quick look"
                >
                  <Sparkles size={14} /> Grade all ({matrix.rows.filter((r) => r.status === 'submitted').length})
                </Button>
              )}
            </>
          )}
          {!hideExport && (
            <>
              <Button type="button" variant="secondary" onClick={() => setPdfModalOpen(true)}>
                <FileDown size={15} /> Export PDF
              </Button>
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

      {bulkBanner && (
        <div className="bulk-grade-banner" role="status">
          <CheckCircle2 size={16} />
          <span>
            Graded all {bulkBanner.graded} answers across {bulkBanner.scripts} scripts
            {bulkBanner.flagged
              ? ` · ${bulkBanner.flagged} answer${bulkBanner.flagged === 1 ? '' : 's'} flagged for a quick look`
              : ' · nothing flagged'}
            .
          </span>
          {bulkBanner.flagged > 0 && (
            <Button type="button" variant="quiet" onClick={() => setSelectedAttemptIds(flaggedAttemptIds)}>
              Select flagged
            </Button>
          )}
          <button type="button" className="text-button" onClick={() => setBulkBanner(null)} aria-label="Dismiss grading summary">
            Dismiss
          </button>
        </div>
      )}

      {!readOnly && (
        <ModerationPanel
          assessmentId={String(assessment?.id || '')}
          ratings={ratingsFromGradingData({ attempts, responses, peerReviews, questions })}
          onApplyMarks={(adjustments) => {
            setDraftMap((current) => {
              const next = { ...current };
              for (const adjustment of adjustments) {
                const separator = adjustment.scriptId.indexOf(':');
                if (separator <= 0) continue;
                const attemptId = adjustment.scriptId.slice(0, separator);
                const questionId = adjustment.scriptId.slice(separator + 1);
                const key = `${attemptId}:${questionId}`;
                const existing = next[key] ?? { marks_awarded: null, criterion_marks: {}, feedback: '' };
                next[key] = { ...existing, marks_awarded: adjustment.mark };
              }
              return next;
            });
          }}
        />
      )}

      {(() => {
        const flaggedAttempts = (attempts || []).filter(
          (a) => a.status !== 'submitted' && (Number(a.focus_loss_count || 0) > 0 || Boolean(a.proctor_locked)),
        );
        if (!flaggedAttempts.length || readOnly) return null;
        return (
          <div className="live-focus-alert-banner" role="alert">
            <div className="live-focus-alert-head">
              <AlertTriangle size={18} />
              <div>
                <strong>
                  LIVE PROCTOR ALERT · {flaggedAttempts.length} active student
                  {flaggedAttempts.length === 1 ? ' has' : 's have'} focus exits or window lock
                </strong>
                <span>
                  {flaggedAttempts
                    .map(
                      (a) =>
                        `${a.student?.display_name || 'Student'} (${a.focus_loss_count || 0} exit${Number(a.focus_loss_count || 0) === 1 ? '' : 's'}${a.proctor_locked ? ' · LOCKED' : ''})`,
                    )
                    .join(' · ')}
                </span>
              </div>
            </div>
          </div>
        );
      })()}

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
              {(!hideRowControls || !readOnly || Boolean(onPublishPeerAttempt)) && <th>Controls</th>}
            </tr>
          </thead>
          <tbody>
            {matrix.rows.map((row) => {
              const attemptObj = attempts.find((a) => a.id === row.attemptId);
              const lifecycle = computeAttemptLifecycleState(
                attemptObj || { status: row.status, ends_at: row.endsAt },
              );
              const rowSelected = selectedAttemptIds.includes(row.attemptId);
              const rowPeers = (peerReviews || []).filter((p) => p.attempt_id === row.attemptId);
              const isPeerPublished = rowPeers.some((p) => Boolean(p.is_published));
              const hasPeerReviews = rowPeers.length > 0;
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
                            : lifecycle === 'paused'
                              ? 'Paused by teacher'
                              : lifecycle === 'time_up'
                                ? 'Time up (frozen)'
                                : 'In progress'}
                          {row.extraTimeMinutes > 0 ? ` · +${row.extraTimeMinutes}m` : ''}
                        </span>
                        {(() => {
                          const att = attempts.find((a) => a.id === row.attemptId);
                          const fCount = Number(att?.focus_loss_count || 0);
                          const isLocked = Boolean(att?.proctor_locked);
                          const isRevised = Boolean(att?.revised_after_return);
                          const retCount = Number(att?.returned_count || 0);
                          return (
                            <>
                              {(fCount > 0 || isLocked) && (
                                <div className="matrix-focus-alert" title={`${fCount} focus losses / tab switches${isLocked ? ' (Proctor locked)' : ''}`}>
                                  <AlertTriangle size={12} /> {fCount} focus warning{fCount === 1 ? '' : 's'}{isLocked ? ' (Locked)' : ''}
                                </div>
                              )}
                              {isRevised ? (
                                <span className="revised-return-pill">REVISED AFTER RETURN</span>
                              ) : retCount > 0 ? (
                                <span className="returned-count-pill">Returned ×{retCount}</span>
                              ) : null}
                            </>
                          );
                        })()}
                      </div>
                    </div>
                  </td>
                  <td>
                    <span className={'status-label ' + lifecycle}>
                      {lifecycle === 'submitted' ? (
                        <CheckCircle2 size={13} />
                      ) : lifecycle === 'paused' ? (
                        <Hourglass size={13} />
                      ) : lifecycle === 'time_up' ? (
                        <Lock size={13} />
                      ) : (
                        <Clock3 size={13} />
                      )}
                      {lifecycle === 'submitted'
                        ? 'Submitted'
                        : lifecycle === 'paused'
                          ? 'Paused'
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
                            >
                              <span className="sr-only">{`Inspect Q${cell.label} for ${row.studentName}: `}</span>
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
                  {(!hideRowControls || !readOnly || Boolean(onPublishPeerAttempt)) && (
                    <td>
                      <div className="matrix-row-actions">
                        {!readOnly && (
                          <Button
                            type="button"
                            variant="secondary"
                            disabled={Boolean(wholePaperBusyId) || Boolean(bulkProgress)}
                            onClick={() => gradeWholePaperWithGemini(row)}
                            title="Use Gemini to grade all questions for this student automatically"
                          >
                            <Sparkles size={13} />
                            {wholePaperBusyId === row.attemptId ? 'Grading…' : 'Gemini grade paper'}
                          </Button>
                        )}
                        {!readOnly && onPublishPeerAttempt && row.status === 'submitted' && (
                          <Button
                            type="button"
                            variant={isPeerPublished ? 'quiet' : 'primary'}
                            disabled={peerPublishBusyId === row.attemptId || !hasPeerReviews}
                            onClick={() => handleTogglePeerPublish(row, !isPeerPublished)}
                            title={
                              !hasPeerReviews
                                ? 'Grade at least one question cell first before publishing peer paper'
                                : isPeerPublished
                                  ? 'Published to reviewed student — click to unpublish'
                                  : 'Publish this peer-graded paper so the reviewed student sees marks & feedback'
                            }
                          >
                            {isPeerPublished ? <CheckCircle2 size={13} /> : <Send size={13} />}
                            {peerPublishBusyId === row.attemptId
                              ? 'Updating…'
                              : isPeerPublished
                                ? 'Peer Published'
                                : 'Publish Peer Paper'}
                          </Button>
                        )}
                        {!hideRowControls && row.status === 'in_progress' && (
                          <div className="add-time-control">
                            {Boolean(attemptObj?.proctor_locked) && (
                              <Button
                                type="button"
                                variant="primary"
                                onClick={() => {
                                  setUnlockTarget(row);
                                  setUnlockPin('');
                                  setUnlockReason('');
                                }}
                              >
                                <Unlock size={13} /> Unlock
                              </Button>
                            )}
                            {unlockTarget?.attemptId === row.attemptId && (
                              <div className="unlock-pin-panel">
                                <input
                                  type="password"
                                  inputMode="numeric"
                                  autoComplete="off"
                                  aria-label="Proctor PIN"
                                  placeholder="Proctor PIN (if set)"
                                  value={unlockPin}
                                  onChange={(e) => setUnlockPin(e.target.value)}
                                />
                                <input
                                  type="text"
                                  aria-label="Unlock reason"
                                  placeholder="Reason for audit log"
                                  value={unlockReason}
                                  onChange={(e) => setUnlockReason(e.target.value)}
                                />
                                <div className="unlock-pin-actions">
                                  <Button
                                    type="button"
                                    disabled={unlockBusy}
                                    onClick={() => handleUnlockAttempt(row, unlockPin)}
                                  >
                                    {unlockBusy ? 'Unlocking.' : 'Confirm unlock'}
                                  </Button>
                                  <Button
                                    type="button"
                                    variant="secondary"
                                    onClick={() => setUnlockTarget(null)}
                                  >
                                    Cancel
                                  </Button>
                                </div>
                              </div>
                            )}
                            <Button
                              type="button"
                              variant="secondary"
                              onClick={() => handleTogglePause(row, lifecycle !== 'paused')}
                            >
                              {lifecycle === 'paused' ? <Play size={13} /> : <Pause size={13} />}
                              {lifecycle === 'paused' ? 'Resume' : 'Pause'}
                            </Button>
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
                            <Button type="button" variant="danger" onClick={() => handleForceFinalize(row)}>
                              Force Submit
                            </Button>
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
            {(() => {
              const rawResp = responses.find(
                (r) => r.attempt_id === activeRow.attemptId && r.question_id === activeQuestion.id,
              );
              const bet = computeConfidenceBettingOutcome({
                wager: rawResp?.confidence_wager,
                marksAwarded: activeCell.marksAwarded,
                maxMarks: activeQuestion.marks,
              });
              const tel = normalizeQuestionTelemetry(rawResp?.telemetry);
              const hasTel = tel.hoverMs > 0 || tel.focusMs > 0 || tel.backspaces > 0;
              if (bet.outcome === 'none' && !hasTel) return null;
              return (
                <div className="inspector-telemetry-row">
                  {bet.outcome !== 'none' && (
                    <span className={`inspector-bet-pill ${bet.outcome}`}>
                      <Coins size={13} /> Confidence Bet: {bet.wager} pts · {bet.badgeText}
                    </span>
                  )}
                  {hasTel && (
                    <span className="inspector-hesitation-pill">
                      <Activity size={13} /> Focus {Math.round(tel.focusMs / 1000)}s · Hover {Math.round(tel.hoverMs / 1000)}s ·{' '}
                      {tel.backspaces} backspaces · {tel.edits} edits
                    </span>
                  )}
                </div>
              );
            })()}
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
                      <strong>
                        {pr.reviewer_name || `Peer Reviewer ${idx + 1}`}
                        {pr.is_published ? ' · Published' : ' · Draft'}
                      </strong>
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
              <Field
                label="Natural language context for AI suggestions (optional)"
                hint="Add personal context (effort observed, focus area, tone) before clicking Suggestions."
              >
                <input
                  value={teacherContextNote}
                  onChange={(e) => setTeacherContextNote(e.target.value)}
                  placeholder="e.g. Strong effort in class; focus feedback on missing S.I. units and formula setup…"
                />
              </Field>
            </div>
          )}

          {!readOnly && aiSuggestion && (
            <div className="grader-ai-box">
              <strong>
                Personalized Formative Suggestion
                {aiSuggestion.examiner_verdict ? ` · ${aiSuggestion.examiner_verdict}` : ''}
              </strong>
              <MathText as="p" text={aiSuggestion.feedback} />
              {aiSuggestion.comeback_reframe && (
                <div className="comeback-breakthrough-chip">
                  <Sparkles size={13} />
                  <span>
                    <strong>Breakthrough Lever:</strong> {aiSuggestion.comeback_reframe}
                  </span>
                </div>
              )}
              {aiSuggestion.suggested_marks != null && (
                <small>
                  Suggested score: {aiSuggestion.suggested_marks} / {activeQuestion.marks} (auto-saves to grading matrix when applied)
                </small>
              )}
              <div className="ai-key-actions">
                <Button type="button" variant="secondary" onClick={() => applyAiSuggestion(false)}>
                  Use feedback only
                </Button>
                <Button type="button" onClick={() => applyAiSuggestion(true)}>
                  Apply &amp; auto-save score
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
                {aiBusy ? 'Generating suggestions…' : 'Suggestions'}
              </Button>
              <span className={`matrix-autosave-status ${autoSaveState}`}>
                <CheckCircle2 size={14} />
                {autoSaveState === 'saving'
                  ? 'Auto-saving to matrix…'
                  : autoSaveState === 'error'
                    ? 'Save retry needed'
                    : 'Auto-saved to matrix'}
              </span>
            </div>
          )}
        </section>
      )}
      <AdvancedAnalyticsPanels
        questions={questions}
        criteria={criteria}
        attempts={attempts}
        responses={responses}
      />
      <AssessmentPdfExportModal
        open={pdfModalOpen}
        onClose={() => setPdfModalOpen(false)}
        assessment={assessment}
        questions={questions}
        criteria={criteria}
        attempts={attempts}
        defaultPreset="matrix_only"
        onExported={(filename) => {
          onNotice(`Exported formatted PDF: ${filename}`, 'success');
          setPdfModalOpen(false);
        }}
      />
    </div>
  );
}
