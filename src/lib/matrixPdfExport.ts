import { sanitizePdfText } from './rubricExport';
import { TeacherAvatarProfile, hexToRgbTuple } from './teacherAvatar';

export interface OverviewMatrixRow {
  id: string;
  title: string;
  subject: string;
  grade: string;
  code: string;
  status: string;
  deliveryMode: string;
  durationLabel: string;
  marks: number;
  questionCount: number;
  submissionsCount?: number;
  averagePct?: number | null;
}

export interface MatrixPdfOptions {
  heading?: string;
  subtitle?: string;
  filterNote?: string;
  teacherAvatar?: TeacherAvatarProfile | null;
  generatedDate?: string;
}

export function normalizeOverviewMatrixRows(papers: Array<Record<string, any>>): OverviewMatrixRow[] {
  return papers.map((p) => {
    const isUntimed = Boolean(p.is_untimed || Number(p.duration_minutes) === 0);
    const modeRaw = String(p.delivery_mode || 'standard').toLowerCase();
    const deliveryMode =
      modeRaw === 'seb'
        ? 'SEB Locked'
        : p.allow_resume
          ? 'Unproctored'
          : 'Standard';
    const durationLabel = isUntimed
      ? 'Untimed'
      : `${Number(p.duration_minutes || 60)} min`;
    const statusRaw = String(p.status || 'draft').toLowerCase();
    const status = statusRaw === 'open' || statusRaw === 'published' ? 'Live' : statusRaw === 'closed' ? 'Closed' : 'Draft';
    return {
      id: String(p.id || ''),
      title: String(p.title || 'Untitled Assessment'),
      subject: String(p.subject_name || p.subject_label || p.subject || 'General'),
      grade: String(p.grade || '—'),
      code: String(p.code || '—').toUpperCase(),
      status,
      deliveryMode,
      durationLabel,
      marks: Number(p.total_marks ?? p.marks ?? 0) || 0,
      questionCount: Number(p.question_count ?? p.questions_count ?? 0) || 0,
      submissionsCount: typeof p.submissions_count === 'number' ? p.submissions_count : undefined,
      averagePct: typeof p.average_pct === 'number' ? Math.round(p.average_pct) : null,
    };
  });
}

