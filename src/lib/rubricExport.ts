import { RubricTemplate } from './rubricTemplates';
import { escapeCsvCell } from '../utils/aiAnalysis';
import { TeacherAvatarProfile, hexToRgbTuple } from './teacherAvatar';

export interface RubricPdfExportOptions {
  includeGradingSlip?: boolean;
  generatedDate?: string;
  teacherAvatar?: TeacherAvatarProfile | null;
}

function slugifyFilename(value: string): string {
  return (
    String(value || 'rubric')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 56) || 'rubric'
  );
}

export function buildRubricExportFilename(
  templates: RubricTemplate[],
  ext: 'csv' | 'pdf' | 'zip',
): string {
  if (templates.length === 1) {
    return `${slugifyFilename(templates[0].id || templates[0].title)}.${ext}`;
  }
  if (ext === 'zip') {
    return `tea-rubric-package-${templates.length}.zip`;
  }
  return `tea-rubric-templates-${templates.length}.${ext}`;
}

export function buildRubricCsv(templates: RubricTemplate[]): string {
  const headers = [
    'Template ID',
    'Framework',
    'Standard Code',
    'Rubric Title',
    'Subject',
    'Grade Band',
    'Total Points',
    'Trait / Criterion',
    'Trait Max Points',
    'Score Band',
    'Numeric Points',
    'Performance Level',
    'Official Band Descriptor',
    'Scoring Rule',
    'Reported Scale Note',
    'Source Reference',
  ];

  const rows: string[] = [headers.map(escapeCsvCell).join(',')];

  for (const tpl of templates) {
    for (const trait of tpl.traits) {
      for (const band of trait.bands) {
        const line = [
          tpl.id,
          tpl.framework,
          tpl.standardCode,
          tpl.title,
          tpl.subject,
          tpl.gradeBand,
          tpl.totalPoints,
          trait.name,
          trait.maxPoints,
          band.level,
          band.points,
          band.title,
          band.descriptor,
          tpl.scoringRule || '',
          tpl.reportedScaleNote || '',
          tpl.sourceReference,
        ];
        rows.push(line.map(escapeCsvCell).join(','));
      }
    }
  }

  return rows.join('\r\n');
}

export function downloadRubricCsv(templates: RubricTemplate[]): string {
  if (!templates.length) return '';
  const filename = buildRubricExportFilename(templates, 'csv');
  const csv = '\uFEFF' + buildRubricCsv(templates);
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  return filename;
}

/**
 * Normalizes typographic symbols that jsPDF's built-in Helvetica (WinAnsi)
 * cannot encode directly so exported PDF text is always crisp and readable.
 */
export function sanitizePdfText(text: string): string {
  return String(text || '')
    .replace(/[\u2013\u2014]/g, ' - ')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\u2026/g, '...')
    .replace(/\u00B7/g, ' | ')
    .replace(/\u00D7/g, 'x')
    .replace(/\u2192/g, '->')
    .replace(/\u00A7/g, 'Sec. ')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

