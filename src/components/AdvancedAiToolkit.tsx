import React, { useMemo, useState } from 'react';
import { CheckCircle2, Copy, FilePlus2, FileText, Play, Sparkles } from 'lucide-react';
import { Button, Field, Notice } from './UI';
import {
  buildMcqDistractors,
  deriveRubric,
  differentiatePaper,
  generateReportComment,
  generateStudyPlan,
  reviewItemQuality,
  rewriteForAccessibility,
  scanCollusion,
  transcriptToInsights,
  translatePaper,
  type AdvancedAiResponse,
} from '../lib/advancedAiClient';

type ToolId =
  | 'review'
  | 'differentiate'
  | 'mcq'
  | 'collusion'
  | 'accessibility'
  | 'translate'
  | 'study-plan'
  | 'rubric'
  | 'report-comment'
  | 'transcript';

const TOOLS: Array<{ id: ToolId; title: string; blurb: string; teacherOnly?: boolean }> = [
  { id: 'review', title: 'Item Quality Review', blurb: 'Psychometric audit of prompts, marks and markschemes with fixes.', teacherOnly: true },
  { id: 'differentiate', title: 'Tiered Differentiation', blurb: 'Support, core and extension versions of the same paper.', teacherOnly: true },
  { id: 'mcq', title: 'MCQ Distractor Builder', blurb: 'Generate or audit MCQ options mapped to misconceptions.', teacherOnly: true },
  { id: 'collusion', title: 'Collusion Signal Scan', blurb: 'Local similarity scan plus cautious AI interpretation.', teacherOnly: true },
  { id: 'accessibility', title: 'Accessibility Rewrite', blurb: 'Rewrite items for dyslexia, ADHD, EAL or visual access without lowering rigor.' },
  { id: 'translate', title: 'Paper Translation', blurb: 'Translate papers while preserving marks, structure and command terms.' },
  { id: 'study-plan', title: 'Study Plan From Attempts', blurb: 'Diagnose weak topics and schedule retrieval-practice sessions.' },
  { id: 'rubric', title: 'Rubric From Paper', blurb: 'Derive analytic criteria, level descriptors and question mapping.', teacherOnly: true },
  { id: 'report-comment', title: 'Report Card Comment', blurb: 'Evidence-based student and parent comments without grade inflation.', teacherOnly: true },
  { id: 'transcript', title: 'Transcript → Exam Insights', blurb: 'Turn lesson notes or transcripts into concepts, misconceptions and questions.' },
];

const BOARDS = [
  'IB MYP',
  'IB DP SL',
  'IB DP HL',
  'Cambridge IGCSE',
  'Cambridge A-Level',
  'CBSE Class 10–12',
  'Common Core',
  'General',
];

const SAMPLE_QUESTIONS = JSON.stringify(
  [
    {
      label: 'Q1',
      question_type: 'short',
      prompt: 'Explain how increasing temperature affects the rate of photosynthesis.',
      source:
        'A student measures oxygen production at 15°C, 25°C and 35°C. Mean bubbles per minute: 12, 28 and 19.',
      marks: 4,
      answer_key:
        '1 mark: enzyme activity rises with temperature; 1 mark: more enzyme–substrate collisions; 1 mark: above optimum enzymes denature; 1 mark: active site changes shape reducing rate.',
      explanation: 'Link temperature to enzyme kinetics and the limiting factor.',
      bloom_level: 'Understand',
    },
    {
      label: 'Q2',
      question_type: 'multiple_choice',
      prompt: 'Which statement best explains why the rate falls above 25°C?',
      options: ['Enzymes denature', 'Light is no longer absorbed', 'Stomata close permanently', 'Water stops diffusing'],
      marks: 1,
      answer_key: 'A — Enzymes denature, changing the active site shape.',
      explanation: 'High temperature breaks bonds holding enzyme tertiary structure.',
      bloom_level: 'Understand',
    },
  ],
  null,
  2,
);

