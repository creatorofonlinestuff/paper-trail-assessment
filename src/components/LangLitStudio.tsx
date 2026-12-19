import React, { useMemo, useState } from 'react';
import { BookOpen, RefreshCw, Sparkles } from 'lucide-react';
import { Button, Field } from './UI';
import {
  buildLangLitPaper,
  citeLines,
  defaultLangLitRequest,
  evaluateLangLitResponse,
  textTypeLabel,
} from '../lib/langLit/langLitEngine';
import type { LangLitDifficulty, LangLitFocus, LangLitPaper, LangLitTextType } from '../lib/langLit/types';

const TEXT_TYPES: Array<{ value: LangLitTextType; label: string }> = [
  { value: 'prose_fiction', label: 'Prose fiction' },
  { value: 'poetry', label: 'Poetry' },
  { value: 'op_ed_speech', label: 'Speech / op-ed' },
  { value: 'satire', label: 'Satire' },
  { value: 'visual_campaign', label: 'Visual campaign' },
  { value: 'paired_texts', label: 'Paired texts' },
];

const FOCUS_OPTIONS: Array<{ value: LangLitFocus; label: string }> = [
  { value: 'close_reading', label: 'Close reading' },
  { value: 'comparative', label: 'Comparing texts' },
  { value: 'rhetorical_analysis', label: 'Persuasion & rhetoric' },
];

const DIFFICULTIES: Array<{ value: LangLitDifficulty; label: string }> = [
  { value: 'standard', label: 'Standard' },
  { value: 'challenging', label: 'Challenging' },
  { value: 'advanced', label: 'Advanced' },
];

function LineNumberedPassage({
  lines,
  numberedLines,
}: {
  lines: string[];
  numberedLines: LangLitPaper['stimulus']['numberedLines'];
}) {
  return (
    <div className="langlit-lines" aria-label="Line-numbered passage">
      {numberedLines.map((line) => (
        <div className="langlit-line" key={line.number}>
          <span className="langlit-line-number" aria-hidden="true">
            {line.showNumber ? line.number : ''}
          </span>
          <span className="langlit-line-text">{line.text || '\u00A0'}</span>
        </div>
      ))}
      {lines.length === 0 && <p className="muted">No passage lines.</p>}
    </div>
  );
}

