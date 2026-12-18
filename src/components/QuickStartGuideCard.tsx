import React, { useEffect, useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  FlaskConical,
  FolderUp,
  Palette,
  Sparkles,
  X,
} from 'lucide-react';
import { READY_MADE_PAPERS, type ReadyPaperPreset } from '../lib/readyMadePapers';

const DISMISS_KEY = 'papertrail:quickstart-dismissed:v1';
const DONE_KEY = 'papertrail:quickstart-steps:v1';

export type QuickStartStepId = 'sample_quiz' | 'ai_exam' | 'import_syllabus' | 'paint_theme';

export const SAMPLE_BIOLOGY_DRAFT = {
  title: 'Sample Biology Mini-Quiz — Cellular Respiration (10 marks)',
  subject: 'Biology',
  level: 'IB MYP 4–5',
  paper_type: 'Formative Quiz',
  duration_minutes: 20,
  instructions:
    'Answer all three questions in the spaces provided. Total: 10 raw marks. Show clear biological reasoning for full credit.',
  global_context: 'Scientific and technical innovation',
  status: 'draft',
  questions: [
    {
      id: 'sample-bio-q1',
      label: 'Q1',
      section_label: 'Section A · Core Recall',
      question_type: 'mcq',
      prompt: 'Which organelle is the primary site of aerobic ATP synthesis in eukaryotic cells?',
      options: ['Ribosome', 'Mitochondrion', 'Golgi apparatus', 'Lysosome'],
      correct_option: 1,
      marks: 2,
      max_marks: 2,
      command_term: 'Identify',
      criterion_label: 'Criterion A',
      ao_tag: 'AO1',
      answer_key: 'Mitochondrion — hosts the Krebs cycle and oxidative phosphorylation.',
      model_answer: 'B. Mitochondrion.',
      rubric: '2 marks for selecting Mitochondrion.',
      marking_notes: 'Accept exact selection only.',
      topic: 'Cellular respiration',
    },
    {
      id: 'sample-bio-q2',
      label: 'Q2',
      section_label: 'Section B · Short Explanation',
      question_type: 'short_answer',
      prompt:
        'Compare aerobic and anaerobic respiration in human muscle cells with reference to oxygen demand and end products.',
      marks: 4,
      max_marks: 4,
      command_term: 'Compare',
      criterion_label: 'Criterion A',
      ao_tag: 'AO2',
      answer_key:
        'Aerobic requires O2 and yields CO2 + H2O (~36–38 ATP). Anaerobic occurs without O2 and yields lactic acid (2 ATP).',
      model_answer:
        'Both processes break down glucose to release ATP. However, aerobic respiration requires oxygen and produces carbon dioxide, water, and a high ATP yield, whereas anaerobic respiration in muscle cells takes place without oxygen and produces lactic acid and only 2 ATP per glucose.',
      rubric:
        '1m similarity (glucose/ATP); 1m oxygen contrast; 1m end products contrast; 1m relative ATP yield.',
      marking_notes: 'Must address both types for full 4 marks.',
      topic: 'Aerobic vs anaerobic pathways',
    },
    {
      id: 'sample-bio-q3',
      label: 'Q3',
      section_label: 'Section C · Data Application',
      question_type: 'extended',
      prompt:
        'During a 400 m sprint, an athlete’s breathing rate remains elevated for several minutes after finishing. Explain why this happens using the concept of oxygen debt.',
      marks: 4,
      max_marks: 4,
      command_term: 'Explain',
      criterion_label: 'Criterion A',
      ao_tag: 'AO3',
      answer_key:
        'High-intensity sprint relies on anaerobic respiration → lactic acid builds up → extra O2 after exercise oxidizes lactic acid in the liver / restores ATP and glycogen.',
      model_answer:
        'During the sprint, oxygen delivery cannot match muscle demand, so cells rely on anaerobic respiration and accumulate lactic acid. Afterward, elevated breathing supplies extra oxygen (repaying the oxygen debt) to transport lactic acid to the liver where it is oxidized to carbon dioxide and water or converted back to glucose.',
      rubric:
        '1m oxygen supply < demand; 1m lactic acid accumulation; 1m extra oxygen intake post-exercise; 1m breakdown/oxidation in liver.',
      marking_notes: 'Award credit for EPOC terminology.',
      topic: 'Oxygen debt & recovery',
    },
  ],
};

