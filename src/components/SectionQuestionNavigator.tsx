import React, { useState } from 'react';
import { ChevronLeft, ChevronRight, FileText, Flag, Layers, Search } from 'lucide-react';
import { NavigatorSection, hasNonEmptyAnswer } from '../lib/paperUtils';
import { Button } from './UI';

export function SectionQuestionNavigator({
  sections,
  activeSectionIdx,
  activeQuestionId,
  responses,
  onSelectSection,
  onSelectQuestion,
  totalMarks,
  onPrev,
  onNext,
  canPrev,
  canNext,
}: {
  sections: NavigatorSection[];
  activeSectionIdx: number;
  activeQuestionId: string;
  responses: Record<string, { answer: unknown; flagged: boolean }>;
  onSelectSection: (sectionIdx: number) => void;
  onSelectQuestion: (questionId: string, sectionIdx: number) => void;
  totalMarks: number;
  onPrev?: () => void;
  onNext?: () => void;
  canPrev?: boolean;
  canNext?: boolean;
}) {
  const [overviewOpen, setOverviewOpen] = useState(false);
  if (!sections.length) return null;
  const safeSectionIdx = Math.max(0, Math.min(sections.length - 1, activeSectionIdx));
  const currentSection = sections[safeSectionIdx];

  const allQuestionsFlat = sections.flatMap((sec, sIdx) =>
    sec.questions.map((q) => ({ ...q, sectionIdx: sIdx })),
  );

  return (
    <nav className="sq-nav-shell" aria-label="Assessment section and question navigation">
      <div className="sq-nav-top-row">
        <div className="sq-section-tabs" role="tablist" aria-label="Paper sections">
          {sections.map((sec, idx) => {
            const answeredInSec = sec.questions.filter((q) =>
              hasNonEmptyAnswer(responses[q.id]?.answer),
            ).length;
            const secComplete = sec.questions.length > 0 && answeredInSec === sec.questions.length;
            const selected = idx === safeSectionIdx;
            return (
              <button
                key={sec.id}
                type="button"
                role="tab"
                aria-selected={selected}
                className={
                  'sq-section-tab ' +
                  (selected ? 'active ' : '') +
                  (secComplete ? 'is-sec-complete' : '')
                }
                onClick={() => onSelectSection(idx)}
              >
                <span className="sq-section-kicker">Section {sec.sectionNumber}</span>
                {sec.title && sec.title !== `Section ${sec.sectionNumber}` && (
                  <span className="sq-section-name">{sec.title}</span>
                )}
                <span className="sq-section-count">
                  {answeredInSec}/{sec.questions.length}
                  {secComplete && (
                    <span className="pt-q-done-check" key={`sec-done-${sec.id}`} aria-hidden="true">
                      <svg viewBox="0 0 16 16" fill="none">
                        <path
                          className="pt-check-path"
                          d="M3.5 8.5L6.5 11.5L12.5 5"
                          stroke="currentColor"
                          strokeWidth="2.1"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      </svg>
                    </span>
                  )}
                </span>
              </button>
            );
          })}
        </div>

        <div className="sq-nav-meta">
          <Button
            type="button"
            variant="secondary"
            onClick={() => setOverviewOpen(true)}
            title="View high-level summary of all assessment sections, objectives, and criteria"
          >
            <Layers size={14} /> Section Overview
          </Button>

          <div className="sq-quick-switch">
            <select
              aria-label="Quick jump to question"
              value={activeQuestionId}
              onChange={(e) => {
                const targetId = e.target.value;
                const found = allQuestionsFlat.find((q) => q.id === targetId);
                if (found) {
                  onSelectSection(found.sectionIdx);
                  onSelectQuestion(found.id, found.sectionIdx);
                }
              }}
            >
              <option value="" disabled>
                Quick Switch Question…
              </option>
              {allQuestionsFlat.map((q) => {
                const answered = hasNonEmptyAnswer(responses[q.id]?.answer);
                const flagged = Boolean(responses[q.id]?.flagged);
                return (
                  <option key={q.id} value={q.id}>
                    {q.codeLabel} ({q.marks}m){answered ? ' ✓' : ''}{flagged ? ' ⚑' : ''}
                  </option>
                );
              })}
            </select>
          </div>

          <span className="sq-total-marks" title="Total assessment marks">
            Total marks: <strong>{totalMarks}</strong>
          </span>
          {(onPrev || onNext) && (
            <div className="sq-step-arrows">
              <button
                type="button"
                className="sq-arrow-btn"
                onClick={onPrev}
                disabled={!canPrev}
                aria-label="Previous question"
                title="Previous question"
              >
                <ChevronLeft size={16} />
              </button>
              <button
                type="button"
                className="sq-arrow-btn"
                onClick={onNext}
                disabled={!canNext}
                aria-label="Next question"
                title="Next question"
              >
                <ChevronRight size={16} />
              </button>
            </div>
          )}
        </div>
      </div>

      {currentSection && (
        <div className="sq-subtabs-row">
          <div className="sq-subtabs-heading">
            <span>
              Section {currentSection.sectionNumber} ({currentSection.totalMarks} marks)
            </span>
            {currentSection.description && <small className="muted">{currentSection.description}</small>}
          </div>
          <div className="sq-subtabs-strip" role="tablist" aria-label={`Section ${currentSection.sectionNumber} questions`}>
            {currentSection.questions.map((q) => {
              const resp = responses[q.id];
              const answered = hasNonEmptyAnswer(resp?.answer);
              const flagged = Boolean(resp?.flagged);
              const isActive = q.id === activeQuestionId;
              return (
                <button
                  key={q.id}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  aria-label={`${q.codeLabel}, ${q.marks} marks${answered ? ', answered' : ', unanswered'}${flagged ? ', flagged' : ''}`}
                  className={
                    'sq-subtab-btn ' +
                    (isActive ? 'active ' : '') +
                    (answered ? 'answered ' : '') +
                    (flagged ? 'flagged' : '')
                  }
                  onClick={() => onSelectQuestion(q.id, safeSectionIdx)}
                >
                  {answered && (
                    <span className="pt-q-done-check" key={`q-done-${q.id}`} aria-hidden="true">
                      <svg viewBox="0 0 16 16" fill="none">
                        <path
                          className="pt-check-path"
                          d="M3.5 8.5L6.5 11.5L12.5 5"
                          stroke="currentColor"
                          strokeWidth="2.1"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      </svg>
                    </span>
                  )}
                  <span className="sq-subtab-code">{q.codeLabel}</span>
                  <span className="sq-subtab-marks">{q.marks}m</span>
                  {flagged && <Flag size={11} className="sq-flag-icon" />}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {overviewOpen && (
        <div className="modal-backdrop" role="presentation" onClick={() => setOverviewOpen(false)}>
          <div
            className="modal-dialog section-overview-dialog"
            role="dialog"
            aria-modal="true"
            aria-label="Assessment Section Overview"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-head">
              <div>
                <strong>Assessment Section Overview &amp; Objectives</strong>
                <div className="muted" style={{ fontSize: 12 }}>
                  {sections.length} sections · {allQuestionsFlat.length} questions · {totalMarks} total marks
                </div>
              </div>
              <Button type="button" variant="quiet" onClick={() => setOverviewOpen(false)}>
                Close
              </Button>
            </div>
            <div className="section-overview-body">
              {sections.map((sec, sIdx) => (
                <article key={sec.id} className="section-overview-card">
                  <div className="section-overview-card-head">
                    <h3>
                      Section {sec.sectionNumber}: {sec.title}
                    </h3>
                    <span className="badge">{sec.totalMarks} marks</span>
                  </div>
                  {sec.description && <p className="muted">{sec.description}</p>}
                  <div className="section-overview-qlist">
                    {sec.questions.map((q) => (
                      <button
                        key={q.id}
                        type="button"
                        className="section-overview-qchip"
                        onClick={() => {
                          setOverviewOpen(false);
                          onSelectSection(sIdx);
                          onSelectQuestion(q.id, sIdx);
                        }}
                      >
                        <strong>{q.codeLabel}</strong>
                        <span>{q.marks}m</span>
                      </button>
                    ))}
                  </div>
                </article>
              ))}
            </div>
          </div>
        </div>
      )}
    </nav>
  );
}
