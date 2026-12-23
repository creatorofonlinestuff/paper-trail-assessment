import React, { useEffect, useMemo, useState } from 'react';
import { Sparkles, Layers, RefreshCw, ShieldCheck, X } from 'lucide-react';
import { WorkspaceClient } from '../lib/cloudClient';
import { generateCustomExamPaper } from '../lib/geminiClient';
import { type GeneratedCustomExam } from '../lib/customExamGeneratorEngine';
import { loadTrainingBank } from '../lib/trainingBankEngine';
import {
  validateVariantEquivalence,
  variantAuditSummary,
  type VariantEquivalenceReport,
  type VariantQuestionLike,
} from '../lib/variants/variantEquivalence';
import { Button, Field, Notice } from './UI';
import { MediaStimulusUploader } from './MediaStimulusUploader';
import { type CopyPaperDraftPayload } from './CopyPaperModal';

export interface CustomPaperGeneratorDraft extends CopyPaperDraftPayload {
  duration_minutes?: number;
  difficulty?: string;
  board?: string;
  target_marks?: number;
  criteria_names?: string[];
  blueprint?: Record<string, any>;
}

const BOARD_OPTIONS: Array<{ value: 'IB MYP' | 'IB DP' | 'AP' | 'CBSE' | 'Custom'; label: string }> = [
  { value: 'IB MYP', label: 'IB MYP' },
  { value: 'IB DP', label: 'IB DP' },
  { value: 'AP', label: 'AP Calculus / STEM' },
  { value: 'CBSE', label: 'CBSE' },
  { value: 'Custom', label: 'Custom' },
];