export async function buildAssessmentOverviewMatrixPdfBytes(
  papers: Array<Record<string, any>>,
  options: MatrixPdfOptions = {},
): Promise<{ bytes: Uint8Array; filename: string }> {
  const { jsPDF } = await import('jspdf');
  const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const margin = 36;
  const contentW = pageW - margin * 2;
  const rows = normalizeOverviewMatrixRows(papers);
  const generatedDate = options.generatedDate || new Date().toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
  const avatar = options.teacherAvatar || null;
  const [ar, ag, ab] = hexToRgbTuple(avatar?.accentHex || '#162447');

  const drawHeader = (pageNum: number) => {
    doc.setFillColor(ar, ag, ab);
    doc.rect(0, 0, pageW, 10, 'F');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(ar, ag, ab);
    doc.text('PAPERTRAIL  |  ASSESSMENT OVERVIEW MATRIX', margin, 32);

    doc.setFont('helvetica', 'normal');
    doc.setTextColor(100, 110, 125);
    const rightMeta = sanitizePdfText(
      [avatar?.displayName ? `Prepared by ${avatar.displayName}` : '', generatedDate, `Page ${pageNum}`]
        .filter(Boolean)
        .join('  ·  '),
    );
    doc.text(rightMeta, pageW - margin, 32, { align: 'right' });

    if (pageNum === 1) {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(18);
      doc.setTextColor(22, 30, 46);
      doc.text(sanitizePdfText(options.heading || 'Assessment Overview Matrix'), margin, 58);

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9.5);
      doc.setTextColor(90, 100, 118);
      const sub = sanitizePdfText(
        options.subtitle ||
          options.filterNote ||
          `${rows.length} ${rows.length === 1 ? 'assessment' : 'assessments'} · ${[avatar?.roleTitle, avatar?.department, avatar?.institution].filter(Boolean).join(' · ') || 'Academic Assessment Portfolio'}`,
      );
      doc.text(sub, margin, 74);
    }
  };

  let pageNum = 1;
  drawHeader(pageNum);

  // Summary KPI matrix strip on page 1
  const liveCount = rows.filter((r) => r.status === 'Live').length;
  const sebCount = rows.filter((r) => r.deliveryMode === 'SEB Locked').length;
  const untimedCount = rows.filter((r) => r.durationLabel === 'Untimed').length;
  const totalMarks = rows.reduce((s, r) => s + r.marks, 0);

  const kpis = [
    { label: 'TOTAL PAPERS', value: String(rows.length) },
    { label: 'LIVE / OPEN', value: String(liveCount) },
    { label: 'SEB LOCKED', value: String(sebCount) },
    { label: 'UNTIMED / FLEX', value: String(untimedCount) },
    { label: 'TOTAL MARKS', value: String(totalMarks) },
  ];

  const kpiY = 88;
  const kpiW = contentW / kpis.length;
  doc.setDrawColor(214, 219, 228);
  doc.setFillColor(246, 247, 250);
  doc.roundedRect(margin, kpiY, contentW, 42, 4, 4, 'FD');

  kpis.forEach((kpi, idx) => {
    const x = margin + idx * kpiW + 14;
    if (idx > 0) {
      doc.setDrawColor(224, 228, 236);
      doc.line(margin + idx * kpiW, kpiY + 8, margin + idx * kpiW, kpiY + 34);
    }
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    doc.setTextColor(100, 110, 128);
    doc.text(kpi.label, x, kpiY + 15);
    doc.setFontSize(14);
    doc.setTextColor(22, 30, 46);
    doc.text(kpi.value, x, kpiY + 33);
  });

  // Matrix table columns (sum = contentW ~ 770pt on A4 landscape)
  const cols = [
    { key: 'title', label: 'Assessment Title', w: contentW * 0.28, align: 'left' as const },
    { key: 'subject', label: 'Subject', w: contentW * 0.16, align: 'left' as const },
    { key: 'grade', label: 'Level', w: contentW * 0.09, align: 'left' as const },
    { key: 'code', label: 'Test Code', w: contentW * 0.10, align: 'left' as const },
    { key: 'deliveryMode', label: 'Delivery', w: contentW * 0.11, align: 'left' as const },
    { key: 'durationLabel', label: 'Timing', w: contentW * 0.08, align: 'center' as const },
    { key: 'marks', label: 'Marks', w: contentW * 0.06, align: 'right' as const },
    { key: 'questionCount', label: 'Qs', w: contentW * 0.04, align: 'right' as const },
    { key: 'status', label: 'Status', w: contentW * 0.08, align: 'center' as const },
  ];

  const drawTableHeader = (y: number) => {
    doc.setFillColor(ar, ag, ab);
    doc.rect(margin, y, contentW, 24, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.2);
    doc.setTextColor(255, 255, 255);
    let cx = margin;
    for (const col of cols) {
      const tx =
        col.align === 'right'
          ? cx + col.w - 8
          : col.align === 'center'
            ? cx + col.w / 2
            : cx + 8;
      doc.text(col.label.toUpperCase(), tx, y + 15, { align: col.align });
      cx += col.w;
    }
    return y + 24;
  };

  let curY = drawTableHeader(146);

  rows.forEach((row, idx) => {
    const titleLines = doc.splitTextToSize(sanitizePdfText(row.title), cols[0].w - 14);
    const subjLines = doc.splitTextToSize(sanitizePdfText(row.subject), cols[1].w - 14);
    const lineCount = Math.max(1, Math.min(3, Math.max(titleLines.length, subjLines.length)));
    const rowH = Math.max(24, lineCount * 11 + 12);

    if (curY + rowH > pageH - 42) {
      doc.addPage();
      pageNum += 1;
      drawHeader(pageNum);
      curY = drawTableHeader(50);
    }

    if (idx % 2 === 1) {
      doc.setFillColor(248, 249, 252);
      doc.rect(margin, curY, contentW, rowH, 'F');
    }

    // Matrix grid lines
    doc.setDrawColor(224, 228, 236);
    doc.setLineWidth(0.5);
    doc.line(margin, curY + rowH, margin + contentW, curY + rowH);

    let cx = margin;
    cols.forEach((col, cIdx) => {
      if (cIdx > 0) {
        doc.setDrawColor(234, 237, 242);
        doc.line(cx, curY, cx, curY + rowH);
      }
      const val =
        col.key === 'title'
          ? titleLines.slice(0, 3)
          : col.key === 'subject'
            ? subjLines.slice(0, 2)
            : sanitizePdfText(String((row as any)[col.key] ?? '—'));

      doc.setFont(
        col.key === 'code' ? 'courier' : 'helvetica',
        col.key === 'title' || col.key === 'code' || col.key === 'status' ? 'bold' : 'normal',
      );
      doc.setFontSize(col.key === 'code' ? 8.2 : 8.6);
      if (col.key === 'status') {
        if (row.status === 'Live') doc.setTextColor(22, 101, 52);
        else if (row.status === 'Closed') doc.setTextColor(153, 27, 27);
        else doc.setTextColor(82, 91, 108);
      } else if (col.key === 'deliveryMode' && row.deliveryMode === 'SEB Locked') {
        doc.setTextColor(ar, ag, ab);
      } else {
        doc.setTextColor(30, 38, 52);
      }

      const tx =
        col.align === 'right'
          ? cx + col.w - 8
          : col.align === 'center'
            ? cx + col.w / 2
            : cx + 8;
      doc.text(val, tx, curY + 15, { align: col.align });
      cx += col.w;
    });

    curY += rowH;
  });

  // Outer matrix frame line
  doc.setDrawColor(196, 203, 214);
  doc.setLineWidth(0.7);
  doc.line(margin, curY, margin + contentW, curY);

  // Subtle footer on every page
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p += 1) {
    doc.setPage(p);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.8);
    doc.setTextColor(125, 134, 148);
    const footerNote = sanitizePdfText(
      avatar?.institution
        ? `${avatar.institution} · Papertrail Academic Assessment Overview Matrix`
        : 'Papertrail · Official Academic Assessment Overview Matrix',
    );
    doc.text(footerNote, margin, pageH - 18);
    doc.text(`Page ${p} of ${totalPages}`, pageW - margin, pageH - 18, { align: 'right' });
  }

  const bytes = new Uint8Array(doc.output('arraybuffer'));
  const dateSlug = new Date().toISOString().slice(0, 10);
  const filename = `papertrail-assessment-matrix-${dateSlug}.pdf`;
  return { bytes, filename };
}

export async function downloadAssessmentOverviewMatrixPdf(
  papers: Array<Record<string, any>>,
  options: MatrixPdfOptions = {},
): Promise<string> {
  const { bytes, filename } = await buildAssessmentOverviewMatrixPdfBytes(papers, options);
  const blob = new Blob([bytes as unknown as BlobPart], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
  return filename;
}
