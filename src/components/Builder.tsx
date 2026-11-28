import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  ChevronDown,
  Copy,
  FilePlus2,
  ImagePlus,
  Plus,
  Printer,
  Save,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import { WorkspaceClient } from '../lib/cloudClient';
import { invokeLearningAI } from '../lib/geminiClient';
import { parsePaper, safeLockdownUrl } from '../lib/paperUtils';
import { compressImageToDataUrl, extractStudyFileText, messageOf } from '../lib/storageUtils';
import { Button, Field, Notice, PreviewModal, SchemaUpgradeBanner, Toggle } from './UI';

export function Builder({
  workspace,
  assessment,
  lockQuestions = false,
  subjects,
  criteria,
  onCancel,
  onSaved,
  practiceOnly = false,
  injectedQuestions = null,
}: {
  workspace: WorkspaceClient;
  assessment: any;
  lockQuestions?: boolean;
  subjects: any[];
  criteria: any[];
  onCancel: () => void;
  onSaved: (info?: { message?: string; schemaWarning?: string }) => Promise<void> | void;
  practiceOnly?: boolean;
  injectedQuestions?: { nonce: number; questions: any[] } | null;
}) {
  const [form, setForm] = useState<Record<string, any>>({
    title: '',
    subject_id: '',
    subject_label: '',
    topic: '',
    grade: '',
    instructions: '',
    duration_minutes: 60,
    status: practiceOnly ? 'open' : 'draft',
    multiple_attempts: true,
    attempt_limit: 0,
    resume_allowed: true,
    auto_submit: true,
    delivery_mode: 'browser',
    lockdown_url: '',
    results_published: false,
    reveal_responses: false,
    reveal_marks: true,
    reveal_feedback: true,
  });
  const [questions, setQuestions] = useState<any[]>([
    { label: '1', prompt: '', source: '', image_data_url: '', question_type: 'long', options: [], marks: 1, criteria: [] },
  ]);
  const [openQuestion, setOpenQuestion] = useState(0);
  const [importText, setImportText] = useState('');
  const [fileName, setFileName] = useState('');
  const [aiBusy, setAiBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [accessCode, setAccessCode] = useState('');
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);

  const skipNextLoadRef = useRef(false);
  const appliedInjectNonceRef = useRef<number>(0);
  const editId: string | null = assessment?.id || pendingId;

  useEffect(() => {
    if (!editId) return;
    if (skipNextLoadRef.current) {
      skipNextLoadRef.current = false;
      return;
    }
    let alive = true;
    workspace
      .getAssessmentForEdit(editId)
      .then(({ paper, questions: loadedQs }) => {
        if (!alive) return;
        setForm({ delivery_mode: 'browser', lockdown_url: '', ...paper });
        setQuestions(
          (loadedQs || []).map((q: any) => ({
            image_data_url: '',
            ...q,
          })),
        );
        setOpenQuestion(0);
        setAccessCode(paper.code || '');
      })
      .catch((error) => {
        if (alive) setNotice(messageOf(error));
      });
    return () => {
      alive = false;
    };
  }, [editId, workspace]);

  useEffect(() => {
    if (!injectedQuestions || injectedQuestions.nonce <= appliedInjectNonceRef.current) return;
    if (!Array.isArray(injectedQuestions.questions) || !injectedQuestions.questions.length || lockQuestions) return;
    appliedInjectNonceRef.current = injectedQuestions.nonce;
    const mapped = injectedQuestions.questions.map((q: any, idx: number) => ({
      label: String(q.label || idx + 1),
      prompt: String(q.prompt || ''),
      source: String(q.source || ''),
      image_data_url: '',
      question_type: ['long', 'short', 'fill_blank', 'multiple_choice', 'multiple_select', 'true_false', 'numeric'].includes(
        q.question_type,
      )
        ? q.question_type
        : 'short',
      options: Array.isArray(q.options) ? q.options.map(String) : [],
      marks: Math.max(0.5, Number(q.marks) || 2),
      criteria: [],
      answer_key: String(q.answer_key || ''),
      explanation: String(q.explanation || ''),
    }));

    setQuestions((current) => {
      const onlyBlank = current.length === 1 && !String(current[0]?.prompt || '').trim();
      const base = onlyBlank ? [] : current;
      const merged = [
        ...base,
        ...mapped.map((item, idx) => ({ ...item, label: String(base.length + idx + 1) })),
      ];
      setOpenQuestion(base.length);
      return merged;
    });
    setNotice(`${mapped.length} questions inserted from Papertrail AI. Review marks and criteria, then click Save paper.`);
  }, [injectedQuestions, lockQuestions]);

  const selectedCriteria = criteria.filter((item) => item.subject_id === form.subject_id);
  const totalMarks = questions.reduce((sum, item) => sum + Number(item.marks || 0), 0);

  const updateQuestion = (index: number, change: Record<string, any>) =>
    setQuestions((list) => list.map((item, i) => (i === index ? { ...item, ...change } : item)));

  const updateCriteria = (index: number, chosenIds: string[]) => {
    const current = questions[index].criteria || [];
    const next = chosenIds.map(
      (id) => current.find((item: any) => item.criterion_id === id) || { criterion_id: id, max_marks: 1 },
    );
    const nextMarks = next.length
      ? next.reduce((sum: number, item: any) => sum + Number(item.max_marks || 0), 0)
      : Number(questions[index].marks || 1);
    updateQuestion(index, { criteria: next, marks: nextMarks });
  };

  const updateAllocation = (index: number, criterionId: string, value: string) => {
    const next = questions[index].criteria.map((item: any) =>
      item.criterion_id === criterionId ? { ...item, max_marks: Number(value || 0) } : item,
    );
    updateQuestion(index, {
      criteria: next,
      marks: next.reduce((sum: number, item: any) => sum + Number(item.max_marks || 0), 0),
    });
  };

  const handleQuestionImageUpload = async (index: number, event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    try {
      const dataUrl = await compressImageToDataUrl(file);
      updateQuestion(index, { image_data_url: dataUrl });
    } catch (error) {
      setNotice(messageOf(error) || 'Could not attach image.');
    }
  };

  const importPaper = () => {
    if (!importText.trim()) return;
    const parsed = parsePaper(importText, selectedCriteria).map((item) => ({ ...item, image_data_url: '' }));
    setQuestions(parsed);
    setOpenQuestion(0);
    if (parsed.length === 1 && parsed[0].prompt === importText.trim()) {
      setNotice('No numbered question lines found. The pasted paper was kept as one question so you can split it if needed.');
    } else {
      setNotice(parsed.length + ' question sections found. Review numbering and marks before saving.');
    }
  };

  const readPaperFile = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setBusy(true);
    setNotice('');
    try {
      setImportText(await extractStudyFileText(file));
      setFileName(file.name);
      setNotice('Text extracted from ' + file.name + '. You can parse it as-is or draft a paper from it.');
    } catch (error) {
      setNotice(messageOf(error) || 'This file could not be read.');
    } finally {
      setBusy(false);
      event.target.value = '';
    }
  };

  const generatePaper = async () => {
    const sourceText = importText.trim();
    if (sourceText.length < 80) {
      setNotice('Paste or upload study material first.');
      return;
    }
    setAiBusy(true);
    setNotice('');
    try {
      const subjectName = practiceOnly
        ? form.subject_label
        : subjects.find((item) => item.id === form.subject_id)?.name || '';
      const data = await invokeLearningAI(workspace.rawSb, {
        task: 'paper',
        material: sourceText.slice(0, 18000),
        subject: subjectName,
        grade: form.grade || '',
        topic: form.topic || '',
        criteria: selectedCriteria.map((item) => ({ name: item.name, max_level: item.max_level })),
        count: 8,
        difficulty: 'balanced',
      });
      const paper = data.paper || {};
      const generated = (paper.questions || []).filter((question: any) => question.prompt).slice(0, 15);
      if (!generated.length) {
        throw new Error('Gemini returned no usable questions. Try clearer notes or a shorter section.');
      }
      setForm((current) => ({
        ...current,
        title: paper.title || current.title,
        topic: paper.topic || current.topic,
        instructions: paper.instructions || current.instructions,
        duration_minutes: Number(current.duration_minutes || Math.max(15, generated.length * 4)),
      }));
      setQuestions(
        generated.map((question: any, index: number) => ({
          label: String(question.label || index + 1),
          prompt: String(question.prompt),
          source: String(question.source || ''),
          image_data_url: '',
          question_type: ['long', 'short', 'fill_blank', 'multiple_choice', 'multiple_select', 'true_false', 'numeric'].includes(
            question.question_type,
          )
            ? question.question_type
            : 'short',
          options: Array.isArray(question.options) ? question.options.map(String) : [],
          marks: Math.max(0.5, Number(question.marks) || 2),
          criteria: [],
          answer_key: String(question.answer_key || ''),
          explanation: String(question.explanation || ''),
        })),
      );
      setOpenQuestion(0);
      setNotice('Gemini draft added. Check every question and answer guide, adjust the marks, then save. Nothing has been published.');
    } catch (error) {
      setNotice(messageOf(error) || 'Gemini paper drafting is unavailable right now.');
    } finally {
      setAiBusy(false);
    }
  };

  const generateAnswerGuides = async () => {
    if (!questions.length || questions.some((item) => !item.prompt.trim())) {
      setNotice('Add question text to each question before drafting answer guides.');
      return;
    }
    setAiBusy(true);
    setNotice('');
    try {
      const subjectName = practiceOnly
        ? form.subject_label
        : subjects.find((item) => item.id === form.subject_id)?.name || '';
      const data = await invokeLearningAI(workspace.rawSb, {
        task: 'answer_guides',
        subject: subjectName,
        grade: form.grade || '',
        topic: form.topic || '',
        questions,
      });
      const guides = Array.isArray(data.guides) ? data.guides : [];
      if (!guides.length) throw new Error('Gemini returned no answer guides.');
      setQuestions((current) =>
        current.map((question, index) => {
          const match = guides.find((item: any) => Number(item.index) === index);
          if (!match) return question;
          return {
            ...question,
            answer_key: question.answer_key?.trim() ? question.answer_key : String(match.answer_key || ''),
            explanation: question.explanation?.trim() ? question.explanation : String(match.explanation || ''),
          };
        }),
      );
      setNotice('Gemini drafted answer guides and self-check explanations. Review them, then click Save paper.');
    } catch (error) {
      setNotice(messageOf(error) || 'Could not draft answer guides right now.');
    } finally {
      setAiBusy(false);
    }
  };

  const save = async (event?: React.FormEvent | React.MouseEvent) => {
    event?.preventDefault();
    if (!String(form.title || '').trim()) {
      setNotice('Give this assessment a title first.');
      return;
    }
    if (!questions.length || questions.some((item) => !String(item.prompt || '').trim())) {
      setNotice('Every question needs some question text.');
      return;
    }
    if (!practiceOnly && form.delivery_mode === 'external' && !safeLockdownUrl(form.lockdown_url || '')) {
      setNotice('Add a valid HTTPS, SEB, or SEB Secure link for the external lockdown app.');
      return;
    }
    setBusy(true);
    setNotice('');
    try {
      const saved = await workspace.saveAssessment({
        id: editId,
        practiceOnly,
        lockQuestions,
        form,
        questions,
      });
      if (saved.paper?.id && !editId) {
        skipNextLoadRef.current = true;
        setPendingId(saved.paper.id);
      }
      if (saved.paper?.code) {
        setAccessCode(saved.paper.code);
      }
      await onSaved({ message: 'Assessment saved.', schemaWarning: saved.schemaWarning });
    } catch (error) {
      setNotice(messageOf(error));
    } finally {
      setBusy(false);
    }
  };

  const moveQuestion = (index: number, delta: number) => {
    const next = [...questions];
    const target = index + delta;
    if (target < 0 || target >= next.length) return;
    [next[index], next[target]] = [next[target], next[index]];
    setQuestions(next);
    setOpenQuestion((open) => (open === index ? target : open === target ? index : open));
  };

  const addQuestion = () => {
    const nextIndex = questions.length;
    setQuestions((list) => [
      ...list,
      { label: String(list.length + 1), prompt: '', source: '', image_data_url: '', question_type: 'long', options: [], marks: 1, criteria: [] },
    ]);
    setOpenQuestion(nextIndex);
  };

  const duplicateQuestion = (index: number) => {
    setQuestions((list) => [
      ...list.slice(0, index + 1),
      { ...list[index], id: undefined, label: String(index + 2) },
      ...list.slice(index + 1),
    ]);
    setOpenQuestion(index + 1);
  };

  const removeQuestion = (index: number) => {
    setQuestions((list) => list.filter((_, i) => i !== index));
    setOpenQuestion((open) => Math.max(0, open > index ? open - 1 : Math.min(open, questions.length - 2)));
  };

  return (
    <div className="builder-page">
      <div className="builder-head">
        <button type="button" className="back-button" onClick={onCancel}>
          <ArrowLeft size={17} /> Back
        </button>
        <div>
          <div className="eyebrow">{practiceOnly ? 'PEER PRACTICE BUILDER' : 'ASSESSMENT BUILDER'}</div>
          <h1>{editId ? 'Edit paper' : 'Create a new paper'}</h1>
        </div>
        <div className="builder-head-actions">
          {accessCode && (
            <div className="saved-code">
              <span>SHARE CODE</span>
              <strong>{accessCode}</strong>
            </div>
          )}
          <Button type="button" variant="secondary" onClick={() => setPreviewOpen(true)}>
            <Printer size={15} /> Preview
          </Button>
          <Button type="button" variant="secondary" onClick={onCancel}>
            Cancel
          </Button>
          <Button type="button" onClick={save} disabled={busy}>
            <Save size={16} />
            {busy ? 'Saving…' : 'Save paper'}
          </Button>
        </div>
      </div>

      {notice &&
        (notice.includes('upgrade SQL') || notice.includes('schema cache') || notice.includes('assessments_attempt_limit_check') ? (
          <SchemaUpgradeBanner message={notice} onDismiss={() => setNotice('')} />
        ) : (
          <Notice
            tone={
              notice.includes('Gemini draft') ||
              notice.includes('Text extracted') ||
              notice.includes('question sections found') ||
              notice.includes('inserted from Papertrail AI')
                ? 'success'
                : 'error'
            }
            onClose={() => setNotice('')}
          >
            {notice}
          </Notice>
        ))}

      <div className="builder-layout">
        <form className="builder-main" onSubmit={save}>
          <section className="section-card builder-section">
            <div className="section-heading">
              <div>
                <h2>Paper details</h2>
                <p>Set the context students will see before they begin.</p>
              </div>
            </div>
            <div className="form-grid">
              <Field label="Assessment title">
                <input
                  required
                  disabled={lockQuestions}
                  value={form.title || ''}
                  onChange={(e) => setForm({ ...form, title: e.target.value })}
                  placeholder="e.g. MYP 4 I&S TEA Practice"
                />
              </Field>
              {practiceOnly ? (
                <Field label="Subject">
                  <input
                    disabled={lockQuestions}
                    value={form.subject_label || ''}
                    onChange={(e) => setForm({ ...form, subject_label: e.target.value })}
                    placeholder="e.g. Mathematics"
                  />
                </Field>
              ) : (
                <Field label="Subject">
                  <select
                    disabled={lockQuestions}
                    value={form.subject_id || ''}
                    onChange={(e) => setForm({ ...form, subject_id: e.target.value })}
                  >
                    <option value="">Select a subject</option>
                    {subjects.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.name}
                      </option>
                    ))}
                  </select>
                </Field>
              )}
              <Field label="Unit or topic">
                <input
                  disabled={lockQuestions}
                  value={form.topic || ''}
                  onChange={(e) => setForm({ ...form, topic: e.target.value })}
                  placeholder="Optional"
                />
              </Field>
              <Field label="Grade / year">
                <input
                  disabled={lockQuestions}
                  value={form.grade || ''}
                  onChange={(e) => setForm({ ...form, grade: e.target.value })}
                  placeholder="e.g. MYP 4"
                />
              </Field>
              <Field label="Duration (minutes)">
                <input
                  disabled={lockQuestions}
                  type="number"
                  min={1}
                  max={600}
                  value={form.duration_minutes}
                  onChange={(e) => setForm({ ...form, duration_minutes: Number(e.target.value) })}
                />
              </Field>
              <Field label="Access">
                <select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}>
                  <option value="draft">Draft — students cannot start</option>
                  <option value="open">Open — code is active</option>
                  <option value="closed">Closed</option>
                </select>
              </Field>
            </div>
            <Field label="Instructions">
              <textarea
                disabled={lockQuestions}
                rows={4}
                value={form.instructions || ''}
                onChange={(e) => setForm({ ...form, instructions: e.target.value })}
                placeholder="Explain how students should approach the paper."
              />
            </Field>
          </section>

          <section className="section-card builder-section">
            <div className="section-heading">
              <div>
                <h2>
                  Questions <span className="inline-count">({questions.length})</span>
                </h2>
                <p>Question marks add up automatically. Use separate questions for structured parts.</p>
              </div>
              <strong className="total-mark">
                {totalMarks} <small>marks</small>
              </strong>
            </div>
            {lockQuestions && (
              <div className="locked-note">
                <ShieldCheck size={14} /> Students have started this paper. Question text and marks are locked; access and
                publication settings remain editable.
              </div>
            )}
            <div className="question-builder-list">
              {questions.map((question, index) => {
                const summary = (question.prompt || '').trim().split('\n')[0] || 'Add the question text';
                const typeNames: Record<string, string> = {
                  long: 'Long answer',
                  short: 'Short answer',
                  fill_blank: 'Fill in the blank',
                  multiple_choice: 'Multiple choice',
                  multiple_select: 'Multiple select',
                  true_false: 'True / False',
                  numeric: 'Numeric answer',
                };
                const expanded = openQuestion === index;
                return (
                  <article
                    className={'question-editor ' + (expanded ? 'expanded' : '')}
                    key={question.id || 'new-' + index}
                  >
                    <button
                      type="button"
                      className="question-summary"
                      aria-expanded={expanded}
                      onClick={() => setOpenQuestion(expanded ? -1 : index)}
                    >
                      <span className="question-index">{index + 1}</span>
                      <span className="question-summary-copy">
                        <strong>Question {question.label || index + 1}</strong>
                        <span>{summary}</span>
                        <small>
                          {typeNames[question.question_type] || 'Long answer'} · {question.marks || 0} marks
                          {question.image_data_url ? ' · Diagram attached' : ''}
                        </small>
                      </span>
                      <ChevronDown className={expanded ? 'summary-chevron open' : 'summary-chevron'} size={17} />
                    </button>
                    {expanded && (
                      <fieldset disabled={lockQuestions} className="question-editor-body">
                        <div className="question-editor-top">
                          <Field label="Question number">
                            <input
                              value={question.label || ''}
                              onChange={(e) => updateQuestion(index, { label: e.target.value })}
                              placeholder={String(index + 1)}
                            />
                          </Field>
                          <Field label="Answer type">
                            <select
                              value={question.question_type || 'long'}
                              onChange={(e) => updateQuestion(index, { question_type: e.target.value })}
                            >
                              <option value="long">Long answer</option>
                              <option value="short">Short answer</option>
                              <option value="fill_blank">Fill in the blank</option>
                              <option value="multiple_choice">Multiple choice</option>
                              <option value="multiple_select">Multiple select</option>
                              <option value="true_false">True / False</option>
                              <option value="numeric">Numeric answer</option>
                            </select>
                          </Field>
                          <div className="question-marks">
                            {question.criteria?.length ? (
                              <>
                                <span>Allocated</span>
                                <strong>{question.marks} marks</strong>
                              </>
                            ) : (
                              <Field label="Marks">
                                <input
                                  type="number"
                                  min={0}
                                  step={0.5}
                                  value={question.marks}
                                  onChange={(e) => updateQuestion(index, { marks: Number(e.target.value) })}
                                />
                              </Field>
                            )}
                          </div>
                          <div className="reorder-actions">
                            <button
                              type="button"
                              className="icon-button"
                              onClick={() => moveQuestion(index, -1)}
                              disabled={index === 0}
                              title="Move up"
                              aria-label={'Move question ' + (index + 1) + ' up'}
                            >
                              <ArrowUp size={15} />
                            </button>
                            <button
                              type="button"
                              className="icon-button"
                              onClick={() => moveQuestion(index, 1)}
                              disabled={index === questions.length - 1}
                              title="Move down"
                              aria-label={'Move question ' + (index + 1) + ' down'}
                            >
                              <ArrowDown size={15} />
                            </button>
                            <button
                              type="button"
                              className="icon-button"
                              onClick={() => duplicateQuestion(index)}
                              title="Duplicate"
                              aria-label={'Duplicate question ' + (index + 1)}
                            >
                              <Copy size={15} />
                            </button>
                            <button
                              type="button"
                              className="icon-button danger-ink"
                              onClick={() => removeQuestion(index)}
                              title="Remove"
                              aria-label={'Remove question ' + (index + 1)}
                            >
                              <Trash2 size={15} />
                            </button>
                          </div>
                        </div>
                        <Field label="Question text">
                          <textarea
                            rows={3}
                            value={question.prompt}
                            onChange={(e) => updateQuestion(index, { prompt: e.target.value })}
                            placeholder="Write the question students will answer."
                          />
                        </Field>
                        <Field label="Source or supporting text">
                          <textarea
                            rows={2}
                            value={question.source || ''}
                            onChange={(e) => updateQuestion(index, { source: e.target.value })}
                            placeholder="Optional passage, data or source. Basic line breaks are kept."
                          />
                        </Field>
                        <div className="question-media-field">
                          <div className="question-media-bar">
                            <label className="button secondary media-upload-btn">
                              <ImagePlus size={14} />
                              {question.image_data_url ? 'Replace diagram / image' : 'Attach diagram / image'}
                              <input
                                type="file"
                                accept="image/*"
                                onChange={(e) => handleQuestionImageUpload(index, e)}
                              />
                            </label>
                            {question.image_data_url && (
                              <Button
                                type="button"
                                variant="quiet"
                                onClick={() => updateQuestion(index, { image_data_url: '' })}
                              >
                                Remove image
                              </Button>
                            )}
                          </div>
                          {question.image_data_url && (
                            <div className="question-media-preview">
                              <img src={question.image_data_url} alt={`Diagram for question ${question.label || index + 1}`} />
                            </div>
                          )}
                        </div>
                        <Field
                          label="Answer guide"
                          hint="Kept out of the live question. For practice papers, students can see it after they submit."
                        >
                          <textarea
                            rows={2}
                            value={question.answer_key || ''}
                            onChange={(e) => updateQuestion(index, { answer_key: e.target.value })}
                            placeholder="Correct response, key points, or a model-answer outline."
                          />
                        </Field>
                        <Field label="Explanation / self-check hint">
                          <textarea
                            rows={2}
                            value={question.explanation || ''}
                            onChange={(e) => updateQuestion(index, { explanation: e.target.value })}
                            placeholder="Explain why the answer works or what a student should check."
                          />
                        </Field>
                        {['multiple_choice', 'multiple_select'].includes(question.question_type) && (
                          <Field label="Answer options" hint="Enter one option per line.">
                            <textarea
                              rows={3}
                              value={(question.options || []).join('\n')}
                              onChange={(e) =>
                                updateQuestion(index, {
                                  options: e.target.value
                                    .split('\n')
                                    .map((part) => part.trim())
                                    .filter(Boolean),
                                })
                              }
                              placeholder={'Option A\nOption B'}
                            />
                          </Field>
                        )}
                        {selectedCriteria.length > 0 && (
                          <div className="question-criteria">
                            <Field label="Criteria assessed">
                              <select
                                multiple
                                value={(question.criteria || []).map((item: any) => item.criterion_id)}
                                onChange={(e) =>
                                  updateCriteria(
                                    index,
                                    Array.from(e.target.selectedOptions).map((option) => option.value),
                                  )
                                }
                              >
                                {selectedCriteria.map((item) => (
                                  <option key={item.id} value={item.id}>
                                    {item.name} · 0–{item.max_level}
                                  </option>
                                ))}
                              </select>
                              <small>Use Ctrl or Command to select more than one.</small>
                            </Field>
                            {question.criteria?.length > 0 && (
                              <div className="allocation-list">
                                {question.criteria.map((allocation: any) => {
                                  const criterion = selectedCriteria.find((item) => item.id === allocation.criterion_id);
                                  return (
                                    <Field
                                      key={allocation.criterion_id}
                                      label={(criterion?.name || 'Criterion') + ' marks'}
                                    >
                                      <input
                                        type="number"
                                        min={0}
                                        step={0.5}
                                        value={allocation.max_marks}
                                        onChange={(e) => updateAllocation(index, allocation.criterion_id, e.target.value)}
                                      />
                                    </Field>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        )}
                      </fieldset>
                    )}
                  </article>
                );
              })}
            </div>
            <div className="question-actions">
              <Button type="button" variant="secondary" onClick={addQuestion} disabled={lockQuestions}>
                <Plus size={16} /> Add question
              </Button>
              <Button
                type="button"
                variant="secondary"
                onClick={generateAnswerGuides}
                disabled={lockQuestions || aiBusy || !questions.length}
              >
                <Sparkles size={15} />
                {aiBusy ? 'Drafting…' : 'Draft answer guides with Gemini'}
              </Button>
              <span>Use the question titles to find and edit each part. Paste a paper to import a draft list.</span>
            </div>
          </section>
        </form>

        <aside className="builder-side">
          <section className="section-card import-card ai-paper-maker">
            <div className="import-head">
              <div className="upload-icon ai-upload-icon">
                <Sparkles size={18} />
              </div>
              <div>
                <div className="eyebrow">GEMINI PAPER STUDIO</div>
                <h2>Turn material into a draft</h2>
                <p>Use your notes to seed a Bloom-balanced question set, then edit it here.</p>
              </div>
            </div>
            <label className="file-pick-label">
              <Upload size={15} />
              {fileName ? 'Replace ' + fileName : 'Upload PDF, Word, or text file'}
              <input
                type="file"
                accept=".pdf,.docx,.txt,.md,.csv"
                disabled={lockQuestions || busy || aiBusy}
                onChange={readPaperFile}
              />
            </label>
            <textarea
              disabled={lockQuestions}
              value={importText}
              onChange={(e) => setImportText(e.target.value)}
              rows={8}
              placeholder={'Paste class notes or a paper…\n\n1. Explain your answer. [4 marks]\n2.1 Describe… (2 marks)'}
            />
            <div className="ai-maker-actions">
              <Button
                type="button"
                variant="secondary"
                onClick={importPaper}
                disabled={lockQuestions || !importText.trim()}
              >
                <FilePlus2 size={15} /> Parse questions
              </Button>
              <Button
                type="button"
                onClick={generatePaper}
                disabled={lockQuestions || aiBusy || importText.trim().length < 80}
              >
                <Sparkles size={15} />
                {aiBusy ? 'Drafting…' : 'Draft with Gemini'}
              </Button>
            </div>
            <small>
              Local parsing stays in your browser. Draft questions and answers stay editable and unpublished until you
              save.
            </small>
          </section>

          <section className="section-card access-card">
            <h2>{practiceOnly ? 'Sharing & practice' : 'Access & results'}</h2>
            {practiceOnly ? (
              <p>Peer papers are open by code, allow unlimited retries, and never show another student’s answers.</p>
            ) : (
              <>
                <p>Practice papers allow unlimited attempts by default. Set a cap for a formal assessment.</p>
                <Field label="Delivery mode">
                  <select
                    value={form.delivery_mode || 'browser'}
                    onChange={(e) => setForm({ ...form, delivery_mode: e.target.value })}
                  >
                    <option value="browser">Browser mode</option>
                    <option value="focus">Focused browser mode</option>
                    <option value="external">External lockdown app</option>
                  </select>
                  <small>
                    Focused mode opens a full-screen exam view. Only an installed lockdown app can restrict other apps or
                    tabs.
                  </small>
                </Field>
                {form.delivery_mode === 'external' && (
                  <Field
                    label="Lockdown app link"
                    hint="HTTPS and Safe Exam Browser links (seb:// or sebs://) are supported."
                  >
                    <input
                      type="url"
                      value={form.lockdown_url || ''}
                      onChange={(e) => setForm({ ...form, lockdown_url: e.target.value })}
                      placeholder="https://school.example/lockdown or seb://…"
                    />
                  </Field>
                )}
                <Toggle
                  label="Allow repeated attempts"
                  checked={Boolean(form.multiple_attempts)}
                  onChange={(value) => setForm({ ...form, multiple_attempts: value, attempt_limit: value ? 0 : 1 })}
                />
                {form.multiple_attempts && (
                  <>
                    <Toggle
                      label="Unlimited practice attempts"
                      checked={Number(form.attempt_limit) === 0}
                      onChange={(value) => setForm({ ...form, attempt_limit: value ? 0 : 3 })}
                    />
                    {Number(form.attempt_limit) > 0 && (
                      <Field label="Maximum attempts per student">
                        <input
                          type="number"
                          min={1}
                          max={50}
                          value={form.attempt_limit}
                          onChange={(e) =>
                            setForm({ ...form, attempt_limit: Math.max(1, Math.min(50, Number(e.target.value) || 1)) })
                          }
                        />
                      </Field>
                    )}
                  </>
                )}
                <Toggle
                  label="Allow resuming an attempt"
                  checked={Boolean(form.resume_allowed)}
                  onChange={(value) => setForm({ ...form, resume_allowed: value })}
                />
                <Toggle
                  label="Submit automatically when time ends"
                  checked={Boolean(form.auto_submit)}
                  onChange={(value) => setForm({ ...form, auto_submit: value })}
                />
                <div className="divider" />
                <div className="eyebrow">WHEN YOU PUBLISH RESULTS</div>
                <Toggle
                  label="Show question responses"
                  checked={Boolean(form.reveal_responses)}
                  onChange={(value) => setForm({ ...form, reveal_responses: value })}
                />
                <Toggle
                  label="Show marks"
                  checked={Boolean(form.reveal_marks)}
                  onChange={(value) => setForm({ ...form, reveal_marks: value })}
                />
                <Toggle
                  label="Show teacher feedback"
                  checked={Boolean(form.reveal_feedback)}
                  onChange={(value) => setForm({ ...form, reveal_feedback: value })}
                />
              </>
            )}
          </section>
        </aside>
      </div>

      <PreviewModal
        open={previewOpen}
        form={form}
        subjects={subjects}
        questions={questions}
        onClose={() => setPreviewOpen(false)}
      />
    </div>
  );
}
