import React, { useEffect, useState } from 'react';
import { Download, FileCode2, FileDown, FileText, Printer, X } from 'lucide-react';
import {
  downloadPapersJson,
  downloadPapersPdf,
  downloadPapersWord,
} from '../lib/paperExport';
import { BulkExportPaperItem, isGradableQuestion, prepareBulkExportPapers } from '../lib/paperUtils';
import { MathText } from './MathText';
import { SchoolLetterheadBanner, useSchoolBranding } from './AcademicLogoMark';
import { TeacherReportStamp, useTeacherAvatar } from './TeacherAvatarWidget';
import { Button } from './UI';

export function BulkExportModal({
  open,
  items,
  loading,
  error,
  onClose,
}: {
  open: boolean;
  items: Array<{ paper: Record<string, any>; questions: Array<Record<string, any>> }>;
  loading: boolean;
  error?: string;
  onClose: () => void;
}) {
  const teacherAvatar = useTeacherAvatar();
  const schoolBranding = useSchoolBranding(teacherAvatar.institution);
  const [studentMode, setStudentMode] = useState(true);
  const [showAnswerLines, setShowAnswerLines] = useState(true);
  const [showAnswerKeys, setShowAnswerKeys] = useState(false);
  const [pageBreakBetween, setPageBreakBetween] = useState(true);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [exportStatus, setExportStatus] = useState('');

  useEffect(() => {
    if (!open) return;
    document.body.classList.add('printing-modal');
    return () => {
      document.body.classList.remove('printing-modal');
    };
  }, [open]);

  if (!open) return null;

  const prepared: BulkExportPaperItem[] = prepareBulkExportPapers(items);
  const includeKeys = !studentMode && showAnswerKeys;

  const flashStatus = (msg: string) => {
    setExportStatus(msg);
    window.setTimeout(() => setExportStatus(''), 3400);
  };

  const handleDownloadPdf = async () => {
    if (!prepared.length || exportingPdf) return;
    setExportingPdf(true);
    try {
      const filename = await downloadPapersPdf(prepared, {
        studentMode,
        showAnswerLines,
        includeAnswerKeys: includeKeys,
        pageBreakBetween,
        teacherAvatar,
        schoolBranding,
      });
      flashStatus(`Downloaded PDF: ${filename}`);
    } catch {
      flashStatus('Could not build PDF automatically. Use Print / Save as PDF instead.');
    } finally {
      setExportingPdf(false);
    }
  };

  const handleDownloadWord = () => {
    if (!prepared.length) return;
    const filename = downloadPapersWord(prepared, {
      studentMode,
      showAnswerLines,
      includeAnswerKeys: includeKeys,
      pageBreakBetween,
      teacherAvatar,
      schoolBranding,
    });
    flashStatus(`Downloaded Word document: ${filename}`);
  };

  const handleDownloadJson = () => {
    if (!prepared.length) return;
    const filename = downloadPapersJson(prepared);
    flashStatus(`Downloaded structured backup: ${filename}`);
  };

  return (
    <div className="modal-backdrop print-modal-backdrop" role="presentation" onClick={onClose}>
      <div
        className="modal-dialog preview-dialog bulk-export-dialog print-modal-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="Assessment paper export pack"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="preview-toolbar bulk-export-toolbar">
          <div className="bulk-export-title">
            <strong>
              Export Assessment Pack ({prepared.length} {prepared.length === 1 ? 'paper' : 'papers'})
            </strong>
            <small className="muted">
              {exportStatus ? (
                <span role="status" style={{ display: 'inline-flex', alignItems: 'center', gap: 5, color: 'var(--action)' }}>
                  <Download size={12} /> {exportStatus}
                </span>
              ) : (
                'Download directly as PDF, editable Word (.doc), JSON archive, or print cleanly.'
              )}
            </small>
          </div>
          <div className="bulk-export-options">
            <label className="checkline">
              <input
                type="checkbox"
                checked={studentMode}
                onChange={(e) => {
                  const next = e.target.checked;
                  setStudentMode(next);
                  if (next) setShowAnswerKeys(false);
                }}
              />
              Student mode (hide keys &amp; grading)
            </label>
            <label className="checkline">
              <input
                type="checkbox"
                checked={showAnswerLines}
                onChange={(e) => setShowAnswerLines(e.target.checked)}
              />
              Answer lines
            </label>
            <label className="checkline">
              <input
                type="checkbox"
                checked={includeKeys}
                disabled={studentMode}
                onChange={(e) => setShowAnswerKeys(e.target.checked)}
              />
              Include answer guides
            </label>
            <label className="checkline">
              <input
                type="checkbox"
                checked={pageBreakBetween}
                onChange={(e) => setPageBreakBetween(e.target.checked)}
              />
              Page break between papers
            </label>
          </div>
          <div className="ai-key-actions" style={{ marginTop: 0, flexWrap: 'wrap' }}>
            <Button
              type="button"
              onClick={() => void handleDownloadPdf()}
              disabled={loading || !prepared.length || exportingPdf}
            >
              <FileDown size={15} /> {exportingPdf ? 'Building PDF…' : 'Download PDF'}
            </Button>
            <Button
              type="button"
              variant="secondary"
              onClick={handleDownloadWord}
              disabled={loading || !prepared.length}
            >
              <FileText size={15} /> Word (.doc)
            </Button>
            <Button
              type="button"
              variant="secondary"
              onClick={handleDownloadJson}
              disabled={loading || !prepared.length}
            >
              <FileCode2 size={15} /> JSON
            </Button>
            <Button
              type="button"
              variant="quiet"
              onClick={() => window.print()}
              disabled={loading || !prepared.length}
            >
              <Printer size={15} /> Print
            </Button>
            <Button type="button" variant="secondary" onClick={onClose}>
              <X size={15} /> Close
            </Button>
          </div>
        </div>

        {loading ? (
          <div className="loading-inline" style={{ padding: 24 }}>
            <span className="spinner" /> Gathering selected assessments for export…
          </div>
        ) : error ? (
          <div className="notice error">{error}</div>
        ) : (
          <div className={'preview-sheet bulk-print-sheet ' + (studentMode ? 'student-print-mode print-no-grades' : '')}>
            {prepared.map((entry, paperIdx) => {
              const paper = entry.paper;
              const meta = [
                paper.subject_name || paper.subject_label,
                paper.topic,
                paper.grade,
                (paper.duration_minutes || 60) + ' minutes',
                entry.totalMarks + ' total marks',
              ]
                .filter(Boolean)
                .join(' · ');

              return (
                <article
                  key={paper.id || paperIdx}
                  className={
                    'bulk-paper-section ' +
                    (pageBreakBetween && paperIdx < prepared.length - 1 ? 'bulk-page-break' : '')
                  }
                >
                  <div className="bulk-paper-banner">
                    <span>
                      Paper {paperIdx + 1} of {prepared.length}
                    </span>
                    {paper.code && <span>Test code: {paper.code}</span>}
                  </div>
                  <SchoolLetterheadBanner
                    branding={schoolBranding}
                    subjectLabel={paper.subject_name || paper.subject_label}
                    paperCode={paper.code}
                  />
                  <TeacherReportStamp avatar={teacherAvatar} compact />
                  <h1>{paper.title || 'Untitled Assessment'}</h1>
                  <div className="preview-sheet-meta">{meta}</div>
                  {paper.instructions && <div className="preview-sheet-instructions">{paper.instructions}</div>}

                  {entry.questions.map((question, qIdx) => {
                    if (question.question_type === 'section') {
                      return (
                        <section className="preview-sheet-section" key={question.id || qIdx}>
                          {question.label && <div className="preview-sheet-section-label">{question.label}</div>}
                          <h2>
                            <MathText text={question.prompt || 'Section'} />
                          </h2>
                          {question.source && (
                            <div className="preview-sheet-section-desc">
                              <MathText text={question.source} />
                            </div>
                          )}
                        </section>
                      );
                    }
                    if (question.question_type === 'content' || !isGradableQuestion(question)) {
                      return (
                        <section className="preview-sheet-content-block" key={question.id || qIdx}>
                          {question.label && (
                            <div className="preview-sheet-content-title">
                              <MathText text={question.label} />
                            </div>
                          )}
                          {question.prompt && (
                            <div className="preview-sheet-content-body">
                              <MathText text={question.prompt} />
                            </div>
                          )}
                          {question.source && (
                            <div className="preview-sheet-content-body">
                              <MathText text={question.source} />
                            </div>
                          )}
                          {question.image_data_url && (
                            <div className="question-media-preview">
                              <img src={question.image_data_url} alt={question.label || 'Content graphic'} />
                            </div>
                          )}
                        </section>
                      );
                    }
                    return (
                      <section className="preview-sheet-q" key={question.id || qIdx}>
                        <div className="preview-sheet-qh">
                          <span>
                            {question.label || qIdx + 1}. <MathText text={question.prompt} />
                          </span>
                          <span style={{ whiteSpace: 'nowrap' }}>({question.marks} marks)</span>
                        </div>
                        {question.source && (
                          <div className="preview-sheet-source">
                            <MathText text={question.source} />
                          </div>
                        )}
                        {question.image_data_url && (
                          <div className="question-media-preview">
                            <img
                              src={question.image_data_url}
                              alt={`Diagram for question ${question.label || qIdx + 1}`}
                            />
                          </div>
                        )}
                        {Array.isArray(question.options) && question.options.length > 0 && (
                          <ul className="print-option-list">
                            {question.options.map((opt: string, optIdx: number) => (
                              <li key={optIdx}>
                                <span>{String.fromCharCode(65 + optIdx)}.</span> <MathText text={opt} />
                              </li>
                            ))}
                          </ul>
                        )}
                        {question.question_type === 'true_false' && (
                          <ul className="print-option-list">
                            <li>True / False</li>
                          </ul>
                        )}
                        {showAnswerLines &&
                          !['multiple_choice', 'multiple_select', 'true_false'].includes(question.question_type) && (
                            <div
                              className="preview-sheet-lines"
                              style={{ height: Math.max(1, Number(question.marks) || 1) * 18 + 'px' }}
                            />
                          )}
                        {includeKeys && (question.answer_key || question.explanation) && (
                          <div className="bulk-answer-key grade-summary">
                            {question.answer_key && (
                              <p>
                                <strong>Answer guide:</strong> <MathText text={question.answer_key} />
                              </p>
                            )}
                            {question.explanation && (
                              <p>
                                <strong>Examiner justification:</strong> <MathText text={question.explanation} />
                              </p>
                            )}
                          </div>
                        )}
                      </section>
                    );
                  })}
                </article>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