export function QuickStartGuideCard({
  assessmentCount,
  onTrySampleQuiz,
  onOpenAiStudio,
  onOpenImport,
  onOpenPaletteStudio,
  onStartTour,
  onLaunchReadyPaper,
}: {
  assessmentCount: number;
  onTrySampleQuiz: () => void;
  onOpenAiStudio: () => void;
  onOpenImport: () => void;
  onOpenPaletteStudio: () => void;
  onStartTour?: () => void;
  onLaunchReadyPaper?: (preset: ReadyPaperPreset) => void;
}) {
  const [dismissed, setDismissed] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(DISMISS_KEY) === '1';
    } catch {
      return false;
    }
  });
  const [doneSteps, setDoneSteps] = useState<QuickStartStepId[]>(() => {
    try {
      const raw = window.localStorage.getItem(DONE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {}
    return [];
  });

  useEffect(() => {
    try {
      window.localStorage.setItem(DONE_KEY, JSON.stringify(doneSteps));
    } catch {}
  }, [doneSteps]);

  const markDone = (id: QuickStartStepId) => {
    setDoneSteps((prev) => (prev.includes(id) ? prev : [...prev, id]));
  };

  const dismiss = () => {
    setDismissed(true);
    try {
      window.localStorage.setItem(DISMISS_KEY, '1');
    } catch {}
  };

  const reopen = () => {
    setDismissed(false);
    try {
      window.localStorage.removeItem(DISMISS_KEY);
    } catch {}
  };

  if (dismissed) {
    return (
      <div className="qs-collapsed-bar">
        <span>Need a quick guided tour or sample paper?</span>
        <button type="button" className="chatbot-subtle-link" onClick={reopen}>
          Show Quick-Start Launchpad
        </button>
      </div>
    );
  }

  const cards: Array<{
    id: QuickStartStepId;
    badge: string;
    title: string;
    desc: string;
    cta: string;
    Icon: React.ComponentType<{ size?: number }>;
    action: () => void;
    primary?: boolean;
  }> = [
    {
      id: 'sample_quiz',
      badge: '10 sec test',
      title: 'Try Sample Biology Quiz',
      desc: 'Opens a ready-to-edit 10-mark paper (MCQ + short + extended + mark schemes) straight in Builder.',
      cta: 'Open sample quiz',
      Icon: FlaskConical,
      primary: true,
      action: () => {
        markDone('sample_quiz');
        onTrySampleQuiz();
      },
    },
    {
      id: 'ai_exam',
      badge: 'Works offline too',
      title: 'Build a 72-Mark Exam',
      desc: 'Write a plain-English brief in AI Studio. Exact marks guaranteed online or offline.',
      cta: 'Launch AI Studio',
      Icon: Sparkles,
      action: () => {
        markDone('ai_exam');
        onOpenAiStudio();
      },
    },
    {
      id: 'import_syllabus',
      badge: 'CSV · JSON · ZIP',
      title: 'Import Syllabus / ZIP',
      desc: 'Batch-import past papers, documents, or structured JSON blueprints into your workspace.',
      cta: 'Open Import Center',
      Icon: FolderUp,
      action: () => {
        markDone('import_syllabus');
        onOpenImport();
      },
    },
    {
      id: 'paint_theme',
      badge: 'Visual canvas',
      title: 'Paint a Custom Theme',
      desc: 'Smudge and blend organic color blocks to craft an accessible, WCAG-checked workspace palette.',
      cta: 'Open Color Canvas',
      Icon: Palette,
      action: () => {
        markDone('paint_theme');
        onOpenPaletteStudio();
      },
    },
  ];

  const completedCount = doneSteps.length;

  return (
    <section className="qs-card pt-stagger-in" aria-label="Quick-Start Launchpad">
      <div className="qs-head">
        <div>
          <div className="eyebrow">
            QUICK-START LAUNCHPAD · {completedCount}/4 EXPLORED
            {assessmentCount === 0 ? ' · START HERE' : ''}
          </div>
          <h2>Jump straight into testing Papertrail</h2>
          <p>
            Pick any path below — try a pre-built quiz, generate an exact-mark exam (even offline),
            import your syllabus, or paint a custom color palette.
          </p>
        </div>
        <div className="qs-head-actions">
          {onStartTour && (
            <button
              type="button"
              className="qs-tour-btn"
              onClick={onStartTour}
              data-testid="open-quickstart-tour-btn"
            >
              60-sec tour
            </button>
          )}
          <button
            type="button"
            className="icon-button qs-dismiss"
            aria-label="Hide Quick-Start Launchpad"
            onClick={dismiss}
            title="Hide for now (you can bring it back anytime)"
          >
            <X size={16} />
          </button>
        </div>
      </div>

      <div className="qs-progress-track" aria-hidden="true">
        <div
          className="qs-progress-fill"
          style={{ width: `${Math.max(8, (completedCount / cards.length) * 100)}%` }}
        />
      </div>

      <div className="qs-grid">
        {cards.map((c) => {
          const isDone = doneSteps.includes(c.id);
          const Icon = c.Icon;
          return (
            <button
              key={c.id}
              type="button"
              className={`qs-item ${c.primary ? 'is-primary' : ''} ${isDone ? 'is-done' : ''}`}
              onClick={c.action}
            >
              <div className="qs-item-top">
                <span className="qs-icon-wrap" aria-hidden="true">
                  <Icon size={16} />
                </span>
                <span className="qs-badge">
                  {isDone ? (
                    <>
                      <CheckCircle2 size={12} /> Done
                    </>
                  ) : (
                    c.badge
                  )}
                </span>
              </div>
              <strong>{c.title}</strong>
              <p>{c.desc}</p>
              <span className="qs-cta">
                {c.cta} <ArrowRight size={13} />
              </span>
            </button>
          );
        })}
      </div>

      {onLaunchReadyPaper && (
        <div className="qs-ready-shelf">
          <div className="qs-ready-head">
            <span className="eyebrow">READY-TO-MAKE PAPERS · ONE CLICK</span>
            <span className="qs-ready-hint">Board-aligned · auto stimuli · saved when done</span>
          </div>
          <div className="qs-ready-grid">
            {READY_MADE_PAPERS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                className="qs-ready-card"
                onClick={() => onLaunchReadyPaper(preset)}
              >
                <strong>{preset.title}</strong>
                <span>{preset.subtitle}</span>
                <small>
                  {preset.board} · {preset.programme} · {preset.count} items
                </small>
              </button>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
