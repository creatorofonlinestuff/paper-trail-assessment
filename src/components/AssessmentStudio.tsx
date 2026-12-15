import React, { useState } from 'react';
import { Plus, Trash2, ArrowUp, ArrowDown, Sparkles, Layers, FileText, Check, Settings2, Eye } from 'lucide-react';
import { Button, Field } from './UI';
import { MediaStimulusUploader } from './MediaStimulusUploader';

export function AssessmentStudio({
  assessmentTitle = 'Untitled Assessment',
  subject = 'Mathematics',
  grade = 'IB DP HL',
  sections = [],
  questions = [],
  onChangeTitle,
  onChangeSubject,
  onChangeGrade,
  onSaveAssessment,
  onGenerateAiRubric,
  onToggleHiddenPractice,
  hiddenPractice = false,
}: {
  assessmentTitle?: string;
  subject?: string;
  grade?: string;
  sections?: any[];
  questions?: any[];
  onChangeTitle: (title: string) => void;
  onChangeSubject: (subj: string) => void;
  onChangeGrade: (g: string) => void;
  onSaveAssessment: () => void;
  onGenerateAiRubric: () => void;
  onToggleHiddenPractice: (val: boolean) => void;
  hiddenPractice?: boolean;
}) {
  const [selectedIdx, setSelectedIdx] = useState<number>(0);

  return (
    <div className="assessment-studio-layout" style={{ display: 'flex', flexDirection: 'column', height: '100vh', background: 'var(--bg-canvas)', color: 'var(--text-primary)', fontFamily: 'var(--ui-font)' }}>
      {/* 1. Slim Top Bar */}
      <header style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '12px 24px', background: 'var(--bg-surface)', borderBottom: '1px solid var(--line)', height: 60, boxSizing: 'border-box' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
          <input
            type="text"
            value={assessmentTitle}
            onChange={(e) => onChangeTitle(e.target.value)}
            style={{ fontSize: 16, fontWeight: 700, background: 'transparent', border: 'none', color: 'var(--text-primary)', outline: 'none', width: 280 }}
            placeholder="Assessment Title…"
          />
          <span style={{ padding: '3px 10px', borderRadius: 20, background: 'var(--soft)', fontSize: 12, fontWeight: 600 }}>
            {subject} · {grade}
          </span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={hiddenPractice}
              onChange={(e) => onToggleHiddenPractice(e.target.checked)}
            />
            <span style={{ fontWeight: 600 }}>Hidden Blind Practice</span>
          </label>
          <Button variant="secondary" onClick={onGenerateAiRubric}>
            <Sparkles size={14} /> AI TEA Rubric
          </Button>
          <Button onClick={onSaveAssessment}>
            <Check size={14} /> Save &amp; Publish
          </Button>
        </div>
      </header>

      {/* 3-Zone Workspace */}
      <div style={{ display: 'flex', flex: 1, overflow: 'hidden' }}>
        {/* 2. Left Structural Outline Rail (240px) */}
        <aside style={{ width: 240, minWidth: 240, background: 'var(--bg-surface)', borderRight: '1px solid var(--line)', display: 'flex', flexDirection: 'column', padding: 16, gap: 12, boxSizing: 'border-box' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <span style={{ fontSize: 11, fontWeight: 700, letterSpacing: '0.05em', color: 'var(--muted)' }}>
              ASSESSMENT OUTLINE
            </span>
            <button type="button" className="icon-button" aria-label="Add Section">
              <Plus size={14} />
            </button>
          </div>
          <div style={{ flex: 1, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 6 }}>
            {questions.map((q, idx) => {
              const active = selectedIdx === idx;
              return (
                <button
                  key={q.id || idx}
                  type="button"
                  onClick={() => setSelectedIdx(idx)}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    padding: '10px 12px',
                    borderRadius: 8,
                    background: active ? 'var(--accent-primary)' : 'var(--bg-canvas)',
                    color: active ? '#FFFFFF' : 'var(--text-primary)',
                    border: '1px solid var(--line)',
                    cursor: 'pointer',
                    textAlign: 'left',
                    fontSize: 13,
                    fontWeight: active ? 600 : 500,
                  }}
                >
                  <span>Q{idx + 1}. {q.label || q.question_type || 'Question'}</span>
                  <span style={{ fontSize: 11, opacity: 0.8 }}>{q.max_marks || 1}m</span>
                </button>
              );
            })}
          </div>
        </aside>

        {/* 3. Focused Center Canvas (max-width: 780px centered) */}
        <main style={{ flex: 1, display: 'flex', justifyContent: 'center', padding: '32px 24px', overflowY: 'auto', background: 'var(--bg-canvas)' }}>
          <div style={{ width: '100%', maxWidth: 780, background: 'var(--bg-surface)', border: '1px solid var(--line)', borderRadius: 16, padding: 32, boxShadow: ' var(--shadow-sm)', boxSizing: 'border-box', display: 'flex', flexDirection: 'column', gap: 20 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <span className="eyebrow">EDITING QUESTION {selectedIdx + 1}</span>
              <span className="muted">ID: {questions[selectedIdx]?.id || 'q-active'}</span>
            </div>
            <Field label="Question Prompt">
              <textarea
                rows={4}
                value={questions[selectedIdx]?.prompt || ''}
                onChange={(e) => {
                  // update prompt
                }}
                placeholder="Enter question statement, scenario, or equation..."
                style={{ width: '100%', padding: 12, borderRadius: 10, border: '1px solid var(--line)', background: 'var(--bg-canvas)', color: 'var(--text-primary)', fontSize: 14 }}
              />
            </Field>

            <MediaStimulusUploader
              imageUrl={questions[selectedIdx]?.image_data_url}
              videoUrl={questions[selectedIdx]?.video_data_url}
              caption={questions[selectedIdx]?.caption}
              onChangeImageUrl={(url) => {}}
              onChangeVideoUrl={(url) => {}}
              onChangeCaption={(cap) => {}}
              onChangeImageSize={(size) => {}}
              onChangeIsSectionStimulus={(val) => {}}
            />
          </div>
        </main>
      </div>
    </div>
  );
}
