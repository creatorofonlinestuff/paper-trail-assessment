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

export function buildStudentAssessmentReportHtml(data: StudentReportData): string {
  const criteriaRows = data.criterionSummary
    .map(
      (c) => `
    <tr>
      <td style="padding: 8px 12px; border-bottom: 1px solid #E2E8F0; font-weight: 600;">Criterion ${c.criterion}</td>
      <td style="padding: 8px 12px; border-bottom: 1px solid #E2E8F0; text-align: right;">${c.awarded} / ${c.max}</td>
    </tr>
  `,
    )
    .join('');

  const itemRows = data.items
    .map(
      (item, idx) => `
    <div style="margin-bottom: 24px; page-break-inside: avoid; border: 1px solid #CBD5E1; border-radius: 8px; padding: 16px; background: #FFFFFF;">
      <div style="display: flex; justify-content: space-between; align-items: baseline; margin-bottom: 8px;">
        <strong style="font-size: 14px; color: #0F172A;">Question ${item.label}</strong>
        <span style="font-size: 13px; font-weight: 700; color: #1E293B;">${item.marksAwarded} / ${item.maxMarks} marks</span>
      </div>
      <p style="margin: 0 0 10px; font-size: 13px; color: #334155; line-height: 1.5;"><strong>Prompt:</strong> ${item.prompt}</p>
      <div style="background: #F8FAFC; border-left: 3px solid #3B82F6; padding: 10px 12px; margin-bottom: 8px; font-size: 13px; color: #0F172A;">
        <strong>Student Response:</strong><br/>
        ${item.studentAnswer || '(No response recorded)'}
      </div>
      ${
        item.teacherFeedback
          ? `<div style="background: #F0FDF4; border-left: 3px solid #16A34A; padding: 10px 12px; font-size: 13px; color: #166534;">
        <strong>Teacher Feedback:</strong><br/>
        ${item.teacherFeedback}
      </div>`
          : ''
      }
    </div>
  `,
    )
    .join('');

  return `<!doctype html>
<html>
<head>
  <meta charset="utf-8">
  <title>${data.assessmentTitle} — ${data.studentName} Report</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; color: #1E293B; margin: 0; padding: 32px; background: #F8FAFC; }
    .letterhead { text-align: center; border-bottom: 2px solid #0F172A; padding-bottom: 20px; margin-bottom: 24px; }
    .letterhead h1 { margin: 0 0 4px; font-size: 22px; color: #0F172A; }
    .letterhead p { margin: 0; font-size: 13px; color: #64748B; }
    .summary-card { background: #FFFFFF; border: 1px solid #CBD5E1; border-radius: 10px; padding: 16px 20px; margin-bottom: 24px; display: flex; justify-content: space-between; align-items: center; }
  </style>
</head>
<body>
  <div class="letterhead">
    <h1>${data.schoolName || 'Papertrail Academy'}</h1>
    <p>Official Assessment Grade Report · ${data.subject}</p>
  </div>

  <div class="summary-card">
    <div>
      <h2 style="margin: 0 0 4px; font-size: 16px; color: #0F172A;">${data.assessmentTitle}</h2>
      <p style="margin: 0; font-size: 13px; color: #475569;">Student: <strong>${data.studentName}</strong> | Submitted: ${data.submittedAt}</p>
    </div>
    <div style="text-align: right;">
      <div style="font-size: 20px; font-weight: 800; color: #0F172A;">${data.totalScore} / ${data.maxScore} (${data.percentage}%)</div>
      <small style="color: #64748B;">Final Grade Summary</small>
    </div>
  </div>

  ${
    data.criterionSummary.length > 0
      ? `<table style="width: 100%; border-collapse: collapse; background: #FFFFFF; border: 1px solid #CBD5E1; border-radius: 8px; margin-bottom: 24px; overflow: hidden;">
    <thead>
      <tr style="background: #F1F5F9; text-align: left;">
        <th style="padding: 8px 12px; font-size: 12px; color: #475569;">Criterion / Rubric Standard</th>
        <th style="padding: 8px 12px; font-size: 12px; color: #475569; text-align: right;">Score</th>
      </tr>
    </thead>
    <tbody>${criteriaRows}</tbody>
  </table>`
      : ''
  }

  <div>
    <h3 style="font-size: 15px; color: #0F172A; margin-bottom: 12px;">Detailed Question Breakdown &amp; Feedback</h3>
    ${itemRows}
  </div>
</body>
</html>`;
}
