import React, { useState } from 'react';
import { Download, FileText, Printer, X } from 'lucide-react';
import { Button, Field } from './UI';

export function ExportExamModal({
  open,
  onClose,
  assessmentTitle,
  assessmentSubject,
  questions = [],
  responses = {},
  gradeSummary = null,
}: {
  open: boolean;
  onClose: () => void;
  assessmentTitle: string;
  assessmentSubject?: string;
  questions?: any[];
  responses?: Record<string, any>;
  gradeSummary?: any;
}) {
  const [exportFormat, setExportFormat] = useState<'markdown' | 'pdf'>('pdf');

  if (!open) return null;

  const generateMarkdown = () => {
    let md = `# Assessment Summary: ${assessmentTitle}\n`;
    md += `Subject: ${assessmentSubject || 'General'}\n`;
    md += `Generated via Papertrail TEA Assessment Studio\n\n---\n\n`;
    questions.forEach((q, idx) => {
      const qNum = idx + 1;
      const resp = responses[q.id]?.answer || '(No response)';
      md += `### Question ${qNum} (${q.max_marks || 1} marks)\n`;
      md += `**Prompt:** ${q.prompt || q.label || ''}\n\n`;
      md += `**Student Response:**\n${resp}\n\n`;
      if (q.rubric) {
        md += `**Markscheme / TEA Rubric:**\n${q.rubric}\n\n`;
      }
      md += `---\n\n`;
    });
    return md;
  };

  const handleDownload = () => {
    if (exportFormat === 'markdown') {
      const mdContent = generateMarkdown();
      const blob = new Blob([mdContent], { type: 'text/markdown;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${assessmentTitle.replace(/[^a-z0-9]/gi, '_').toLowerCase()}_report.md`;
      a.click();
      URL.revokeObjectURL(url);
    } else {
      window.print();
    }
    onClose();
  };

  return (
    <div className="pt-modal-overlay" role="dialog" aria-modal="true" aria-label="Export exam summary">
      <div className="pt-modal-card pt-animate-in" style={{ maxWidth: 520, width: '100%' }}>
        <div className="pt-modal-head">
          <div>
            <h3>Export Assessment &amp; Summary</h3>
            <small>Download your exam record, responses, and rubrics</small>
          </div>
          <button type="button" className="icon-button" onClick={onClose} aria-label="Close export modal">
            <X size={16} />
          </button>
        </div>

        <div className="pt-modal-body" style={{ padding: '20px 0' }}>
          <Field label="Choose Export Format">
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
              <button
                type="button"
                className={`criteria-chip-btn ${exportFormat === 'pdf' ? 'selected' : ''}`}
                onClick={() => setExportFormat('pdf')}
                style={{ padding: '14px', textAlign: 'left', display: 'flex', flexDirection: 'column', gap: 4 }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600 }}>
                  <Printer size={16} /> Formatted PDF / Print
                </div>
                <small className="muted">Official letterhead &amp; grade summary layout</small>
              </button>
              <button
                type="button"
                className={`criteria-chip-btn ${exportFormat === 'markdown' ? 'selected' : ''}`}
                onClick={() => setExportFormat('markdown')}
                style={{ padding: '14px', textAlign: 'left', display: 'flex', flexDirection: 'column', gap: 4 }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600 }}>
                  <FileText size={16} /> Markdown (.md)
                </div>
                <small className="muted">Raw text questions and responses</small>
              </button>
            </div>
          </Field>
        </div>

        <div className="pt-modal-foot" style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 16 }}>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={handleDownload}>
            <Download size={15} /> Download Export
          </Button>
        </div>
      </div>
    </div>
  );
}