export function LangLitStudio() {
  const [textType, setTextType] = useState<LangLitTextType>('prose_fiction');
  const [focus, setFocus] = useState<LangLitFocus>('close_reading');
  const [difficulty, setDifficulty] = useState<LangLitDifficulty>('challenging');
  const [paper, setPaper] = useState<LangLitPaper>(() => buildLangLitPaper(defaultLangLitRequest()));
  const [response, setResponse] = useState('');

  const evaluation = useMemo(
    () => (response.trim() ? evaluateLangLitResponse(response, paper) : null),
    [response, paper],
  );

  const generate = () => {
    setPaper(
      buildLangLitPaper({
        textType,
        focus: textType === 'paired_texts' ? 'comparative' : focus,
        difficulty,
        questionCount: 5,
      }),
    );
    setResponse('');
  };

  return (
    <div className="page-stack langlit-studio">
      <div className="page-heading">
        <div>
          <div className="eyebrow">LANGUAGE &amp; LITERATURE</div>
          <h1>Unseen texts &amp; paper builder</h1>
          <p>
            Real passages with margin line numbers, questions anchored to exact lines, and a full
            grading guide - never generic filler.
          </p>
        </div>
      </div>

      <section className="section-card langlit-controls">
        <div className="form-grid">
          <Field label="Text type">
            <select value={textType} onChange={(event) => setTextType(event.target.value as LangLitTextType)}>
              {TEXT_TYPES.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Focus">
            <select
              value={textType === 'paired_texts' ? 'comparative' : focus}
              disabled={textType === 'paired_texts'}
              onChange={(event) => setFocus(event.target.value as LangLitFocus)}
            >
              {FOCUS_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Difficulty">
            <select value={difficulty} onChange={(event) => setDifficulty(event.target.value as LangLitDifficulty)}>
              {DIFFICULTIES.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <Button type="button" onClick={generate}>
          <RefreshCw size={14} /> Build paper
        </Button>
      </section>

      <div className="langlit-split">
        <section className="section-card langlit-passage-card">
          <div className="langlit-attribution">
            <div>
              <strong>{paper.stimulus.title}</strong>
              <span>{paper.stimulus.author}</span>
            </div>
            <span className="curriculum-chip">{textTypeLabel(paper.textType)}</span>
          </div>
          <p className="langlit-context">{paper.stimulus.context}</p>
          <LineNumberedPassage lines={paper.stimulus.lines} numberedLines={paper.stimulus.numberedLines} />

          {paper.stimulus.pairedWith && (
            <>
              <div className="langlit-attribution langlit-paired-head">
                <div>
                  <strong>Text B · {paper.stimulus.pairedWith.title}</strong>
                  <span>{paper.stimulus.pairedWith.author}</span>
                </div>
              </div>
              <p className="langlit-context">{paper.stimulus.pairedWith.context}</p>
              <LineNumberedPassage
                lines={paper.stimulus.pairedWith.lines}
                numberedLines={paper.stimulus.pairedWith.numberedLines}
              />
            </>
          )}

          {paper.stimulus.visualSvg && (
            <div
              className="langlit-visual"
              // Our own renderer escapes every text node and emits only static SVG shapes.
              dangerouslySetInnerHTML={{ __html: paper.stimulus.visualSvg }}
            />
          )}
        </section>

        <section className="section-card langlit-question-card">
          <div className="section-heading">
            <div>
              <h2>Questions</h2>
              <p>Each one is tied to exact lines and asks about technique, effect and tension.</p>
            </div>
            <span className="curriculum-chip">{paper.markingGuide.totalMarks} marks</span>
          </div>
          <ol className="langlit-questions">
            {paper.questions.map((question) => (
              <li key={question.id}>
                <div className="langlit-question-head">
                  <span className="langlit-line-badge">
                    <BookOpen size={12} /> {citeLines(question.lineRange)}
                  </span>
                  <span className="langlit-question-meta">
                    {question.marks} marks · {question.techniqueFocus}
                  </span>
                </div>
                <p>{question.prompt}</p>
              </li>
            ))}
          </ol>

          <details className="langlit-marking-guide" open>
            <summary>Grading guide</summary>
            <div className="langlit-guide-thesis">
              <strong>Exemplar thesis</strong>
              <p>{paper.markingGuide.exemplarThesis}</p>
            </div>
            <div className="langlit-strand-list">
              {paper.markingGuide.strands.map((strand) => (
                <div className="langlit-strand" key={strand.strand}>
                  <strong>{strand.label}</strong>
                  <ul>
                    {strand.levels.map((level) => (
                      <li key={level.level}>
                        <span>{level.level}</span> {level.descriptor}
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
            <div className="langlit-guide-thesis">
              <strong>Evidence a strong answer uses</strong>
              <ul>
                {paper.markingGuide.exemplarEvidence.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </div>
          </details>

          <div className="langlit-response">
            <Field label="Try a response (live feedback)">
              <textarea
                rows={5}
                value={response}
                onChange={(event) => setResponse(event.target.value)}
                placeholder="Write an analytical paragraph - cite lines, name techniques, explain effects…"
              />
            </Field>
            {evaluation && (
              <div className="langlit-evaluation">
                <div className="langlit-evaluation-scores">
                  <span>Overall <strong>{evaluation.overall}</strong> · {evaluation.band}</span>
                  {Object.entries(evaluation.strandScores).map(([strand, score]) => (
                    <span key={strand}>
                      {strand.replace(/_/g, ' ')}: <strong>{score}</strong>
                    </span>
                  ))}
                </div>
                <div className="langlit-evaluation-metrics">
                  <span>{evaluation.citations.length} line citation(s)</span>
                  <span>{evaluation.techniqueEffectPairs} technique→effect sentence(s)</span>
                  <span>{evaluation.depthSentences} depth sentence(s)</span>
                  <span>{evaluation.vaguePhrases} vague phrase(s)</span>
                </div>
                {evaluation.feedback.length > 0 && (
                  <ul className="langlit-feedback">
                    {evaluation.feedback.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>

          <p className="muted small-note">
            <Sparkles size={13} /> AI can draft these texts and questions, but every generated paper
            is checked for line anchors, banned clichés and a complete grading guide before it is shown.
          </p>
        </section>
      </div>
    </div>
  );
}
