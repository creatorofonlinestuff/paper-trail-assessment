import { stripLatexToPlainText } from './diagramBlocks.ts';
import { BulkExportPaperItem, isGradableQuestion } from './paperUtils.ts';
import { sanitizePdfText } from './rubricExport.ts';
import {
  type SchoolBrandingProfile,
  drawAcademicLogoToPdf,
  loadSavedSchoolBranding,
} from './schoolBranding.ts';
import { TeacherAvatarProfile, hexToRgbTuple } from './teacherAvatar.ts';

export interface PaperExportOptions {
  studentMode?: boolean;
  showAnswerLines?: boolean;
  includeAnswerKeys?: boolean;
  pageBreakBetween?: boolean;
  teacherAvatar?: TeacherAvatarProfile | null;
  schoolBranding?: Partial<SchoolBrandingProfile> | null;
  generatedDate?: string;
}

function slugify(value: string): string {
  return (
    String(value || 'assessment-paper')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60) || 'assessment-paper'
  );
}

/**
 * Strips markdown & inline LaTeX syntax into crisp, readable exam paper text
 * suitable for direct jsPDF WinAnsi output without garbled characters.
 */
export function cleanPaperExportText(raw: string): string {
  const input = String(raw || '')
    .replace(/\r\n/g, '\n')
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, '[Figure: $1]')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/`([^`]+)`/g, '$1');

  const lines = input.split('\n').map((line) => {
    const trimmed = line.trim();
    if (/^\|[\s:|-]+\|$/.test(trimmed)) return '';
    if (trimmed.startsWith('|') && trimmed.endsWith('|')) {
      return trimmed
        .slice(1, -1)
        .split('|')
        .map((c) => sanitizePdfText(stripLatexToPlainText(c.trim())))
        .join('  |  ');
    }
    return sanitizePdfText(stripLatexToPlainText(trimmed));
  });

  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

export function buildPaperExportFilename(
  papers: BulkExportPaperItem[],
  ext: 'pdf' | 'doc' | 'json',
): string {
  if (papers.length === 1) {
    const code = papers[0].paper.code ? `-${slugify(papers[0].paper.code)}` : '';
    return `${slugify(papers[0].paper.title || 'paper')}${code}.${ext}`;
  }
  return `papertrail-exam-pack-${papers.length}.${ext}`;
}

export async function buildPapersPdfBlob(
  papers: BulkExportPaperItem[],
  options: PaperExportOptions = {},
): Promise<{ blob: Blob; filename: string }> {
  const { jsPDF } = await import('jspdf');
  const doc = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'letter' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 44;
  const contentWidth = pageWidth - margin * 2;
  const footerY = pageHeight - 28;

  const studentMode = options.studentMode !== false;
  const showAnswerLines = options.showAnswerLines !== false;
  const includeAnswerKeys = !studentMode && Boolean(options.includeAnswerKeys);
  const pageBreakBetween = options.pageBreakBetween !== false;
  const avatar = options.teacherAvatar || null;
  const fallbackSchool = avatar?.institution || 'Papertrail Academic Studio';
  const savedBranding = loadSavedSchoolBranding(fallbackSchool);
  const schoolBranding: SchoolBrandingProfile = {
    ...savedBranding,
    ...(options.schoolBranding || {}),
    schoolName: String(options.schoolBranding?.schoolName || savedBranding.schoolName || fallbackSchool),
  };
  const [accentR, accentG, accentB] = avatar
    ? hexToRgbTuple(avatar.accentHex)
    : hexToRgbTuple(schoolBranding.accentHex || '#1E3A5F');
  const generatedDate =
    options.generatedDate ||
    new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });

  const ensureSpace = (y: number, needed: number): number => {
    if (y + needed <= footerY - 14) return y;
    doc.addPage();
    return margin + 6;
  };

  let y = margin;

  papers.forEach((entry, paperIdx) => {
    if (paperIdx > 0) {
      if (pageBreakBetween) {
        doc.addPage();
        y = margin;
      } else {
        y = ensureSpace(y + 20, 140);
      }
    }

    const paper = entry.paper || {};
    const subject = paper.subject_name || paper.subject_label || 'Assessment';
    const duration = Number(paper.duration_minutes || 60);
    const totalMarks = Number(entry.totalMarks || 0);

    // Top rule in educator accent color
    doc.setFillColor(accentR, accentG, accentB);
    doc.rect(margin, y, contentWidth, 3.5, 'F');
    y += 12;

    // Academic emblem / school logo + Institution & educator header row
    const logoDrawn = drawAcademicLogoToPdf(doc, {
      x: margin,
      y,
      size: 32,
      emblemId: schoolBranding.emblemId,
      schoolName: schoolBranding.schoolName,
      accentRgb: [accentR, accentG, accentB],
      logoDataUrl: schoolBranding.logoDataUrl,
    });
    const headerX = margin + (logoDrawn ? 40 : 0);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(accentR, accentG, accentB);
    const leftKicker = sanitizePdfText(
      [schoolBranding.schoolName.toUpperCase(), subject.toUpperCase()].filter(Boolean).join('  |  '),
    );
    doc.text(leftKicker, headerX, y + 12);

    if (schoolBranding.departmentLine) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.8);
      doc.setTextColor(96, 104, 118);
      doc.text(sanitizePdfText(schoolBranding.departmentLine), headerX, y + 23);
    }

    if (paper.code) {
      doc.setFont('courier', 'bold');
      doc.setFontSize(9);
      doc.setTextColor(63, 63, 70);
      doc.text(`TEST CODE: ${sanitizePdfText(String(paper.code))}`, pageWidth - margin, y + 12, {
        align: 'right',
      });
    }
    y += logoDrawn ? 40 : 28;

    // Paper Title
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(17);
    doc.setTextColor(24, 24, 27);
    const titleLines = doc.splitTextToSize(
      sanitizePdfText(paper.title || 'Untitled Assessment'),
      contentWidth,
    );
    doc.text(titleLines, margin, y);
    y += titleLines.length * 20 + 2;

    // Metadata strip
    const metaText = sanitizePdfText(
      [
        paper.ib_programme || paper.grade,
        paper.topic,
        paper.exam_stakes,
        `${duration} minutes`,
        `${totalMarks} total marks`,
        includeAnswerKeys ? 'TEACHER EDITION (WITH MARKSCHEME)' : 'CANDIDATE PAPER',
      ]
        .filter(Boolean)
        .join('  |  '),
    );
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.setTextColor(82, 82, 91);
    const metaLines = doc.splitTextToSize(metaText, contentWidth);
    doc.text(metaLines, margin, y);
    y += metaLines.length * 12 + 8;

    // Educator attribution strip (Monogram emblem + name/role)
    if (avatar) {
      doc.setFillColor(247, 247, 245);
      doc.setDrawColor(212, 212, 216);
      doc.setLineWidth(0.5);
      doc.roundedRect(margin, y, contentWidth, 26, 4, 4, 'FD');

      doc.setFillColor(accentR, accentG, accentB);
      doc.roundedRect(margin + 6, y + 4, 18, 18, 3, 3, 'F');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.5);
      doc.setTextColor(255, 255, 255);
      doc.text(sanitizePdfText(avatar.monogram || 'ED'), margin + 15, y + 15.5, { align: 'center' });

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.4);
      doc.setTextColor(24, 24, 27);
      const educatorLine = sanitizePdfText(
        `Prepared by ${avatar.displayName}${avatar.roleTitle ? `  |  ${avatar.roleTitle}` : ''}${
          avatar.department ? `  |  ${avatar.department}` : ''
        }`,
      );
      doc.text(educatorLine, margin + 31, y + 16);
      y += 34;
    }

    // Candidate details box (always clean in student mode)
    if (studentMode) {
      doc.setDrawColor(161, 161, 170);
      doc.setLineWidth(0.6);
      doc.roundedRect(margin, y, contentWidth, 34, 4, 4, 'S');
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8.5);
      doc.setTextColor(63, 63, 70);
      doc.text('Candidate Name: _____________________________', margin + 10, y + 21);
      doc.text('Student Code: ____________', margin + 258, y + 21);
      doc.text(`Score: _____ / ${totalMarks}`, pageWidth - margin - 88, y + 21);
      y += 44;
    }

    // Instructions
    if (paper.instructions) {
      const cleanedInstr = cleanPaperExportText(paper.instructions);
      const instrLines = doc.splitTextToSize(cleanedInstr, contentWidth - 18);
      const boxH = instrLines.length * 12 + 22;
      y = ensureSpace(y, boxH + 8);
      doc.setFillColor(248, 250, 252);
      doc.setDrawColor(203, 213, 225);
      doc.roundedRect(margin, y, contentWidth, boxH, 4, 4, 'FD');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8);
      doc.setTextColor(51, 65, 85);
      doc.text('INSTRUCTIONS TO CANDIDATES', margin + 10, y + 13);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8.8);
      doc.setTextColor(39, 39, 42);
      doc.text(instrLines, margin + 10, y + 25);
      y += boxH + 14;
    }

    // Questions
    let qCounter = 0;
    for (const q of entry.questions || []) {
      if (q.question_type === 'section') {
        const heading = cleanPaperExportText(q.prompt || 'Section');
        const label = q.label ? cleanPaperExportText(q.label).toUpperCase() : '';
        const desc = q.source ? cleanPaperExportText(q.source) : '';
        const descLines = desc ? doc.splitTextToSize(desc, contentWidth) : [];
        y = ensureSpace(y, 38 + descLines.length * 11.5);
        y += 6;
        doc.setDrawColor(accentR, accentG, accentB);
        doc.setLineWidth(1);
        doc.line(margin, y, pageWidth - margin, y);
        y += 14;
        if (label) {
          doc.setFont('helvetica', 'bold');
          doc.setFontSize(7.8);
          doc.setTextColor(accentR, accentG, accentB);
          doc.text(label, margin, y);
          y += 12;
        }
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(12);
        doc.setTextColor(24, 24, 27);
        const hLines = doc.splitTextToSize(heading, contentWidth);
        doc.text(hLines, margin, y);
        y += hLines.length * 15 + 2;
        if (descLines.length) {
          doc.setFont('helvetica', 'normal');
          doc.setFontSize(8.8);
          doc.setTextColor(82, 82, 91);
          doc.text(descLines, margin, y);
          y += descLines.length * 11.5 + 4;
        }
        y += 6;
        continue;
      }

      if (q.question_type === 'content' || !isGradableQuestion(q)) {
        const title = cleanPaperExportText(q.label || '');
        const body = cleanPaperExportText([q.prompt, q.source].filter(Boolean).join('\n\n'));
        const bodyLines = body ? doc.splitTextToSize(body, contentWidth - 16) : [];
        const boxH = (title ? 14 : 0) + bodyLines.length * 11.5 + 16;
        y = ensureSpace(y, Math.min(boxH + 10, 140));
        doc.setFillColor(250, 250, 249);
        doc.setDrawColor(228, 228, 231);
        doc.roundedRect(margin, y, contentWidth, boxH, 3, 3, 'FD');
        let innerY = y + 13;
        if (title) {
          doc.setFont('helvetica', 'bold');
          doc.setFontSize(9);
          doc.setTextColor(24, 24, 27);
          doc.text(title, margin + 8, innerY);
          innerY += 13;
        }
        if (bodyLines.length) {
          doc.setFont('helvetica', 'normal');
          doc.setFontSize(8.7);
          doc.setTextColor(39, 39, 42);
          doc.text(bodyLines, margin + 8, innerY);
        }
        y += boxH + 10;
        continue;
      }

      qCounter += 1;
      const qLabel = cleanPaperExportText(q.label || String(qCounter));
      const marks = Number(q.marks || 0);
      const promptText = cleanPaperExportText(q.prompt || '');
      const promptLines = doc.splitTextToSize(`${qLabel}.  ${promptText}`, contentWidth - 68);
      y = ensureSpace(y, promptLines.length * 13 + 28);

      // Question header & marks
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9.8);
      doc.setTextColor(24, 24, 27);
      doc.text(promptLines, margin, y);

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.8);
      doc.setTextColor(accentR, accentG, accentB);
      doc.text(`[${marks} ${marks === 1 ? 'mark' : 'marks'}]`, pageWidth - margin, y, {
        align: 'right',
      });
      y += promptLines.length * 13 + 4;

      // Supporting source text
      if (q.source) {
        const srcLines = doc.splitTextToSize(cleanPaperExportText(q.source), contentWidth - 18);
        const srcH = srcLines.length * 11.2 + 12;
        y = ensureSpace(y, Math.min(srcH + 6, 120));
        doc.setFillColor(247, 247, 245);
        doc.setDrawColor(228, 228, 231);
        doc.rect(margin + 6, y, contentWidth - 12, srcH, 'FD');
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(8.4);
        doc.setTextColor(63, 63, 70);
        doc.text(srcLines, margin + 12, y + 12);
        y += srcH + 6;
      }

      // Embedded diagram image (if valid PNG/JPEG dataUrl)
      if (
        typeof q.image_data_url === 'string' &&
        /^data:image\/(png|jpeg|jpg);base64,/i.test(q.image_data_url)
      ) {
        try {
          const imgFormat = q.image_data_url.startsWith('data:image/png') ? 'PNG' : 'JPEG';
          const imgW = Math.min(280, contentWidth - 20);
          const imgH = 140;
          y = ensureSpace(y, imgH + 16);
          doc.addImage(q.image_data_url, imgFormat, margin + 10, y, imgW, imgH, undefined, 'FAST');
          y += imgH + 6;
          if (q.media_caption) {
            doc.setFont('helvetica', 'italic');
            doc.setFontSize(7.8);
            doc.setTextColor(113, 113, 122);
            doc.text(cleanPaperExportText(q.media_caption), margin + 10, y + 6);
            y += 12;
          }
        } catch {
          // Skip unreadable image gracefully
        }
      }

      // MCQ options
      if (Array.isArray(q.options) && q.options.length > 0) {
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(9.2);
        doc.setTextColor(39, 39, 42);
        q.options.forEach((opt: string, optIdx: number) => {
          const letter = String.fromCharCode(65 + optIdx);
          const optLines = doc.splitTextToSize(`${letter}.  ${cleanPaperExportText(opt)}`, contentWidth - 28);
          y = ensureSpace(y, optLines.length * 12 + 5);
          doc.setDrawColor(161, 161, 170);
          doc.circle(margin + 12, y - 3, 4.2, 'S');
          doc.text(optLines, margin + 22, y);
          y += optLines.length * 12 + 4;
        });
        y += 4;
      } else if (q.question_type === 'true_false') {
        y = ensureSpace(y, 20);
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(9.2);
        doc.setTextColor(39, 39, 42);
        doc.text('[   ] True        [   ] False', margin + 14, y);
        y += 18;
      } else if (showAnswerLines) {
        const lineCount = Math.max(2, Math.min(12, Math.ceil(marks * 1.4)));
        for (let i = 0; i < lineCount; i++) {
          y = ensureSpace(y, 17);
          doc.setDrawColor(212, 212, 216);
          doc.setLineWidth(0.5);
          doc.line(margin + 6, y + 10, pageWidth - margin, y + 10);
          y += 16;
        }
        y += 4;
      }

      // Teacher markscheme / justification block
      if (includeAnswerKeys && (q.answer_key || q.explanation)) {
        const keyParts: string[] = [];
        if (q.answer_key) keyParts.push(`Markscheme: ${cleanPaperExportText(q.answer_key)}`);
        if (q.explanation) keyParts.push(`Examiner Justification: ${cleanPaperExportText(q.explanation)}`);
        const keyLines = doc.splitTextToSize(keyParts.join('\n'), contentWidth - 18);
        const boxH = keyLines.length * 11.2 + 14;
        y = ensureSpace(y, Math.min(boxH + 8, 120));
        doc.setFillColor(240, 253, 244);
        doc.setDrawColor(134, 239, 172);
        doc.roundedRect(margin + 4, y, contentWidth - 8, boxH, 3, 3, 'FD');
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(8.2);
        doc.setTextColor(20, 83, 45);
        doc.text(keyLines, margin + 11, y + 12);
        y += boxH + 8;
      }

      y += 8;
    }
  });

  // Page footers
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setDrawColor(228, 228, 231);
    doc.setLineWidth(0.5);
    doc.line(margin, footerY - 8, pageWidth - margin, footerY - 8);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.6);
    doc.setTextColor(113, 113, 122);
    const footerLeft = sanitizePdfText(
      [
        schoolBranding.schoolName || avatar?.institution || 'Papertrail TEA Practice',
        avatar?.signatureNote || '',
        `Exported ${generatedDate}`,
      ]
        .filter(Boolean)
        .join('  |  '),
    );
    doc.text(footerLeft.slice(0, 105), margin, footerY + 4);
    doc.text(`Page ${p} of ${totalPages}`, pageWidth - margin, footerY + 4, { align: 'right' });
  }

  const filename = buildPaperExportFilename(papers, 'pdf');
  const blob = doc.output('blob');
  return { blob, filename };
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export async function downloadPapersPdf(
  papers: BulkExportPaperItem[],
  options: PaperExportOptions = {},
): Promise<string> {
  if (!papers.length) return '';
  const { blob, filename } = await buildPapersPdfBlob(papers, options);
  triggerBlobDownload(blob, filename);
  return filename;
}

function escapeHtml(text: string): string {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function buildPapersWordHtml(
  papers: BulkExportPaperItem[],
  options: PaperExportOptions = {},
): string {
  const studentMode = options.studentMode !== false;
  const includeKeys = !studentMode && Boolean(options.includeAnswerKeys);
  const showLines = options.showAnswerLines !== false;
  const avatar = options.teacherAvatar || null;
  const fallbackSchool = avatar?.institution || 'Papertrail Academic Studio';
  const savedBranding = loadSavedSchoolBranding(fallbackSchool);
  const schoolName = String(options.schoolBranding?.schoolName || savedBranding.schoolName || fallbackSchool);
  const departmentLine = String(options.schoolBranding?.departmentLine ?? savedBranding.departmentLine ?? '');
  const accent = avatar?.accentHex || schoolBrandingOrDefaultHex(options.schoolBranding?.accentHex || savedBranding.accentHex);

  function schoolBrandingOrDefaultHex(val?: string) {
    return /^#[0-9A-Fa-f]{6}$/.test(String(val || '')) ? String(val) : '#1E3A5F';
  }

  const bodyHtml = papers
    .map((entry, idx) => {
      const p = entry.paper || {};
      const pageBreak = idx > 0 && options.pageBreakBetween !== false ? 'page-break-before: always;' : '';
      let qSeq = 0;
      const qHtml = (entry.questions || [])
        .map((q) => {
          if (q.question_type === 'section') {
            return `<div style="margin:22px 0 10px;border-top:2px solid ${accent};padding-top:8px;">
              ${q.label ? `<div style="font-size:10pt;font-weight:bold;color:${accent};text-transform:uppercase;">${escapeHtml(cleanPaperExportText(q.label))}</div>` : ''}
              <h2 style="margin:2px 0;font-size:14pt;">${escapeHtml(cleanPaperExportText(q.prompt || 'Section'))}</h2>
              ${q.source ? `<p style="color:#52525b;font-size:10pt;">${escapeHtml(cleanPaperExportText(q.source))}</p>` : ''}
            </div>`;
          }
          if (q.question_type === 'content' || !isGradableQuestion(q)) {
            return `<div style="background:#f8fafc;border:1px solid #d4d4d8;padding:10px 12px;margin:12px 0;">
              ${q.label ? `<strong>${escapeHtml(cleanPaperExportText(q.label))}</strong><br/>` : ''}
              <span>${escapeHtml(cleanPaperExportText([q.prompt, q.source].filter(Boolean).join('\n'))).replace(/\n/g, '<br/>')}</span>
            </div>`;
          }
          qSeq += 1;
          const lbl = q.label || String(qSeq);
          const marks = Number(q.marks || 0);
          const opts = Array.isArray(q.options) && q.options.length
            ? `<ol type="A" style="margin:6px 0 8px 22px;">${q.options
                .map((o: string) => `<li style="margin:3px 0;">${escapeHtml(cleanPaperExportText(o))}</li>`)
                .join('')}</ol>`
            : '';
          const lines =
            showLines && !['multiple_choice', 'multiple_select', 'true_false'].includes(q.question_type)
              ? Array.from({ length: Math.max(2, Math.min(10, Math.ceil(marks * 1.4))) })
                  .map(() => `<div style="border-bottom:1px solid #cbd5e1;height:20pt;"></div>`)
                  .join('')
              : '';
          const key =
            includeKeys && (q.answer_key || q.explanation)
              ? `<div style="background:#f0fdf4;border:1px solid #86efac;padding:8px 10px;margin-top:8px;font-size:9.5pt;color:#14532d;">
                  ${q.answer_key ? `<div><strong>Markscheme:</strong> ${escapeHtml(cleanPaperExportText(q.answer_key)).replace(/\n/g, '<br/>')}</div>` : ''}
                  ${q.explanation ? `<div style="margin-top:4px;"><strong>Justification:</strong> ${escapeHtml(cleanPaperExportText(q.explanation)).replace(/\n/g, '<br/>')}</div>` : ''}
                </div>`
              : '';
          return `<div style="margin:14px 0;">
            <table style="width:100%;border-collapse:collapse;">
              <tr>
                <td style="font-weight:bold;vertical-align:top;">${escapeHtml(lbl)}. ${escapeHtml(cleanPaperExportText(q.prompt || ''))}</td>
                <td style="width:80pt;text-align:right;font-weight:bold;color:${accent};vertical-align:top;">[${marks} ${marks === 1 ? 'mark' : 'marks'}]</td>
              </tr>
            </table>
            ${q.source ? `<div style="background:#f4f4f5;padding:7px 10px;margin:6px 0;font-size:9.5pt;">${escapeHtml(cleanPaperExportText(q.source)).replace(/\n/g, '<br/>')}</div>` : ''}
            ${opts}
            ${lines}
            ${key}
          </div>`;
        })
        .join('');

      return `<section style="${pageBreak}">
        <div style="border-top:4px solid ${accent};padding-top:10px;margin-bottom:14px;">
          <div style="font-size:9pt;font-weight:bold;color:${accent};text-transform:uppercase;">
            ${escapeHtml(schoolName)} &middot; ${escapeHtml(p.subject_name || p.subject_label || 'Assessment')}
            ${p.code ? ` &middot; Code: ${escapeHtml(p.code)}` : ''}
          </div>
          ${departmentLine ? `<div style="font-size:8.5pt;color:#52525b;">${escapeHtml(departmentLine)}</div>` : ''}
          <h1 style="margin:4px 0;font-size:20pt;font-family:Georgia,serif;">${escapeHtml(p.title || 'Untitled Assessment')}</h1>
          <div style="font-size:10pt;color:#52525b;">
            ${escapeHtml([p.grade, p.topic, `${p.duration_minutes || 60} minutes`, `${entry.totalMarks} total marks`].filter(Boolean).join(' · '))}
          </div>
          ${avatar ? `<div style="font-size:9pt;color:#3f3f46;margin-top:6px;">Prepared by <strong>${escapeHtml(avatar.displayName)}</strong>${avatar.roleTitle ? ` (${escapeHtml(avatar.roleTitle)})` : ''}</div>` : ''}
        </div>
        ${studentMode ? `<table style="width:100%;border:1px solid #a1a1aa;border-collapse:collapse;margin-bottom:12px;"><tr><td style="padding:8px;font-size:10pt;">Candidate Name: ______________________</td><td style="padding:8px;font-size:10pt;">Student Code: __________</td><td style="padding:8px;font-size:10pt;text-align:right;">Score: ____ / ${entry.totalMarks}</td></tr></table>` : ''}
        ${p.instructions ? `<div style="background:#f8fafc;border:1px solid #cbd5e1;padding:10px;margin-bottom:14px;font-size:10pt;"><strong>Instructions:</strong> ${escapeHtml(cleanPaperExportText(p.instructions))}</div>` : ''}
        ${qHtml}
      </section>`;
    })
    .join('');

  return `<!doctype html>
<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word">
<head><meta charset="utf-8"><title>Assessment Export</title></head>
<body style="font-family:Calibri,Arial,sans-serif;font-size:11pt;color:#18181b;line-height:1.45;">
${bodyHtml}
</body>
</html>`;
}

export function downloadPapersWord(
  papers: BulkExportPaperItem[],
  options: PaperExportOptions = {},
): string {
  if (!papers.length) return '';
  const html = buildPapersWordHtml(papers, options);
  const filename = buildPaperExportFilename(papers, 'doc');
  const blob = new Blob(['\uFEFF', html], { type: 'application/msword;charset=utf-8' });
  triggerBlobDownload(blob, filename);
  return filename;
}

export function downloadPapersJson(papers: BulkExportPaperItem[]): string {
  if (!papers.length) return '';
  const filename = buildPaperExportFilename(papers, 'json');
  const payload = {
    exportedAt: new Date().toISOString(),
    format: 'papertrail-tea-v2',
    papers: papers.map((entry) => ({
      ...entry.paper,
      total_marks: entry.totalMarks,
      questions: entry.questions,
    })),
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' });
  triggerBlobDownload(blob, filename);
  return filename;
}