export function CustomExamGeneratorModal({
  open,
  onClose,
  workspace,
  assessments,
  subjects,
  criteria,
  initialBaseAssessment = null,
  initialMode = 'scratch',
  onGenerated,
}: {
  open: boolean;
  onClose: () => void;
  workspace: WorkspaceClient;
  assessments: any[];
  subjects: any[];
  criteria: any[];
  initialBaseAssessment?: any | null;
  initialMode?: 'scratch' | 'variant' | 'weakness';
  onGenerated: (draft: CustomPaperGeneratorDraft) => void;
}) {
  const [mode, setMode] = useState<'scratch' | 'variant' | 'weakness'>(initialMode);
  const [baseAssessmentId, setBaseAssessmentId] = useState<string>(initialBaseAssessment?.id || '');
  const [board, setBoard] = useState<'IB MYP' | 'IB DP' | 'AP' | 'CBSE' | 'Custom'>('IB MYP');
  const [subjectAndTopics, setSubjectAndTopics] = useState('');
  const [totalMarks, setTotalMarks] = useState(40);
  const [durationMinutes, setDurationMinutes] = useState(60);
  const [questionCount, setQuestionCount] = useState(8);
  const [difficulty, setDifficulty] = useState<'Standard' | 'Rigorous / Honors'>('Standard');
  const [mixMcq, setMixMcq] = useState(true);
  const [mixStructured, setMixStructured] = useState(true);
  const [mixProofs, setMixProofs] = useState(false);
  const [matchPastApproved, setMatchPastApproved] = useState(true);
  const [includeDiagrams, setIncludeDiagrams] = useState(true);
  const [includeStimuli, setIncludeStimuli] = useState(true);
  const [includeYouTube, setIncludeYouTube] = useState(true);
  const [stimulusImage, setStimulusImage] = useState('');
  const [stimulusVideo, setStimulusVideo] = useState('');
  const [stimulusCaption, setStimulusCaption] = useState('');
  const [stimulusSize, setStimulusSize] = useState<'compact' | 'standard' | 'full'>('standard');
  const [pinStimulus, setPinStimulus] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [variantReport, setVariantReport] = useState<VariantEquivalenceReport | null>(null);

  useEffect(() => {
    if (!open) return;
    setError('');
    setMode(initialBaseAssessment ? (initialMode === 'scratch' ? 'variant' : initialMode) : initialMode);
    if (initialBaseAssessment) {
      setBaseAssessmentId(initialBaseAssessment.id || '');
      const baseTopic = [initialBaseAssessment.subject_name, initialBaseAssessment.topic || initialBaseAssessment.title]
        .filter(Boolean)
        .join(' — ');
      setSubjectAndTopics(baseTopic);
      if (Number(initialBaseAssessment.total_marks) > 0) {
        setTotalMarks(Math.max(10, Math.min(200, Math.round(Number(initialBaseAssessment.total_marks)))));
      }
      if (Number(initialBaseAssessment.duration_minutes) > 0) {
        setDurationMinutes(Math.max(10, Math.min(240, Math.round(Number(initialBaseAssessment.duration_minutes)))));
      }
      const baseCount = Number(initialBaseAssessment.question_count ?? initialBaseAssessment.questionCount);
      if (baseCount > 0) setQuestionCount(Math.max(1, Math.min(40, Math.round(baseCount))));
      const prog = String(initialBaseAssessment.ib_programme || '').toLowerCase();
      if (prog.includes('dp')) setBoard('IB DP');
      else if (prog.includes('ap')) setBoard('AP');
      else if (prog.includes('cbse')) setBoard('CBSE');
      else setBoard('IB MYP');
    } else {
      setBaseAssessmentId(assessments[0]?.id || '');
      setSubjectAndTopics((prev) => prev || 'Calculus — Mathematical Induction & Telescoping Series');
    }
  }, [open, initialBaseAssessment, initialMode, assessments]);

  const selectedBaseSummary = useMemo(
    () => assessments.find((a) => a.id === baseAssessmentId) || initialBaseAssessment || null,
    [assessments, baseAssessmentId, initialBaseAssessment],
  );

  if (!open) return null;

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!subjectAndTopics.trim() && mode === 'scratch') {
      setError('Enter a subject and topic to generate.');
      return;
    }
    setBusy(true);
    setError('');
    setVariantReport(null);
    try {
      let basePayload: { title?: string; subject?: string; questions?: any[] } | undefined;
      if (mode !== 'scratch' && baseAssessmentId) {
        const loaded = await workspace.getAssessmentForEdit(baseAssessmentId).catch(() => null);
        if (loaded?.paper) {
          basePayload = {
            title: loaded.paper.title,
            subject: loaded.paper.subject_label || selectedBaseSummary?.subject_name || subjectAndTopics,
            questions: (loaded.questions || []).filter(
              (q: any) => q.question_type !== 'section' && q.question_type !== 'content',
            ),
          };
        }
      }

      const localBank = loadTrainingBank();
      const cloudTraining = await workspace.listAiTrainingExamples().catch(() => []);
      const combinedTraining = [
        ...localBank.slice(0, 4).map((t) => ({
          title: t.title,
          subject: t.subject,
          board: t.board,
          sampleQuestions: (t.questions || []).slice(0, 2).map((q: any) => ({
            prompt: String(q.prompt || '').slice(0, 180),
            marks: q.marks,
          })),
        })),
        ...cloudTraining.slice(0, 4).map((ex) => ({
          programme: ex.programme,
          command_term: ex.command_term,
          question_prompt: String(ex.question_prompt || '').slice(0, 180),
          markscheme: String(ex.markscheme || '').slice(0, 180),
        })),
      ];

      const { paper } = await generateCustomExamPaper({
        mode,
        baseAssessment: basePayload,
        board,
        subjectAndTopics: subjectAndTopics.trim() || basePayload?.subject || 'Core Academic Topics',
        totalMarks: Math.max(10, Math.min(200, Math.round(Number(totalMarks) || 40))),
        durationMinutes: Math.max(10, Math.min(240, Math.round(Number(durationMinutes) || 60))),
        questionCount: Math.max(1, Math.min(40, Math.round(Number(questionCount) || 8))),
        difficulty,
        questionMix: {
          mcq: mixMcq,
          structured: mixStructured || (!mixMcq && !mixProofs),
          proofs: mixProofs,
        },
        matchPastApproved,
        includeDiagrams,
        includeStimuli,
        includeYouTube,
        imageDataUrl: stimulusImage || undefined,
        imageCaption: stimulusCaption || undefined,
        videoUrl: /^https?:\/\//i.test(stimulusVideo.trim()) ? stimulusVideo.trim() : undefined,
        videoCaption: stimulusCaption || undefined,
        criteria: criteria.slice(0, 12).map((c) => ({ id: c.id, name: c.name, max_level: c.max_level })),
        trainingExamples: combinedTraining,
      });

      if (mode === 'variant' && basePayload?.questions?.length) {
        const report = validateVariantEquivalence(
          basePayload.questions.map(
            (question: any): VariantQuestionLike => ({
              label: String(question.label || ''),
              prompt: String(question.prompt || ''),
              marks: Number(question.marks) || 0,
              bloomLevel: question.bloom_level ?? question.bloomLevel,
              questionType: question.question_type ?? question.questionType,
              options: Array.isArray(question.options) ? question.options : undefined,
            }),
          ),
          paper.sections.flatMap((section) => section.questions || []).map(
            (question): VariantQuestionLike => ({
              label: String(question.display_label || ''),
              prompt: String(question.prompt || ''),
              marks: Number(question.marks) || 0,
              bloomLevel: question.bloom_level,
              questionType: question.question_type,
              options: question.options,
              needsDiagram: question.needs_diagram,
              diagramTopic: question.diagram_topic,
              imagePrompt: question.image_prompt,
            }),
          ),
        );
        setVariantReport(report);
        if (!report.ok) {
          setError(`Variant rigor check failed. ${variantAuditSummary(report)}`);
          return;
        }
      }

      if (paper.integrity && !paper.integrity.ok) {
        setError(`Paper integrity check failed. ${paper.integrity.issues.join(' ')}`);
        return;
      }

      const builderDraft = convertGeneratedExamToBuilderDraft(paper, {
        board,
        difficulty,
        subjects,
        criteria,
        subjectFallback: selectedBaseSummary?.subject_id || '',
        stimulusImage,
        stimulusVideo,
        stimulusCaption,
        pinStimulus,
      });
      onGenerated(builderDraft);
      onClose();
    } catch (err: any) {
      setError(err?.message || 'Could not generate custom exam paper.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" role="presentation" onClick={() => !busy && onClose()}>
      <div
        className="modal-dialog custom-gen-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="custom-gen-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-head">
          <div>
            <div className="eyebrow">AI CUSTOM PAPER GENERATOR</div>
            <h2 id="custom-gen-title">Generate Custom Exam Paper</h2>
          </div>
          <button
            type="button"
            className="icon-button"
            aria-label="Close Custom Exam Generator"
            onClick={() => !busy && onClose()}
          >
            <X size={18} />
          </button>
        </div>

        <form onSubmit={handleGenerate} className="custom-gen-form">
          {error && <Notice onClose={() => setError('')}>{error}</Notice>}
          {variantReport && (
            <div className={`custom-gen-audit ${variantReport.ok ? 'is-ok' : 'is-blocked'}`}>
              <div className="custom-gen-audit-head">
                <ShieldCheck size={14} />
                <strong>Variant rigor audit</strong>
                <em>{variantReport.ok ? 'Passed' : 'Blocked'}</em>
              </div>
              <div className="custom-gen-audit-grid">
                <span>
                  TCC drift <strong>{variantReport.maxTccDelta}</strong>
                </span>
                <span>
                  Mean similarity <strong>{variantReport.meanSimilarity}</strong>
                </span>
                <span>
                  Clones <strong>{variantReport.cloneCount}</strong>
                </span>
                <span>
                  Marks <strong>{variantReport.totalMarksMatch ? 'matched' : 'drifted'}</strong>
                </span>
              </div>
              {!variantReport.ok && (
                <ul>
                  {variantReport.issues.slice(0, 5).map((entry, index) => (
                    <li key={index}>{entry}</li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {/* Mode Toggle: Scratch vs Remix Variant / Targeted Weakness */}
          <div className="custom-gen-mode-tabs" role="tablist" aria-label="Generation mode">
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'scratch'}
              className={mode === 'scratch' ? 'selected' : ''}
              onClick={() => setMode('scratch')}
            >
              <Sparkles size={14} /> Brand-New Paper
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'variant'}
              className={mode === 'variant' ? 'selected' : ''}
              onClick={() => setMode('variant')}
              disabled={assessments.length === 0}
            >
              <RefreshCw size={14} /> Parallel Retake Variant
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'weakness'}
              className={mode === 'weakness' ? 'selected' : ''}
              onClick={() => setMode('weakness')}
              disabled={assessments.length === 0}
            >
              <Layers size={14} /> Targeted Weakness Drill
            </button>
          </div>

          {mode !== 'scratch' && assessments.length > 0 && (
            <Field
              label="Base on Existing Test"
              hint={
                mode === 'variant'
                  ? 'Reads your saved questions & criteria to build a fresh parallel retake with new numbers/scenarios.'
                  : 'Focuses specifically on harder sub-skills and criteria from your selected assessment.'
              }
            >
              <select
                value={baseAssessmentId}
                onChange={(e) => {
                  const id = e.target.value;
                  setBaseAssessmentId(id);
                  const found = assessments.find((a) => a.id === id);
                  if (found) {
                    const label = [found.subject_name, found.topic || found.title].filter(Boolean).join(' — ');
                    if (label) setSubjectAndTopics(label);
                    if (Number(found.total_marks) > 0) setTotalMarks(Number(found.total_marks));
                    if (Number(found.duration_minutes) > 0) setDurationMinutes(Number(found.duration_minutes));
                    const count = Number(found.question_count ?? found.questionCount);
                    if (count > 0) setQuestionCount(Math.max(1, Math.min(40, Math.round(count))));
                  }
                }}
              >
                {assessments.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.title} ({a.subject_name || 'General'} · {a.total_marks || 0} marks)
                  </option>
                ))}
              </select>
            </Field>
          )}

          {/* Simple 4-Field Core Grid */}
          <div className="custom-gen-grid">
            <Field label="1. Exam Board / Style">
              <select value={board} onChange={(e) => setBoard(e.target.value as any)}>
                {BOARD_OPTIONS.map((b) => (
                  <option key={b.value} value={b.value}>
                    {b.label}
                  </option>
                ))}
              </select>
            </Field>

            <Field label="2. Subject & Topics">
              <input
                required
                value={subjectAndTopics}
                onChange={(e) => setSubjectAndTopics(e.target.value)}
                placeholder="e.g. Calculus — Mathematical Induction & Telescoping Series"
              />
            </Field>

            <Field label="3. Total Marks & Duration">
              <div className="custom-gen-inline-pair">
                <label>
                  <span>Marks</span>
                  <input
                    type="number"
                    min={10}
                    max={200}
                    value={totalMarks}
                    onChange={(e) => setTotalMarks(Number(e.target.value) || 40)}
                  />
                </label>
                <label>
                  <span>Minutes</span>
                  <input
                    type="number"
                    min={10}
                    max={240}
                    value={durationMinutes}
                    onChange={(e) => setDurationMinutes(Number(e.target.value) || 60)}
                  />
                </label>
                <label>
                  <span>Questions</span>
                  <input
                    type="number"
                    min={1}
                    max={40}
                    value={questionCount}
                    onChange={(e) => setQuestionCount(Math.max(1, Math.min(40, Number(e.target.value) || 8)))}
                  />
                </label>
              </div>
            </Field>

            <Field label="4. Difficulty & Question Mix">
              <div className="custom-gen-diff-pills">
                {(['Standard', 'Rigorous / Honors'] as const).map((tier) => (
                  <button
                    key={tier}
                    type="button"
                    className={'custom-gen-pill ' + (difficulty === tier ? 'selected' : '')}
                    onClick={() => setDifficulty(tier)}
                  >
                    {tier}
                  </button>
                ))}
              </div>
              <div className="custom-gen-mix-checks">
                <label>
                  <input type="checkbox" checked={mixMcq} onChange={(e) => setMixMcq(e.target.checked)} /> MCQs
                </label>
                <label>
                  <input type="checkbox" checked={mixStructured} onChange={(e) => setMixStructured(e.target.checked)} />{' '}
                  Structured Multi-Part
                </label>
                <label>
                  <input type="checkbox" checked={mixProofs} onChange={(e) => setMixProofs(e.target.checked)} /> Proofs
                </label>
              </div>
            </Field>
          </div>

          <div className="custom-gen-options-row">
            <label>
              <input
                type="checkbox"
                checked={matchPastApproved}
                onChange={(e) => setMatchPastApproved(e.target.checked)}
              />
              <span>Match vetted past papers in Training Bank</span>
            </label>
            <label>
              <input
                type="checkbox"
                checked={includeDiagrams}
                onChange={(e) => setIncludeDiagrams(e.target.checked)}
              />
              <span>Auto-generate SVG diagrams &amp; graphs</span>
            </label>
            <label>
              <input
                type="checkbox"
                checked={includeStimuli}
                onChange={(e) => setIncludeStimuli(e.target.checked)}
              />
              <span>Write self-contained stimulus passages &amp; datasets</span>
            </label>
            <label>
              <input
                type="checkbox"
                checked={includeYouTube}
                onChange={(e) => setIncludeYouTube(e.target.checked)}
              />
              <span>Attach verified YouTube references</span>
            </label>
          </div>

          <div className="custom-gen-media-box">
            <div className="custom-gen-media-head">
              <div>
                <strong>Source stimulus (optional)</strong>
                <span>Paste a screenshot, drop an image, or add a video/YouTube link. The same prompt builds the paper around it.</span>
              </div>
            </div>
            <MediaStimulusUploader
              imageUrl={stimulusImage}
              videoUrl={stimulusVideo}
              caption={stimulusCaption}
              imageSize={stimulusSize}
              isSectionStimulus={pinStimulus}
              onChangeImageUrl={setStimulusImage}
              onChangeVideoUrl={setStimulusVideo}
              onChangeCaption={setStimulusCaption}
              onChangeImageSize={setStimulusSize}
              onChangeIsSectionStimulus={setPinStimulus}
            />
          </div>

          <div className="modal-actions">
            <Button type="button" variant="quiet" disabled={busy} onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy}>
              <Sparkles size={15} />
              {busy
                ? 'Generating sections & markscheme…'
                : mode === 'variant'
                  ? 'Generate Parallel Retake'
                  : mode === 'weakness'
                    ? 'Generate Weakness Drill'
                    : 'Generate & Open in Editor'}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}

function convertGeneratedExamToBuilderDraft(
  paper: GeneratedCustomExam,
  ctx: {
    board: string;
    difficulty: 'Standard' | 'Rigorous / Honors';
    subjects: any[];
    criteria: any[];
    subjectFallback?: string;
    stimulusImage?: string;
    stimulusVideo?: string;
    stimulusCaption?: string;
    pinStimulus?: boolean;
  },
): CustomPaperGeneratorDraft {
  const flatQuestions: any[] = [];
  const matchedSubject =
    ctx.subjects.find((s) =>
      String(paper.subject || '').toLowerCase().includes(String(s.name || '').toLowerCase()),
    )?.id ||
    ctx.subjectFallback ||
    '';

  const subjectCriteria = ctx.criteria.filter((c) => !matchedSubject || c.subject_id === matchedSubject);

  (paper.sections || []).forEach((sec, sIdx) => {
    flatQuestions.push({
      label: `Section ${sec.sectionNumber || sIdx + 1}`,
      prompt: sec.title || `Section ${String.fromCharCode(65 + sIdx)}`,
      source: sec.description || '',
      question_type: 'section',
      marks: 0,
      criteria: [],
      options: [],
      image_data_url: '',
      video_data_url: '',
      youtube_url: '',
      geogebra_config: '',
      reference_files: [],
    });

    (sec.questions || []).forEach((q: any, qIdx: number) => {
      const normalizedType =
        q.question_type === 'multiple_choice' || q.question_type === 'mcq'
          ? 'mcq'
          : q.question_type === 'numeric'
            ? 'numeric'
            : q.question_type === 'short'
              ? 'short'
              : 'long';

      const qMarks = Math.max(1, Math.round(Number(q.marks) || 4));
      const matchedCrit =
        subjectCriteria.find((c) =>
          q.criterion_name && String(c.name || '').toLowerCase().includes(String(q.criterion_name).toLowerCase()),
        ) || subjectCriteria[qIdx % Math.max(1, subjectCriteria.length)];

      const qSource = String(q.source || q.stimulus_text || '');
      flatQuestions.push({
        label: String(q.display_label || `${sIdx + 1}.${qIdx + 1}`),
        prompt: String(q.prompt || ''),
        question_type: normalizedType,
        marks: qMarks,
        options: Array.isArray(q.options) ? q.options : [],
        correct_option: normalizedType === 'mcq' && Array.isArray(q.options) && q.options.length ? 0 : undefined,
        proof_mode: q.question_type === 'proof' || ctx.difficulty === 'Rigorous / Honors',
        bloom_level: String(q.bloom_level || 'Apply'),
        answer_key: String(q.answer_key || ''),
        explanation: String(q.explanation || ''),
        source: qSource,
        image_data_url: String(q.image_data_url || ''),
        media_caption: String(q.media_caption || ''),
        video_data_url: '',
        youtube_url: String(q.youtube_url || ''),
        youtube_start: Number(q.youtube_start || 0) || 0,
        youtube_end: Number(q.youtube_end || 0) || 0,
        geogebra_config: '',
        reference_files: [],
        split_stimulus: Boolean(q.split_stimulus || q.image_data_url || qSource),
        criteria: matchedCrit ? [{ criterion_id: matchedCrit.id, max_marks: qMarks }] : [],
      });
    });
  });

  const firstTarget = flatQuestions.find(
    (q) => q.question_type !== 'section' && q.question_type !== 'content',
  );
  if (firstTarget) {
    const teacherImage = String(ctx.stimulusImage || '').trim();
    const teacherVideo = String(ctx.stimulusVideo || '').trim();
    if (teacherImage && !firstTarget.image_data_url) {
      firstTarget.image_data_url = teacherImage;
    }
    if (teacherVideo) {
      if (/^https?:\/\//i.test(teacherVideo)) {
        if (!firstTarget.youtube_url) firstTarget.youtube_url = teacherVideo;
      } else if (!firstTarget.video_data_url) {
        firstTarget.video_data_url = teacherVideo;
      }
    }
    if (ctx.stimulusCaption && !firstTarget.media_caption) {
      firstTarget.media_caption = ctx.stimulusCaption;
    }
    if ((teacherImage || teacherVideo || ctx.pinStimulus) && firstTarget.question_type !== 'section') {
      firstTarget.split_stimulus = true;
    }
  }

  const normalizedDifficulty = ctx.difficulty === 'Rigorous / Honors' ? 'Rigorous' : 'Standard';
  return {
    title: paper.title || `${paper.subject} (${ctx.board})`,
    subject_id: matchedSubject,
    subject_label: paper.subject || '',
    topic: paper.subject || '',
    grade: ctx.board,
    criteria_ids: subjectCriteria.map((c) => String(c.id || '')).filter(Boolean),
    instructions:
      (paper as any).instructions ||
      `Complete all sections cleanly. Total marks: ${paper.total_marks}. Duration: ${paper.duration_minutes} minutes.`,
    duration_minutes: Number(paper.duration_minutes) || 60,
    difficulty: normalizedDifficulty,
    board: ctx.board,
    target_marks: Number(paper.total_marks) || 40,
    blueprint: {
      difficulty: normalizedDifficulty,
      board: ctx.board,
      generated_at: new Date().toISOString(),
      ...(paper.psychometrics ? { psychometrics: paper.psychometrics } : {}),
    },
    questions: flatQuestions,
  };
}