export async function buildRubricPdfArrayBuffer(
  templates: RubricTemplate[],
  options: RubricPdfExportOptions = {},
): Promise<ArrayBuffer> {
  const { jsPDF } = await import('jspdf');
  const doc = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'letter' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 42;
  const contentWidth = pageWidth - margin * 2;
  const footerY = pageHeight - 26;
  const includeGradingSlip = options.includeGradingSlip !== false;
  const avatar = options.teacherAvatar || null;
  const [accentR, accentG, accentB] = avatar ? hexToRgbTuple(avatar.accentHex) : [159, 18, 57];
  const generatedDate =
    options.generatedDate ||
    new Date().toLocaleDateString('en-US', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    });

  const colScoreW = 54;
  const colLevelW = 116;
  const colDescW = contentWidth - colScoreW - colLevelW;

  const ensureSpace = (currentY: number, needed: number): number => {
    if (currentY + needed <= footerY - 14) return currentY;
    doc.addPage();
    return margin + 8;
  };

  templates.forEach((tpl, tplIndex) => {
    if (tplIndex > 0) doc.addPage();
    let y = margin;

    // Top accent bar
    doc.setFillColor(accentR, accentG, accentB);
    doc.rect(margin, y, contentWidth, 4, 'F');
    y += 16;

    // Framework kicker & max points badge
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(accentR, accentG, accentB);
    doc.text(sanitizePdfText(`${tpl.framework.toUpperCase()}  |  ${tpl.standardCode}`), margin, y);

    doc.setFillColor(247, 247, 245);
    doc.setDrawColor(212, 212, 216);
    doc.roundedRect(pageWidth - margin - 82, y - 10, 82, 28, 5, 5, 'FD');
    doc.setFontSize(7);
    doc.setTextColor(113, 113, 122);
    doc.text('MAX SCALE', pageWidth - margin - 41, y, { align: 'center' });
    doc.setFontSize(11);
    doc.setTextColor(159, 18, 57);
    doc.text(`${tpl.totalPoints} pts`, pageWidth - margin - 41, y + 12, { align: 'center' });

    y += 14;

    // Rubric title
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(15);
    doc.setTextColor(24, 24, 27);
    const titleLines = doc.splitTextToSize(sanitizePdfText(tpl.title), contentWidth - 96);
    doc.text(titleLines, margin, y);
    y += titleLines.length * 18 + 2;

    // Subject & grade band metadata
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.setTextColor(82, 82, 91);
    doc.text(sanitizePdfText(`${tpl.subject}  |  ${tpl.gradeBand}`), margin, y);
    y += 14;

    // Summary
    doc.setFontSize(9.2);
    doc.setTextColor(39, 39, 42);
    const summaryLines = doc.splitTextToSize(sanitizePdfText(tpl.summary), contentWidth);
    doc.text(summaryLines, margin, y);
    y += summaryLines.length * 12.5 + 6;

    if (tpl.reportedScaleNote) {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.5);
      doc.setTextColor(24, 24, 27);
      const scaleLines = doc.splitTextToSize(sanitizePdfText(tpl.reportedScaleNote), contentWidth);
      doc.text(scaleLines, margin, y);
      y += scaleLines.length * 11.5 + 4;
    }

    // Optional official scoring rule callout (e.g., TEA Zero Rule)
    if (tpl.scoringRule) {
      const ruleLines = doc.splitTextToSize(
        sanitizePdfText(`SCORING RULE: ${tpl.scoringRule}`),
        contentWidth - 20,
      );
      const boxH = ruleLines.length * 11.5 + 14;
      y = ensureSpace(y, boxH + 10);
      doc.setFillColor(254, 243, 199);
      doc.setDrawColor(217, 119, 6);
      doc.setLineWidth(0.7);
      doc.roundedRect(margin, y, contentWidth, boxH, 5, 5, 'FD');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.3);
      doc.setTextColor(120, 53, 15);
      doc.text(ruleLines, margin + 10, y + 13);
      y += boxH + 12;
    } else {
      y += 6;
    }

    // Optional printable student grading header slip
    if (includeGradingSlip) {
      const slipH = 32;
      y = ensureSpace(y, slipH + 10);
      doc.setFillColor(247, 247, 245);
      doc.setDrawColor(212, 212, 216);
      doc.setLineWidth(0.6);
      doc.roundedRect(margin, y, contentWidth, slipH, 4, 4, 'FD');
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8.2);
      doc.setTextColor(82, 82, 91);
      doc.text('Student: ______________________________', margin + 10, y + 19);
      doc.text('Class / Period: ______________', margin + 232, y + 19);
      doc.text(`Score: ______ / ${tpl.totalPoints}`, pageWidth - margin - 92, y + 19);
      y += slipH + 14;
    }

    // Traits & band tables
    for (const trait of tpl.traits) {
      y = ensureSpace(y, 68);

      // Trait header bar
      doc.setFillColor(241, 240, 238);
      doc.setDrawColor(212, 212, 216);
      doc.setLineWidth(0.6);
      doc.rect(margin, y, contentWidth, 22, 'FD');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9.4);
      doc.setTextColor(24, 24, 27);
      doc.text(sanitizePdfText(trait.name), margin + 8, y + 14);
      doc.setFontSize(8.4);
      doc.setTextColor(82, 82, 91);
      doc.text(`0-${trait.maxPoints} pts`, pageWidth - margin - 8, y + 14, { align: 'right' });
      y += 22;

      // Table column headers
      doc.setFillColor(250, 250, 249);
      doc.rect(margin, y, contentWidth, 18, 'FD');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.6);
      doc.setTextColor(113, 113, 122);
      doc.text('SCORE', margin + 8, y + 12);
      doc.text('PERFORMANCE LEVEL', margin + colScoreW + 8, y + 12);
      doc.text('OFFICIAL BAND DESCRIPTOR', margin + colScoreW + colLevelW + 8, y + 12);
      y += 18;

      trait.bands.forEach((band, bandIdx) => {
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(8.4);
        const levelLines = doc.splitTextToSize(sanitizePdfText(band.title), colLevelW - 14);
        const descLines = doc.splitTextToSize(sanitizePdfText(band.descriptor), colDescW - 14);
        const lineCount = Math.max(levelLines.length, descLines.length, 1);
        const rowH = Math.max(24, lineCount * 11.4 + 11);

        y = ensureSpace(y, rowH);

        if (bandIdx % 2 === 1) {
          doc.setFillColor(250, 250, 249);
          doc.rect(margin, y, contentWidth, rowH, 'F');
        }
        doc.setDrawColor(228, 228, 231);
        doc.setLineWidth(0.5);
        doc.rect(margin, y, colScoreW, rowH, 'S');
        doc.rect(margin + colScoreW, y, colLevelW, rowH, 'S');
        doc.rect(margin + colScoreW + colLevelW, y, colDescW, rowH, 'S');

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(8.8);
        doc.setTextColor(159, 18, 57);
        doc.text(sanitizePdfText(band.level), margin + 8, y + 14);

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(8.2);
        doc.setTextColor(24, 24, 27);
        doc.text(levelLines, margin + colScoreW + 8, y + 14);

        doc.setFont('helvetica', 'normal');
        doc.setFontSize(8.2);
        doc.setTextColor(39, 39, 42);
        doc.text(descLines, margin + colScoreW + colLevelW + 8, y + 14);

        y += rowH;
      });

      y += 12;
    }

    // Teacher comments lines when grading slip enabled
    if (includeGradingSlip) {
      y = ensureSpace(y, 44);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.8);
      doc.setTextColor(82, 82, 91);
      doc.text('TEACHER FEEDBACK / EVIDENCE NOTES:', margin, y + 8);
      doc.setDrawColor(212, 212, 216);
      doc.line(margin, y + 22, pageWidth - margin, y + 22);
      doc.line(margin, y + 36, pageWidth - margin, y + 36);
      y += 44;
    }

    // Source reference note
    y = ensureSpace(y, 18);
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(7.6);
    doc.setTextColor(113, 113, 122);
    const srcLines = doc.splitTextToSize(
      sanitizePdfText(`Source alignment: ${tpl.sourceReference}`),
      contentWidth,
    );
    doc.text(srcLines, margin, y + 6);
  });

  // Page footers across all generated pages
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setDrawColor(228, 228, 231);
    doc.setLineWidth(0.5);
    doc.line(margin, footerY - 8, pageWidth - margin, footerY - 8);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(113, 113, 122);
    doc.text(
      sanitizePdfText(
        `${avatar?.institution || 'Papertrail'} · TEA Rubric Sheet${avatar?.displayName ? `  |  ${avatar.displayName}` : ''}  |  Exported ${generatedDate}`,
      ),
      margin,
      footerY + 4,
    );
    doc.text(`Page ${p} of ${totalPages}`, pageWidth - margin, footerY + 4, { align: 'right' });
  }

  return doc.output('arraybuffer');
}