const SAMPLE_SUBMISSIONS = JSON.stringify(
  [
    {
      student_id: 's1',
      student_name: 'Student A',
      responses: [
        {
          question_id: 'Q1',
          answer:
            'Increasing temperature raises enzyme activity because particles collide more often. Above the optimum the enzyme denatures and the active site changes shape so fewer substrate molecules bind.',
        },
      ],
    },
    {
      student_id: 's2',
      student_name: 'Student B',
      responses: [
        {
          question_id: 'Q1',
          answer:
            'Increasing temperature raises enzyme activity because particles collide more often. Above the optimum the enzyme denatures and the active site changes shape so fewer substrate molecules bind.',
        },
      ],
    },
  ],
  null,
  2,
);

const SAMPLE_ATTEMPTS = JSON.stringify(
  [
    {
      title: 'Cell Biology Unit Test',
      marks_awarded: 31,
      max_marks: 50,
      score_percent: 62,
      responses: [
        { topic: 'Enzymes', command_term: 'Explain', max_marks: 4, awarded_marks: 1, error_tag: 'Did not mention denaturation' },
        { topic: 'Photosynthesis', command_term: 'Evaluate', max_marks: 6, awarded_marks: 5, error_tag: '' },
        { topic: 'Cell Transport', command_term: 'Compare', max_marks: 5, awarded_marks: 2, error_tag: 'Confused osmosis and diffusion' },
      ],
    },
  ],
  null,
  2,
);

const SAMPLE_ASSESSMENTS = JSON.stringify(
  [
    {
      title: 'Cell Biology Test',
      marks_awarded: 32,
      max_marks: 50,
      criteria: [
        { name: 'Knowledge & Understanding', awarded: 14, max: 20 },
        { name: 'Application', awarded: 10, max: 18 },
        { name: 'Analysis & Evaluation', awarded: 8, max: 12 },
      ],
    },
  ],
  null,
  2,
);

function parseJsonInput(raw: string, label: string, expectArray: boolean): any {
  const text = String(raw || '').trim();
  if (!text) throw new Error(`${label} is required.`);
  let parsed: any;
  try {
    parsed = JSON.parse(text);
  } catch (err: any) {
    throw new Error(`${label} is not valid JSON${err?.message ? `: ${err.message}` : '.'}`);
  }
  if (expectArray && !Array.isArray(parsed)) {
    throw new Error(`${label} must be a JSON array.`);
  }
  return parsed;
}

function toBuilderQuestions(raw: any[]): any[] {
  return raw.map((q, idx) => ({
    label: String(q?.label || q?.display_label || `Q${idx + 1}`),
    prompt: String(q?.prompt || ''),
    source: String(q?.source || q?.stimulus_text || ''),
    question_type: String(q?.question_type || 'short'),
    marks: Number(q?.marks || 4) || 4,
    options: Array.isArray(q?.options) ? q.options : [],
    answer_key: String(q?.answer_key || ''),
    explanation: String(q?.explanation || ''),
    bloom_level: String(q?.bloom_level || ''),
    media_caption: String(q?.media_caption || ''),
  }));
}

