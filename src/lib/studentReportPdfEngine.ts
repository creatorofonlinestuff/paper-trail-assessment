export interface StudentReportData {
  studentName: string;
  assessmentTitle: string;
  subject: string;
  schoolName: string;
  submittedAt: string;
  totalScore: number;
  maxScore: number;
  percentage: number;
  criterionSummary: Array<{ criterion: string; awarded: number; max: number }>;
  items: Array<{
    label: string;
    prompt: string;
    studentAnswer: string;
    marksAwarded: number;
    maxMarks: number;
    teacherFeedback?: string;
  }>;
}

function escapeReportHtml(value: string): string {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/\n/g, '<br/>');
}

export function buildStudentAssessmentReportHtml(data: StudentReportData): string {
  const criteriaRows = data.criterionSummary
    .map(
      (c) => `
    <tr>
      <td class="criterion-name">Criterion ${escapeReportHtml(c.criterion)}</td>
      <td class="criterion-score">${c.awarded} / ${c.max}</td>
    </tr>`,
    )
    .join('');

  const itemCards = data.items
    .map(
      (item) => `
    <article class="item-card">
      <header class="item-head">
        <strong>Question ${escapeReportHtml(item.label)}</strong>
        <span class="item-marks">${item.marksAwarded} / ${item.maxMarks} marks</span>
      </header>
      <p class="item-prompt"><span class="label">Prompt</span> ${escapeReportHtml(item.prompt)}</p>
      <div class="item-response">
        <span class="label">Student response</span>
        <div>${item.studentAnswer ? escapeReportHtml(item.studentAnswer) : '<em>(No response recorded)</em>'}</div>
      </div>
      ${
        item.teacherFeedback
          ? `<div class="item-feedback">
        <span class="label">Teacher feedback</span>
        <div>${escapeReportHtml(item.teacherFeedback)}</div>
      </div>`
          : ''
      }
    </article>`,
    )
    .join('');

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeReportHtml(data.assessmentTitle)} — ${escapeReportHtml(data.studentName)} Report</title>
  <style>
    @page {
      size: A4;
      margin: 16mm 15mm 18mm;
      @top-right {
        content: '${escapeReportHtml(data.assessmentTitle).replace(/'/g, '')}';
        font: 8.5pt -apple-system, "Segoe UI", sans-serif;
        color: #64748B;
      }
      @bottom-center {
        content: 'Page ' counter(page) ' of ' counter(pages);
        font: 8.5pt -apple-system, "Segoe UI", sans-serif;
        color: #64748B;
      }
    }
    * { box-sizing: border-box; }
    html, body {
      margin: 0;
      padding: 0;
      background: #FFFFFF;
      color: #0F172A;
      font-family: Georgia, 'Times New Roman', serif;
      font-size: 10.5pt;
      line-height: 1.45;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .report-shell { max-width: 760px; margin: 0 auto; padding: 0 4mm 8mm; }
    .letterhead {
      display: flex;
      align-items: flex-end;
      justify-content: space-between;
      gap: 16px;
      padding-bottom: 10px;
      margin-bottom: 16px;
      border-bottom: 2px solid #0F172A;
    }
    .letterhead h1 { margin: 0 0 2px; font-size: 19pt; letter-spacing: -0.01em; color: #0F172A; }
    .letterhead p { margin: 0; font: 9pt -apple-system, "Segoe UI", sans-serif; color: #64748B; }
    .letterhead .report-kind {
      font: 700 8pt -apple-system, "Segoe UI", sans-serif;
      letter-spacing: 0.12em;
      text-transform: uppercase;
      color: #1E3A8A;
      white-space: nowrap;
    }
    .summary-card {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 16px;
      padding: 12px 16px;
      margin-bottom: 18px;
      border: 1px solid #CBD5E1;
      border-left: 4px solid #1E3A8A;
      border-radius: 6px;
      background: #F8FAFC;
      break-inside: avoid;
    }
    .summary-card h2 { margin: 0 0 3px; font-size: 13pt; color: #0F172A; }
    .summary-card p { margin: 0; font: 9pt -apple-system, "Segoe UI", sans-serif; color: #475569; }
    .summary-score { text-align: right; white-space: nowrap; }
    .summary-score strong { display: block; font-size: 16pt; font-variant-numeric: tabular-nums; color: #0F172A; }
    .summary-score small { font: 8pt -apple-system, "Segoe UI", sans-serif; color: #64748B; }
    .section-title {
      margin: 18px 0 8px;
      font: 700 9pt -apple-system, "Segoe UI", sans-serif;
      letter-spacing: 0.1em;
      text-transform: uppercase;
      color: #475569;
      break-after: avoid;
    }
    table.criteria-table { width: 100%; border-collapse: collapse; margin-bottom: 6px; break-inside: avoid; }
    .criteria-table th, .criteria-table td { padding: 6px 10px; border-bottom: 1px solid #E2E8F0; text-align: left; }
    .criteria-table th { font: 700 8.5pt -apple-system, "Segoe UI", sans-serif; color: #475569; background: #F1F5F9; }
    .criterion-score { text-align: right; font-variant-numeric: tabular-nums; font-weight: 700; }
    .item-card {
      margin-bottom: 12px;
      padding: 10px 12px;
      border: 1px solid #CBD5E1;
      border-radius: 6px;
      background: #FFFFFF;
      break-inside: avoid;
      page-break-inside: avoid;
    }
    .item-head { display: flex; justify-content: space-between; align-items: baseline; gap: 12px; margin-bottom: 6px; }
    .item-head strong { font-size: 10.5pt; }
    .item-marks { font: 700 9pt -apple-system, "Segoe UI", sans-serif; font-variant-numeric: tabular-nums; white-space: nowrap; }
    .label { display: block; font: 700 7.5pt -apple-system, "Segoe UI", sans-serif; letter-spacing: 0.08em; text-transform: uppercase; color: #64748B; margin-bottom: 1px; }
    .item-prompt { margin: 0 0 6px; font-size: 10pt; }
    .item-response, .item-feedback { padding: 6px 8px; margin-bottom: 5px; font-size: 9.5pt; border-radius: 4px; }
    .item-response { border-left: 3px solid #3B82F6; background: #F8FAFC; }
    .item-feedback { border-left: 3px solid #16A34A; background: #F0FDF4; color: #166534; }
    .item-response div, .item-feedback div { white-space: pre-wrap; overflow-wrap: anywhere; }
    .report-foot {
      margin-top: 16px;
      padding-top: 8px;
      border-top: 1px solid #CBD5E1;
      font: 8pt -apple-system, "Segoe UI", sans-serif;
      color: #64748B;
      display: flex;
      justify-content: space-between;
      gap: 12px;
    }
    @media screen {
      body { background: #F8FAFC; padding: 24px 0; }
      .report-shell { background: #fff; padding: 24px 28px; box-shadow: 0 8px 30px rgba(15, 23, 42, 0.12); border-radius: 8px; }
    }
  </style>
</head>
<body>
  <main class="report-shell">
    <header class="letterhead">
      <div>
        <h1>${escapeReportHtml(data.schoolName || 'Papertrail Academy')}</h1>
        <p>Official Assessment Grade Report · ${escapeReportHtml(data.subject)}</p>
      </div>
      <span class="report-kind">Student report</span>
    </header>

    <section class="summary-card">
      <div>
        <h2>${escapeReportHtml(data.assessmentTitle)}</h2>
        <p>Student: <strong>${escapeReportHtml(data.studentName)}</strong> · Submitted: ${escapeReportHtml(data.submittedAt)}</p>
      </div>
      <div class="summary-score">
        <strong>${data.totalScore} / ${data.maxScore}</strong>
        <small>${data.percentage}% · Final grade summary</small>
      </div>
    </section>

    ${
      data.criterionSummary.length > 0
        ? `<h2 class="section-title">Criterion summary</h2>
    <table class="criteria-table">
      <thead><tr><th>Criterion / rubric standard</th><th style="text-align:right">Score</th></tr></thead>
      <tbody>${criteriaRows}</tbody>
    </table>`
        : ''
    }

    <h2 class="section-title">Detailed question breakdown &amp; feedback</h2>
    ${itemCards || '<p>No item responses were recorded.</p>'}

    <footer class="report-foot">
      <span>${escapeReportHtml(data.schoolName || 'Papertrail Academy')} · ${escapeReportHtml(data.subject)}</span>
      <span>Generated by Papertrail · teacher-reviewed results</span>
    </footer>
  </main>
</body>
</html>`;
}

export function printStudentAssessmentReportHtml(html: string): boolean {
  if (typeof document === 'undefined') return false;
  try {
    const iframe = document.createElement('iframe');
    iframe.style.position = 'fixed';
    iframe.style.right = '0';
    iframe.style.bottom = '0';
    iframe.style.width = '0';
    iframe.style.height = '0';
    iframe.style.border = '0';
    iframe.setAttribute('aria-hidden', 'true');
    document.body.appendChild(iframe);
    const doc = iframe.contentWindow?.document;
    if (!doc) {
      iframe.remove();
      return false;
    }
    doc.open();
    doc.write(html);
    doc.close();
    window.setTimeout(() => {
      try {
        iframe.contentWindow?.focus();
        iframe.contentWindow?.print();
      } catch {}
      window.setTimeout(() => iframe.remove(), 1200);
    }, 250);
    return true;
  } catch {
    return false;
  }
}