export async function downloadRubricPdf(
  templates: RubricTemplate[],
  options: RubricPdfExportOptions = {},
): Promise<string> {
  if (!templates.length) return '';
  const buffer = await buildRubricPdfArrayBuffer(templates, options);
  const filename = buildRubricExportFilename(templates, 'pdf');
  const blob = new Blob([buffer], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1200);
  return filename;
}

/**
 * Packages selected rubric templates into a structured offline-printing ZIP archive
 * containing individual print-ready PDFs, CSV sheets, a unified summary CSV,
 * a manifest.json index, and a README.txt guide.
 */
export async function buildRubricPackageZip(
  templates: RubricTemplate[],
  options: RubricPdfExportOptions = {},
): Promise<{ zipBytes: Uint8Array; filename: string; fileList: string[] }> {
  const JSZipModule = await import('jszip');
  const JSZip = JSZipModule.default || (JSZipModule as any);
  const zip = new JSZip();

  const generatedDate =
    options.generatedDate ||
    new Date().toLocaleDateString('en-US', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    });
  const avatar = options.teacherAvatar || null;
  const fileList: string[] = [];

  // Unified CSV across all selected templates
  const combinedCsv = '\uFEFF' + buildRubricCsv(templates);
  zip.file('all-rubrics-summary.csv', combinedCsv);
  fileList.push('all-rubrics-summary.csv');

  // Combined PDF packet for instant duplex printing
  const combinedPdf = await buildRubricPdfArrayBuffer(templates, { ...options, generatedDate });
  zip.file('print-all-rubrics-packet.pdf', combinedPdf);
  fileList.push('print-all-rubrics-packet.pdf');

  // Individual CSV & PDF files per template
  const manifestEntries: Array<Record<string, unknown>> = [];
  for (const tpl of templates) {
    const slug = slugifyFilename(tpl.id || tpl.title);
    const csvPath = `csv/${slug}.csv`;
    const pdfPath = `pdf/${slug}.pdf`;
    zip.file(csvPath, '\uFEFF' + buildRubricCsv([tpl]));
    const singlePdf = await buildRubricPdfArrayBuffer([tpl], { ...options, generatedDate });
    zip.file(pdfPath, singlePdf);
    fileList.push(csvPath, pdfPath);
    manifestEntries.push({
      id: tpl.id,
      title: tpl.title,
      framework: tpl.framework,
      standardCode: tpl.standardCode,
      subject: tpl.subject,
      gradeBand: tpl.gradeBand,
      totalPoints: tpl.totalPoints,
      teaTags: tpl.tags,
      csvFile: csvPath,
      pdfFile: pdfPath,
    });
  }

  const manifest = {
    packageFormat: 'papertrail-rubric-archive-v1',
    generatedDate,
    templateCount: templates.length,
    preparedBy: avatar
      ? {
          displayName: avatar.displayName,
          roleTitle: avatar.roleTitle,
          department: avatar.department,
          institution: avatar.institution,
        }
      : null,
    templates: manifestEntries,
  };
  zip.file('manifest.json', JSON.stringify(manifest, null, 2));
  fileList.push('manifest.json');

  const readme = [
    'PAPERTRAIL · TEA RUBRIC LIBRARY OFFLINE PRINT PACKAGE',
    '====================================================',
    `Generated: ${generatedDate}`,
    avatar ? `Prepared by: ${avatar.displayName} (${[avatar.roleTitle, avatar.department, avatar.institution].filter(Boolean).join(' · ')})` : '',
    `Templates included: ${templates.length}`,
    '',
    'CONTENTS:',
    '- print-all-rubrics-packet.pdf  -> Single combined PDF ready for offline printing',
    '- all-rubrics-summary.csv       -> Unified spreadsheet of all rubric bands & descriptors',
    '- pdf/<template>.pdf            -> Individual print-ready PDF rubric sheets',
    '- csv/<template>.csv            -> Individual CSV rubric sheets',
    '- manifest.json                 -> Structured metadata & TEA standard code index',
    '',
    'INCLUDED RUBRICS:',
    ...templates.map(
      (t, i) => `${i + 1}. ${t.title} [${t.standardCode}] — ${t.subject} (${t.totalPoints} pts)`,
    ),
    '',
  ]
    .filter((line) => line !== undefined)
    .join('\n');
  zip.file('README.txt', readme);
  fileList.push('README.txt');

  const zipBytes: Uint8Array = await zip.generateAsync({ type: 'uint8array' });
  const filename = buildRubricExportFilename(templates, 'zip');
  return { zipBytes, filename, fileList };
}

export async function downloadRubricPackageZip(
  templates: RubricTemplate[],
  options: RubricPdfExportOptions = {},
): Promise<string> {
  if (!templates.length) return '';
  const { zipBytes, filename } = await buildRubricPackageZip(templates, options);
  const blob = new Blob([zipBytes as unknown as BlobPart], { type: 'application/zip' });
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