export function AdvancedAiToolkit({
  onInsertDraftQuestions,
  canUseTeacherTools = true,
  defaultSubject = '',
}: {
  onInsertDraftQuestions?: (questions: any[], meta?: any) => void;
  canUseTeacherTools?: boolean;
  defaultSubject?: string;
}) {
  const tools = useMemo(() => TOOLS.filter((t) => !t.teacherOnly || canUseTeacherTools), [canUseTeacherTools]);
  const [activeTool, setActiveTool] = useState<ToolId>(tools[0]?.id || 'accessibility');
  const [board, setBoard] = useState('IB MYP');
  const [subject, setSubject] = useState(defaultSubject || 'Biology');
  const [programme, setProgramme] = useState('MYP 4–5');
  const [preferredProvider, setPreferredProvider] = useState('auto');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<(AdvancedAiResponse & { tool: ToolId }) | null>(null);
  const [copied, setCopied] = useState(false);
  const [selectedTier, setSelectedTier] = useState('core');
  const [fields, setFields] = useState<Record<string, string>>({
    questionsJson: SAMPLE_QUESTIONS,
    itemsJson: SAMPLE_QUESTIONS,
    submissionsJson: SAMPLE_SUBMISSIONS,
    attemptsJson: SAMPLE_ATTEMPTS,
    assessmentsJson: SAMPLE_ASSESSMENTS,
    threshold: '35',
    supportProfile: 'dyslexia',
    targetLanguage: 'Spanish',
    keepCommandTerms: 'true',
    mcqPrompt: 'Which statement best explains why the rate of photosynthesis falls above the optimum temperature?',
    mcqAnswer: 'Enzymes denature and the active site changes shape.',
    mcqOptions: '',
    mcqMode: 'generate',
    mcqMarks: '1',
    daysUntilExam: '14',
    sessionsPerWeek: '4',
    sessionMinutes: '45',
    studentName: '',
    studyGoal: 'Improve extended-response evaluation marks',
    levelCount: '4',
    tone: 'balanced',
    audience: 'student',
    teacherNotes: '',
    transcript: '',
    transcriptCount: '5',
    strictness: 'standard',
  });

  const setField = (key: string, value: string) => setFields((prev) => ({ ...prev, [key]: value }));
  const activeDef = tools.find((t) => t.id === activeTool) || tools[0];
  const common = {
    subject: subject.trim() || undefined,
    board: board.trim() || undefined,
    programme: programme.trim() || undefined,
    preferredProvider: preferredProvider as any,
  };

  const runActiveTool = async () => {
    setBusy(true);
    setError('');
    setResult(null);
    try {
      const f = fields;
      let data: AdvancedAiResponse;
      switch (activeTool) {
        case 'review':
          data = await reviewItemQuality({
            ...common,
            items: parseJsonInput(f.questionsJson, 'Questions JSON', true),
            strictness: f.strictness || 'standard',
          });
          break;
        case 'differentiate':
          data = await differentiatePaper({
            ...common,
            questions: parseJsonInput(f.questionsJson, 'Questions JSON', true),
            classNotes: f.teacherNotes?.trim() || undefined,
          });
          break;
        case 'mcq': {
          const prompt = String(f.mcqPrompt || '').trim();
          if (prompt.length < 8) throw new Error('Enter a multiple-choice question stem first.');
          data = await buildMcqDistractors({
            ...common,
            mode: f.mcqMode === 'audit' ? 'audit' : 'generate',
            question: {
              prompt,
              answer_key: f.mcqAnswer?.trim() || undefined,
              options: f.mcqOptions?.trim()
                ? f.mcqOptions
                    .split('\n')
                    .map((line) => line.trim())
                    .filter(Boolean)
                : undefined,
              marks: Number(f.mcqMarks) || 1,
              subject: subject.trim() || undefined,
            },
            count: 4,
          });
          break;
        }
        case 'collusion': {
          const percent = Math.max(10, Math.min(95, Number(f.threshold) || 35));
          data = await scanCollusion({
            ...common,
            submissions: parseJsonInput(f.submissionsJson, 'Submissions JSON', true),
            threshold: percent / 100,
          });
          break;
        }
        case 'accessibility':
          data = await rewriteForAccessibility({
            ...common,
            items: parseJsonInput(f.itemsJson, 'Items JSON', true),
            supportProfile: f.supportProfile || 'general',
          });
          break;
        case 'translate':
          data = await translatePaper({
            ...common,
            questions: parseJsonInput(f.questionsJson, 'Questions JSON', true),
            targetLanguage: f.targetLanguage?.trim() || 'Spanish',
            keepCommandTermsEnglish: f.keepCommandTerms !== 'false',
          });
          break;
        case 'study-plan':
          data = await generateStudyPlan({
            ...common,
            attempts: parseJsonInput(f.attemptsJson, 'Attempts JSON', true),
            daysUntilExam: Number(f.daysUntilExam) || 14,
            sessionsPerWeek: Number(f.sessionsPerWeek) || 4,
            sessionMinutes: Number(f.sessionMinutes) || 45,
            student: {
              name: f.studentName?.trim() || undefined,
              goal: f.studyGoal?.trim() || undefined,
            },
          });
          break;
        case 'rubric':
          data = await deriveRubric({
            ...common,
            questions: parseJsonInput(f.questionsJson, 'Questions JSON', true),
            levelCount: Number(f.levelCount) || 4,
          });
          break;
        case 'report-comment':
          data = await generateReportComment({
            ...common,
            assessments: parseJsonInput(f.assessmentsJson, 'Assessments JSON', true),
            tone: (f.tone as any) || 'balanced',
            audience: f.audience === 'parent' ? 'parent' : 'student',
            notes: f.teacherNotes?.trim() || undefined,
            student: { name: f.studentName?.trim() || undefined },
          });
          break;
        case 'transcript': {
          const transcript = String(f.transcript || '').trim();
          if (transcript.length < 60) throw new Error('Paste at least a paragraph (60+ characters) of transcript or notes.');
          data = await transcriptToInsights({
            ...common,
            transcript,
            count: Number(f.transcriptCount) || 5,
          });
          break;
        }
        default:
          throw new Error('Unsupported tool.');
      }
      setResult({ ...data, tool: activeTool });
      if (Array.isArray(data?.tiers) && data.tiers.length) {
        const preferredTier = data.tiers.find((t: any) => t?.tier === 'core') ? 'core' : String(data.tiers[0]?.tier || '');
        setSelectedTier(preferredTier);
      }
    } catch (err: any) {
      setError(err?.message || 'The advanced AI tool could not complete this request.');
    } finally {
      setBusy(false);
    }
  };

  const copyResult = async () => {
    if (!result) return;
    try {
      await navigator.clipboard.writeText(JSON.stringify(result, null, 2));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard unavailable — user can still select the JSON.
    }
  };

  const insertQuestions = (questions: any[], title: string) => {
    if (!onInsertDraftQuestions || !Array.isArray(questions) || !questions.length) return;
    onInsertDraftQuestions(toBuilderQuestions(questions), {
      title: title || `${activeDef?.title || 'AI Toolkit'} draft`,
      subject: subject.trim() || 'General',
    });
  };

  const insertableQuestions = useMemo(() => {
    if (!result) return [] as any[];
    if (result.tool === 'transcript' && Array.isArray(result.exam_questions)) return result.exam_questions;
    if (result.tool === 'translate' && Array.isArray(result.questions)) return result.questions;
    if (result.tool === 'differentiate' && Array.isArray(result.tiers)) {
      const tier = result.tiers.find((t: any) => t?.tier === selectedTier) || result.tiers[0];
      return Array.isArray(tier?.questions) ? tier.questions : [];
    }
    if (result.tool === 'accessibility' && Array.isArray(result.items)) {
      return result.items.map((it: any) => ({
        label: it.label || it.question_id,
        prompt: it.rewritten_prompt,
        source: it.rewritten_source,
        options: it.rewritten_options,
        marks: it.marks,
        answer_key: it.answer_key,
        question_type: 'short',
      }));
    }
    return [];
  }, [result, selectedTier]);

  return (
    <div className="page-stack advanced-toolkit">
      <section className="section-card">
        <div className="section-heading">
          <div>
            <div className="eyebrow">ADVANCED ASSESSMENT INTELLIGENCE</div>
            <h2>Power tools for item quality, inclusion, integrity, translation & planning</h2>
            <p>
              Every tool runs through the multi-provider AI gateway (Gemini, OpenAI, Mistral with automatic fallback).
              Collusion scanning computes local similarity first and never treats a signal as proof.
            </p>
          </div>
          <div className="advanced-common-grid">
            <Field label="Board">
              <select value={board} onChange={(e) => setBoard(e.target.value)}>
                {BOARDS.map((b) => (
                  <option key={b} value={b}>
                    {b}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Subject">
              <input value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="e.g. Biology" />
            </Field>
            <Field label="Programme">
              <input value={programme} onChange={(e) => setProgramme(e.target.value)} placeholder="e.g. IB DP HL" />
            </Field>
            <Field label="AI provider routing">
              <select value={preferredProvider} onChange={(e) => setPreferredProvider(e.target.value)}>
                <option value="auto">Auto (best available)</option>
                <option value="gemini">Gemini</option>
                <option value="openai">OpenAI</option>
                <option value="mistral">Mistral</option>
              </select>
            </Field>
          </div>
        </div>
      </section>

      <div className="advanced-toolkit-layout">
        <aside className="advanced-tool-list" aria-label="Advanced AI tools">
          {tools.map((tool) => (
            <button
              key={tool.id}
              type="button"
              className={`advanced-tool-btn${activeTool === tool.id ? ' active' : ''}`}
              onClick={() => {
                setActiveTool(tool.id);
                setError('');
                setResult(null);
              }}
            >
              <strong>{tool.title}</strong>
              <small>{tool.blurb}</small>
            </button>
          ))}
        </aside>

        <section className="section-card advanced-tool-panel">
          <div className="section-heading">
            <div>
              <div className="eyebrow">TOOL</div>
              <h3>{activeDef?.title}</h3>
              <p>{activeDef?.blurb}</p>
            </div>
            <Button type="button" onClick={() => void runActiveTool()} disabled={busy}>
              <Sparkles size={15} /> {busy ? 'Running…' : 'Run tool'}
            </Button>
          </div>

          {error && (
            <Notice tone="error" onClose={() => setError('')}>
              {error}
            </Notice>
          )}

          <div className="advanced-tool-form">
            {(activeTool === 'review' || activeTool === 'differentiate' || activeTool === 'translate' || activeTool === 'rubric') && (
              <Field
                label="Questions JSON array"
                hint="Paste questions from the Builder/export, or edit the sample. Each item needs at least prompt and marks."
              >
                <textarea
                  rows={12}
                  value={fields.questionsJson}
                  onChange={(e) => setField('questionsJson', e.target.value)}
                  spellCheck={false}
                />
              </Field>
            )}

            {activeTool === 'review' && (
              <Field label="Review strictness">
                <select value={fields.strictness} onChange={(e) => setField('strictness', e.target.value)}>
                  <option value="standard">Standard</option>
                  <option value="strict">Strict (board-examiner)</option>
                  <option value="high_stakes">High-stakes / external exam</option>
                </select>
              </Field>
            )}

            {activeTool === 'differentiate' && (
              <Field label="Class notes (optional)" hint="E.g. mixed EAL class, one student uses a reader, extension for early finishers.">
                <textarea
                  rows={3}
                  value={fields.teacherNotes}
                  onChange={(e) => setField('teacherNotes', e.target.value)}
                  placeholder="Optional context about the class or access arrangements..."
                />
              </Field>
            )}

            {activeTool === 'mcq' && (
              <>
                <Field label="Question stem">
                  <textarea
                    rows={3}
                    value={fields.mcqPrompt}
                    onChange={(e) => setField('mcqPrompt', e.target.value)}
                    placeholder="Write or paste the multiple-choice stem..."
                  />
                </Field>
                <div className="advanced-two-col">
                  <Field label="Mode">
                    <select value={fields.mcqMode} onChange={(e) => setField('mcqMode', e.target.value)}>
                      <option value="generate">Generate / improve options</option>
                      <option value="audit">Audit existing options</option>
                    </select>
                  </Field>
                  <Field label="Marks">
                    <input
                      type="number"
                      min={1}
                      max={5}
                      value={fields.mcqMarks}
                      onChange={(e) => setField('mcqMarks', e.target.value)}
                    />
                  </Field>
                </div>
                <Field label="Intended answer / answer key (optional)">
                  <textarea
                    rows={2}
                    value={fields.mcqAnswer}
                    onChange={(e) => setField('mcqAnswer', e.target.value)}
                    placeholder="The correct answer or concept the key must test..."
                  />
                </Field>
                <Field label="Existing options (optional, one per line)">
                  <textarea
                    rows={4}
                    value={fields.mcqOptions}
                    onChange={(e) => setField('mcqOptions', e.target.value)}
                    placeholder={'A. ...\nB. ...\nC. ...\nD. ...'}
                  />
                </Field>
              </>
            )}

            {activeTool === 'collusion' && (
              <>
                <Field
                  label="Submissions JSON array"
                  hint="Each submission: { student_id, student_name, responses: [{ question_id, answer }] }."
                >
                  <textarea
                    rows={12}
                    value={fields.submissionsJson}
                    onChange={(e) => setField('submissionsJson', e.target.value)}
                    spellCheck={false}
                  />
                </Field>
                <Field label="Similarity threshold (%)" hint="Pairs scoring at or above this threshold are listed for teacher review.">
                  <input
                    type="number"
                    min={10}
                    max={95}
                    value={fields.threshold}
                    onChange={(e) => setField('threshold', e.target.value)}
                  />
                </Field>
              </>
            )}

            {activeTool === 'accessibility' && (
              <>
                <Field label="Support profile">
                  <select
                    value={fields.supportProfile}
                    onChange={(e) => setField('supportProfile', e.target.value)}
                  >
                    <option value="dyslexia">Dyslexia / reading access</option>
                    <option value="adhd">ADHD / attention & chunking</option>
                    <option value="visual">Visual impairment / low vision</option>
                    <option value="eal">EAL / additional language</option>
                    <option value="general">General accessibility</option>
                  </select>
                </Field>
                <Field label="Items JSON array">
                  <textarea
                    rows={12}
                    value={fields.itemsJson}
                    onChange={(e) => setField('itemsJson', e.target.value)}
                    spellCheck={false}
                  />
                </Field>
              </>
            )}

            {activeTool === 'translate' && (
              <div className="advanced-two-col">
                <Field label="Target language">
                  <input
                    value={fields.targetLanguage}
                    onChange={(e) => setField('targetLanguage', e.target.value)}
                    placeholder="e.g. Spanish, French, Arabic, Mandarin"
                  />
                </Field>
                <Field label="Command terms">
                  <select
                    value={fields.keepCommandTerms}
                    onChange={(e) => setField('keepCommandTerms', e.target.value)}
                  >
                    <option value="true">Keep English command terms + gloss</option>
                    <option value="false">Translate command terms</option>
                  </select>
                </Field>
              </div>
            )}

            {activeTool === 'study-plan' && (
              <>
                <div className="advanced-two-col">
                  <Field label="Student name (optional)">
                    <input
                      value={fields.studentName}
                      onChange={(e) => setField('studentName', e.target.value)}
                      placeholder="First name or initials"
                    />
                  </Field>
                  <Field label="Goal (optional)">
                    <input
                      value={fields.studyGoal}
                      onChange={(e) => setField('studyGoal', e.target.value)}
                      placeholder="e.g. Raise evaluation marks"
                    />
                  </Field>
                </div>
                <div className="advanced-three-col">
                  <Field label="Days until exam">
                    <input
                      type="number"
                      min={1}
                      max={120}
                      value={fields.daysUntilExam}
                      onChange={(e) => setField('daysUntilExam', e.target.value)}
                    />
                  </Field>
                  <Field label="Sessions / week">
                    <input
                      type="number"
                      min={1}
                      max={7}
                      value={fields.sessionsPerWeek}
                      onChange={(e) => setField('sessionsPerWeek', e.target.value)}
                    />
                  </Field>
                  <Field label="Minutes / session">
                    <input
                      type="number"
                      min={15}
                      max={180}
                      value={fields.sessionMinutes}
                      onChange={(e) => setField('sessionMinutes', e.target.value)}
                    />
                  </Field>
                </div>
                <Field label="Attempts JSON array" hint="Paste exported attempt/response data with topic, marks and error tags.">
                  <textarea
                    rows={10}
                    value={fields.attemptsJson}
                    onChange={(e) => setField('attemptsJson', e.target.value)}
                    spellCheck={false}
                  />
                </Field>
              </>
            )}

            {activeTool === 'rubric' && (
              <Field label="Number of achievement levels">
                <select value={fields.levelCount} onChange={(e) => setField('levelCount', e.target.value)}>
                  <option value="3">3 levels</option>
                  <option value="4">4 levels</option>
                  <option value="5">5 levels</option>
                  <option value="6">6 levels</option>
                </select>
              </Field>
            )}

            {activeTool === 'report-comment' && (
              <>
                <div className="advanced-three-col">
                  <Field label="Student name (optional)">
                    <input
                      value={fields.studentName}
                      onChange={(e) => setField('studentName', e.target.value)}
                      placeholder="First name"
                    />
                  </Field>
                  <Field label="Tone">
                    <select value={fields.tone} onChange={(e) => setField('tone', e.target.value)}>
                      <option value="encouraging">Encouraging</option>
                      <option value="balanced">Balanced</option>
                      <option value="direct">Direct</option>
                    </select>
                  </Field>
                  <Field label="Audience">
                    <select value={fields.audience} onChange={(e) => setField('audience', e.target.value)}>
                      <option value="student">Student</option>
                      <option value="parent">Parent / guardian</option>
                    </select>
                  </Field>
                </div>
                <Field label="Assessments JSON array">
                  <textarea
                    rows={10}
                    value={fields.assessmentsJson}
                    onChange={(e) => setField('assessmentsJson', e.target.value)}
                    spellCheck={false}
                  />
                </Field>
                <Field label="Teacher notes (optional)">
                  <textarea
                    rows={2}
                    value={fields.teacherNotes}
                    onChange={(e) => setField('teacherNotes', e.target.value)}
                    placeholder="Observed effort, participation or context that the comment may reference."
                  />
                </Field>
              </>
            )}

            {activeTool === 'transcript' && (
              <>
                <div className="advanced-two-col">
                  <Field label="Questions to generate">
                    <input
                      type="number"
                      min={2}
                      max={12}
                      value={fields.transcriptCount}
                      onChange={(e) => setField('transcriptCount', e.target.value)}
                    />
                  </Field>
                </div>
                <Field label="Lesson transcript or notes" hint="Paste at least a paragraph (60+ characters).">
                  <textarea
                    rows={12}
                    value={fields.transcript}
                    onChange={(e) => setField('transcript', e.target.value)}
                    placeholder="Paste a lesson transcript, lecture notes, or textbook excerpt..."
                  />
                </Field>
              </>
            )}
          </div>

          {result && (
            <div className="advanced-result">
              <div className="divider" />
              <div className="advanced-result-head">
                <div>
                  <div className="eyebrow">RESULT</div>
                  <strong>
                    {result.tool === 'collusion'
                      ? result.summary || 'Similarity scan complete'
                      : result.title || activeDef?.title || 'Tool output'}
                  </strong>
                  <div className="advanced-meta">
                    {result.provider ? `Provider: ${result.provider}` : 'Local deterministic engine'}
                    {result.model ? ` · ${result.model}` : ''}
                    {result.fallbackTriggered ? ' · fallback provider used' : ''}
                  </div>
                </div>
                <div className="advanced-result-actions">
                  {result.tool === 'differentiate' && Array.isArray(result.tiers) && result.tiers.length > 0 && (
                    <select value={selectedTier} onChange={(e) => setSelectedTier(e.target.value)}>
                      {result.tiers.map((t: any) => (
                        <option key={t.tier} value={t.tier}>
                          {t.label || t.tier}
                        </option>
                      ))}
                    </select>
                  )}
                  {onInsertDraftQuestions && insertableQuestions.length > 0 && (
                    <Button
                      type="button"
                      onClick={() =>
                        insertQuestions(
                          insertableQuestions,
                          result.title || `${activeDef?.title || 'AI Toolkit'} (${selectedTier})`,
                        )
                      }
                    >
                      <FilePlus2 size={14} /> Send {insertableQuestions.length} question(s) to Builder
                    </Button>
                  )}
                  <Button type="button" onClick={() => void copyResult()}>
                    {copied ? <CheckCircle2 size={14} /> : <Copy size={14} />} {copied ? 'Copied' : 'Copy JSON'}
                  </Button>
                </div>
              </div>

              {result.tool === 'collusion' && (
                <div className="advanced-collusion-list">
                  {(result.signals || []).length === 0 ? (
                    <div className="tip-strip">
                      <div className="tip-icon">
                        <CheckCircle2 size={16} />
                      </div>
                      <div>
                        <strong>No pairs above threshold</strong>
                        <span>
                          The local similarity scan found no answer pairs scoring at or above {result.thresholdPercent}%.
                        </span>
                      </div>
                    </div>
                  ) : (
                    (result.signals || []).map((signal: any) => (
                      <div key={signal.pair_key} className="advanced-collusion-card">
                        <div className="advanced-collusion-head">
                          <strong>
                            {signal.student_a_name} ↔ {signal.student_b_name}
                          </strong>
                          <span className={`advanced-risk-pill risk-${signal.risk_level}`}>
                            {signal.similarity_score}% · {signal.risk_level} risk
                          </span>
                        </div>
                        <p>{signal.interpretation}</p>
                        {Array.isArray(signal.question_matches) && signal.question_matches.length > 0 && (
                          <ul>
                            {signal.question_matches.slice(0, 4).map((m: any) => (
                              <li key={m.question_id}>
                                <strong>{m.question_id}:</strong> {m.similarity_percent}% similarity
                                {m.shared_phrases?.length ? ` — shared phrasing: “${m.shared_phrases.slice(0, 2).join(' / ')}”` : ''}
                              </li>
                            ))}
                          </ul>
                        )}
                        {Array.isArray(signal.verification_steps) && signal.verification_steps.length > 0 && (
                          <div>
                            <small className="muted">Verification steps:</small>
                            <ul>
                              {signal.verification_steps.map((step: string, idx: number) => (
                                <li key={idx}>{step}</li>
                              ))}
                            </ul>
                          </div>
                        )}
                        <small className="muted">{signal.recommended_action}</small>
                      </div>
                    ))
                  )}
                  {result.aiError && <small className="muted">AI interpretation unavailable: {result.aiError}</small>}
                </div>
              )}

              {result.tool !== 'collusion' && (
                <pre className="advanced-result-json">{JSON.stringify(result, null, 2)}</pre>
              )}
              {result.tool === 'collusion' && (
                <details className="advanced-result-details">
                  <summary>
                    <FileText size={13} /> View full JSON output
                  </summary>
                  <pre className="advanced-result-json">{JSON.stringify(result, null, 2)}</pre>
                </details>
              )}
            </div>
          )}

          {!result && !busy && (
            <div className="advanced-empty-hint">
              <Play size={14} /> Fill the fields and run the tool. Results can be copied as JSON or sent straight to the
              Paper Builder where applicable.
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
