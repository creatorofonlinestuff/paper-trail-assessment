import { sanitizePdfText } from './rubricExport.ts';
import { normalizeFigureAsset, prepareFigureForPdf, rasterizeSvgDataUrl } from './pdf/pdfFigureUnifier.ts';
import {
  PDF_THEME_TOKENS,
  hexToPdfRgb,
  pdfContentPolicy,
  pdfTokenColor,
  resolvePdfAccent,
  type PdfDocumentKind,
  type PdfRgbTuple,
} from './pdf/pdfThemeTokens.ts';
import {
  type AcademicEmblemId,
  drawAcademicLogoToPdf,
  sanitizeSchoolLogoDataUrl,
} from './schoolBranding.ts';
import {
  AchievementScaleDefinition,
  BUILT_IN_ACHIEVEMENT_SCALES,
  evaluatePointsVsAchievement,
} from './achievementScale.ts';

export type AssessmentPdfPreset = PdfDocumentKind;

const QR_SURFACE = hexToPdfRgb(PDF_THEME_TOKENS.surface.elevated);

export interface AssessmentPdfOptions {
  preset: AssessmentPdfPreset;
  scale?: AchievementScaleDefinition;
  versionLabel?: string;
  institutionName?: string;
  departmentLine?: string;
  emblemId?: AcademicEmblemId;
  logoDataUrl?: string;
  showGovernanceFooter?: boolean;
  authorName?: string;
  accentHex?: string;
  invigilatorNotes?: string;
  permittedMaterials?: string;
  teacherComment?: string;
  strengths?: string;
  gaps?: string;
  nextActions?: string;
  includeDigitalLink?: boolean;
  digitalUrl?: string;
  criteria?: Array<{ id?: string; name?: string; max_marks?: number; weighting?: string; descriptor?: string }>;
  attempts?: Array<{
    id?: string;
    student_name?: string;
    marks_awarded?: number;
    total_marks?: number;
    status?: string;
    comment?: string;
  }>;
  /** Per-question teacher overrides, keyed by question id/label. Teacher copies only. */
  auditOverridesByQuestion?: Record<
    string,
    Record<string, { awarded?: number; justification?: string }>
  >;
}

function drawVectorQrStub(
  doc: any,
  seed: string,
  x: number,
  y: number,
  size: number,
  rgb: [number, number, number],
) {
  const cells = 11;
  const cell = size / cells;
  doc.setFillColor(QR_SURFACE[0], QR_SURFACE[1], QR_SURFACE[2]);
  doc.setDrawColor(rgb[0], rgb[1], rgb[2]);
  doc.setLineWidth(0.75);
  doc.rect(x - 2, y - 2, size + 4, size + 4, 'FD');

  let hash = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }

  doc.setFillColor(rgb[0], rgb[1], rgb[2]);
  for (let r = 0; r < cells; r++) {
    for (let c = 0; c < cells; c++) {
      const inFinder =
        (r < 3 && c < 3) || (r < 3 && c >= cells - 3) || (r >= cells - 3 && c < 3);
      if (inFinder) {
        const isBorder =
          r === 0 || r === 2 || c === 0 || c === 2 ||
          r === cells - 1 || r === cells - 3 || c === cells - 1 || c === cells - 3;
        const isCenter = (r === 1 && c === 1) || (r === 1 && c === cells - 2) || (r === cells - 2 && c === 1);
        if (isBorder || isCenter) {
          doc.rect(x + c * cell, y + r * cell, cell, cell, 'F');
        }
      } else {
        const bit = ((hash >>> ((r * cells + c) % 24)) ^ (r * 7 + c * 13)) & 1;
        if (bit === 1) {
          doc.rect(x + c * cell, y + r * cell, cell, cell, 'F');
        }
      }
    }
  }
}

export async function generateFormattedAssessmentPdf(
  assessment: Record<string, any>,
  questions: Array<Record<string, any>>,
  options: AssessmentPdfOptions,
): Promise<{ bytes: Uint8Array; filename: string }> {
  const { jsPDF } = await import('jspdf');
  const isLandscape = options.preset === 'matrix_only';
  const doc = new jsPDF({
    orientation: isLandscape ? 'landscape' : 'portrait',
    unit: 'pt',
    format: 'a4',
  });

  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const margin = PDF_THEME_TOKENS.page.margin;
  const contentW = pageW - margin * 2;
  const scale = options.scale || BUILT_IN_ACHIEVEMENT_SCALES[0];
  const accentRgb = resolvePdfAccent(options.accentHex);
  const FONT = PDF_THEME_TOKENS.typography.family.ui;
  const WEIGHT = PDF_THEME_TOKENS.typography.weight;
  const TYPE = PDF_THEME_TOKENS.typography.size;
  const INK = {
    primary: pdfTokenColor('ink.primary'),
    secondary: pdfTokenColor('ink.secondary'),
    muted: pdfTokenColor('ink.muted'),
    faint: pdfTokenColor('ink.faint'),
    inverse: pdfTokenColor('ink.inverse'),
  } as const;
  const SURFACE = {
    elevated: pdfTokenColor('surface.elevated'),
    sunken: pdfTokenColor('surface.sunken'),
    tinted: pdfTokenColor('surface.tinted'),
  } as const;
  const LINE = {
    base: pdfTokenColor('hairline.base'),
    strong: pdfTokenColor('hairline.strong'),
  } as const;
  const ACCENT = {
    base: accentRgb,
    soft: pdfTokenColor('accent.soft'),
    on: pdfTokenColor('accent.onAccent'),
  } as const;
  const applyInk = (color: PdfRgbTuple) => doc.setTextColor(color[0], color[1], color[2]);
  const applyFill = (color: PdfRgbTuple) => doc.setFillColor(color[0], color[1], color[2]);
  const applyStroke = (color: PdfRgbTuple) => doc.setDrawColor(color[0], color[1], color[2]);
  const title = sanitizePdfText(assessment?.title || 'Untitled Assessment');
  const subject = sanitizePdfText(
    assessment?.subject_name || assessment?.subject_label || assessment?.subject || 'General',
  );
  const level = sanitizePdfText(assessment?.grade || assessment?.ib_programme || assessment?.level || 'Standard');
  const durationMin = Number(assessment?.duration_minutes ?? 60);
  const durationLabel = assessment?.is_untimed || durationMin === 0 ? 'Untimed' : `${durationMin} minutes`;
  const computedMarks = questions.reduce((acc, q) => acc + (Number(q?.marks ?? q?.max_marks ?? 0) || 0), 0);
  const totalMarks = Number(assessment?.total_marks ?? assessment?.marks ?? computedMarks) || computedMarks;
  const versionLabel = sanitizePdfText(options.versionLabel || 'v1.0');
  const institution = sanitizePdfText(options.institutionName || 'Papertrail Academic Studio');
  const departmentLine = sanitizePdfText(options.departmentLine || '');
  const emblemId: AcademicEmblemId = options.emblemId || 'shield_crest';
  const safeLogoUrl = sanitizeSchoolLogoDataUrl(options.logoDataUrl);
  const hasHeaderEmblem = Boolean(safeLogoUrl || emblemId !== 'none');
  const showGovernanceFooter = options.showGovernanceFooter !== false;
  const author = sanitizePdfText(options.authorName || '');
  const code = sanitizePdfText(String(assessment?.code || '').toUpperCase());
  const generatedDate = new Date().toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });

  const presetTitles: Record<AssessmentPdfPreset, string> = {
    student_copy: 'STUDENT QUESTION PAPER',
    teacher_copy: 'TEACHER COPY & MARK SCHEME',
    results_report: 'RESULTS REPORT · POINTS & ACHIEVEMENT LEVELS',
    matrix_only: 'PRINTABLE GRADING MATRIX',
    branded_export: 'BRANDED ASSESSMENT PORTFOLIO',
  };
  const contentPolicy = pdfContentPolicy(options.preset);

  let pageNum = 1;
  let y = 0;

  const drawPageChrome = (num: number) => {
    applyFill(ACCENT.base);
    doc.rect(0, 0, pageW, num === 1 ? 8 : 6, 'F');

    if (num === 1) {
      const logoSize = 36;
      const logoDrawn = hasHeaderEmblem
        ? drawAcademicLogoToPdf(doc, {
            x: margin,
            y: 18,
            size: logoSize,
            emblemId,
            schoolName: institution,
            accentRgb,
            logoDataUrl: safeLogoUrl,
          })
        : false;
      const textX = margin + (logoDrawn ? logoSize + 11 : 0);
      const rightMetaW = 145;
      const schoolTextW = Math.max(140, contentW - (logoDrawn ? logoSize + 11 : 0) - rightMetaW);

      doc.setFont(FONT, WEIGHT.bold);
      doc.setFontSize(12);
      applyInk(ACCENT.base);
      const instLines = doc.splitTextToSize(institution.toUpperCase(), schoolTextW);
      doc.text(instLines.slice(0, 2), textX, 30);

      if (departmentLine) {
        doc.setFont(FONT, WEIGHT.regular);
        doc.setFontSize(TYPE.table);
        applyInk(INK.muted);
        const deptY = instLines.length > 1 ? 52 : 43;
        doc.text(doc.splitTextToSize(departmentLine, schoolTextW)[0] || '', textX, deptY);
      }

      doc.setFont(FONT, WEIGHT.bold);
      doc.setFontSize(7.8);
      applyInk(ACCENT.base);
      doc.text(presetTitles[options.preset], pageW - margin, 29, { align: 'right' });

      doc.setFont(FONT, WEIGHT.regular);
      doc.setFontSize(7.8);
      applyInk(INK.muted);
      const metaRight = [author, generatedDate, versionLabel, `Page ${num}`].filter(Boolean).join('  ·  ');
      doc.text(sanitizePdfText(metaRight), pageW - margin, 42, { align: 'right' });

      applyStroke(LINE.base);
      doc.setLineWidth(0.75);
      doc.line(margin, PDF_THEME_TOKENS.page.headerSafeZone, pageW - margin, PDF_THEME_TOKENS.page.headerSafeZone);
    } else {
      doc.setFont(FONT, WEIGHT.bold);
      doc.setFontSize(TYPE.label);
      applyInk(ACCENT.base);
      doc.text(`${institution.toUpperCase()}  |  ${presetTitles[options.preset]}`, margin, 26);

      doc.setFont(FONT, WEIGHT.regular);
      applyInk(INK.muted);
      const metaRight = [author, generatedDate, versionLabel, `Page ${num}`].filter(Boolean).join('  ·  ');
      doc.text(sanitizePdfText(metaRight), pageW - margin, 26, { align: 'right' });
    }

    applyStroke(LINE.base);
    doc.setLineWidth(0.5);
    doc.line(margin, pageH - PDF_THEME_TOKENS.page.footerSafeZone, pageW - margin, pageH - PDF_THEME_TOKENS.page.footerSafeZone);
    doc.setFontSize(TYPE.caption);
    applyInk(INK.faint);
    const footerCopy = showGovernanceFooter
      ? `${title}  ·  ${subject} (${level})  ·  Human-confirmed grading · Points & Achievement Levels separate`
      : `${title}  ·  ${subject} (${level})`;
    const footerBaseline = pageH - PDF_THEME_TOKENS.page.footerSafeZone + 12;
    doc.text(sanitizePdfText(footerCopy), margin, footerBaseline);
    if (code) {
      doc.text(`Code: ${code}`, pageW - margin, footerBaseline, { align: 'right' });
    }
  };

  const ensureSpace = (needed: number) => {
    if (y + needed > pageH - PDF_THEME_TOKENS.page.contentBottomInset) {
      doc.addPage();
      pageNum++;
      drawPageChrome(pageNum);
      y = PDF_THEME_TOKENS.page.bodyTop;
    }
  };

  const drawSectionHeading = (label: string, sub?: string) => {
    ensureSpace(34);
    applyFill(SURFACE.sunken);
    applyStroke(ACCENT.base);
    doc.setLineWidth(0.6);
    doc.rect(margin, y, contentW, sub ? 28 : 20, 'F');
    applyFill(ACCENT.base);
    doc.rect(margin, y, 4, sub ? 28 : 20, 'F');
    doc.setFont(FONT, WEIGHT.bold);
    doc.setFontSize(TYPE.heading);
    applyInk(INK.primary);
    doc.text(sanitizePdfText(label), margin + 12, y + 13.5);
    if (sub) {
      doc.setFont(FONT, WEIGHT.regular);
      doc.setFontSize(TYPE.label);
      applyInk(INK.muted);
      doc.text(sanitizePdfText(sub), margin + 12, y + 23.5);
    }
    y += (sub ? 36 : 28);
  };

  drawPageChrome(pageNum);

  // Title block below letterhead
  const hasQr = Boolean(options.includeDigitalLink && options.digitalUrl);
  const titleW = hasQr ? contentW - 76 : contentW;
  const titleStartY = 82;
  doc.setFont(FONT, WEIGHT.bold);
  doc.setFontSize(TYPE.title);
  applyInk(INK.primary);
  const titleLines = doc.splitTextToSize(title, titleW);
  doc.text(titleLines, margin, titleStartY);
  y = titleStartY + titleLines.length * 20;

  doc.setFont(FONT, WEIGHT.regular);
  doc.setFontSize(TYPE.subtitle);
  applyInk(INK.muted);
  doc.text(
    sanitizePdfText(
      `${subject}  ·  ${level}  ·  ${durationLabel}  ·  Total Raw Points: ${totalMarks}  ·  ${questions.length} question${questions.length === 1 ? '' : 's'}  ·  ${versionLabel}`,
    ),
    margin,
    y,
  );
  y += 14;

  if (hasQr && options.digitalUrl) {
    drawVectorQrStub(doc, options.digitalUrl, pageW - margin - 52, 70, 48, accentRgb);
    doc.setFontSize(6.5);
    applyInk(INK.muted);
    doc.text('Digital version', pageW - margin - 28, 127, { align: 'center' });
    doc.setFontSize(TYPE.label);
    applyInk(ACCENT.base);
    doc.text(sanitizePdfText(`Digital link: ${options.digitalUrl}`), margin, y);
    y += 12;
  }

  // Metadata / Candidate box for student, teacher, or branded presets
  if (options.preset === 'student_copy' || options.preset === 'teacher_copy' || options.preset === 'branded_export') {
    y += 4;
    applyStroke(LINE.strong);
    applyFill(SURFACE.tinted);
    doc.rect(margin, y, contentW, 44, 'FD');
    doc.setFont(FONT, WEIGHT.bold);
    doc.setFontSize(TYPE.label);
    applyInk(INK.secondary);
    doc.text('CANDIDATE NAME: __________________________________', margin + 10, y + 17);
    doc.text('CLASS / ID: ___________________', margin + contentW * 0.56, y + 17);
    doc.text('DATE: _______________', margin + 10, y + 34);
    doc.text(`RAW POINTS: ______ / ${totalMarks}`, margin + contentW * 0.34, y + 34);
    doc.text('ACHIEVEMENT LEVEL: _______________', margin + contentW * 0.62, y + 34);
    y += 54;

    const instrText = sanitizePdfText(
      assessment?.instructions ||
        'Read each question carefully. Show full working and justify reasoning where required. Raw marks earned are mapped transparently to criterion achievement levels.',
    );
    const permitted = sanitizePdfText(
      options.permittedMaterials || 'Blue/black pen, ruler, calculator (where permitted by subject rules).',
    );
    const invig = sanitizePdfText(options.invigilatorNotes || '');

    doc.setFont(FONT, WEIGHT.bold);
    doc.setFontSize(TYPE.body);
    applyInk(INK.secondary);
    doc.text('Instructions & Permitted Materials', margin, y);
    y += 11;
    doc.setFont(FONT, WEIGHT.regular);
    doc.setFontSize(TYPE.body);
    applyInk(INK.secondary);
    const instrLines = doc.splitTextToSize(instrText, contentW);
    doc.text(instrLines, margin, y);
    y += instrLines.length * 11 + 4;
    doc.text(`Permitted materials: ${permitted}`, margin, y);
    y += 11;
    if (invig && contentPolicy.invigilatorNotes) {
      const invigLines = doc.splitTextToSize(`Invigilator notes: ${invig}`, contentW);
      doc.text(invigLines, margin, y);
      y += invigLines.length * 11 + 4;
    }
    y += 8;
  }

  // Question Paper / Mark Scheme sections
  if (options.preset === 'student_copy' || options.preset === 'teacher_copy' || options.preset === 'branded_export') {
    const showAnswers = contentPolicy.markscheme;
    drawSectionHeading(
      showAnswers ? 'Question Paper, Mark Scheme & Examiner Notes' : 'Question Paper & Answer Spaces',
      showAnswers
        ? 'Includes raw point allocations, expected answers, and rubric criteria.'
        : 'Answer in the lined spaces provided. Total raw points are shown beside each question.',
    );

    if (questions.length === 0) {
      doc.setFont(FONT, WEIGHT.italic);
      doc.setFontSize(TYPE.subtitle);
      applyInk(INK.faint);
      doc.text('No questions added to this assessment yet.', margin, y + 10);
      y += 24;
    }

    for (const [idx, q] of questions.entries()) {
      const qMarks = Number(q?.marks ?? q?.max_marks ?? 0) || 0;
      const promptRaw = String(q?.prompt ?? q?.question_text ?? q?.text ?? 'Question prompt');
      const promptLines = doc.splitTextToSize(sanitizePdfText(promptRaw), contentW - 65);
      const qHeight = Math.max(24, promptLines.length * 12 + 12);
      ensureSpace(qHeight + (showAnswers ? 46 : Math.min(7, Math.max(3, qMarks)) * 16 + 12));

      doc.setFont(FONT, WEIGHT.bold);
      doc.setFontSize(10);
      applyInk(INK.primary);
      doc.text(`Q${idx + 1}.`, margin, y + 10);
      doc.setFont(FONT, WEIGHT.regular);
      doc.text(promptLines, margin + 26, y + 10);

      doc.setFont(FONT, WEIGHT.bold);
      doc.setFontSize(TYPE.body);
      applyInk(ACCENT.base);
      doc.text(`[${qMarks} pt${qMarks === 1 ? '' : 's'}]`, pageW - margin, y + 10, { align: 'right' });

      y += promptLines.length * 12 + 10;

      const figureSource = String((q as any)?.image_data_url ?? '');
      if (figureSource) {
        const asset = normalizeFigureAsset({
          id: `q${idx + 1}-figure`,
          source: figureSource,
          caption: String((q as any)?.media_caption ?? ''),
          role: 'stimulus',
          teacherOnly: Boolean((q as any)?.figure_teacher_only),
        });
        const prepared = await prepareFigureForPdf(asset, {
          targetWidthPt: contentW - 65,
          policy: contentPolicy,
          rasterizer: typeof document !== 'undefined' ? rasterizeSvgDataUrl : undefined,
        });
        if (prepared.ok && prepared.dataUrl && prepared.format) {
          ensureSpace(prepared.heightPt + 18);
          try {
            doc.addImage(prepared.dataUrl, prepared.format, margin + 26, y + 4, prepared.widthPt, prepared.heightPt);
            y += prepared.heightPt + 8;
            if (prepared.caption) {
              doc.setFont(FONT, WEIGHT.italic);
              doc.setFontSize(TYPE.caption);
              applyInk(INK.muted);
              doc.text(doc.splitTextToSize(sanitizePdfText(prepared.caption), contentW - 65), margin + 26, y);
              y += 10;
            }
          } catch {
            /* a broken figure must never abort the paper */
          }
        }
      }

      if (contentPolicy.studentAnswerSpaces) {
        const lineCount = Math.min(10, Math.max(3, Math.ceil(qMarks * 1.1)));
        applyStroke(LINE.base);
        doc.setLineWidth(0.5);
        for (let l = 0; l < lineCount; l++) {
          ensureSpace(18);
          y += 16;
          doc.line(margin + 24, y, pageW - margin, y);
        }
        y += 12;
      } else {
        const ans = sanitizePdfText(String(q?.answer_key ?? q?.model_answer ?? q?.mark_scheme ?? ''));
        const rub = sanitizePdfText(String(q?.rubric ?? q?.marking_notes ?? q?.criterion_label ?? ''));
        if (ans || rub) {
          const boxText = [
            ans ? `Mark Scheme / Expected Answer: ${ans}` : '',
            rub ? `Rubric / Examiner Annotation: ${rub}` : '',
          ]
            .filter(Boolean)
            .join('\n');
          const boxLines = doc.splitTextToSize(boxText, contentW - 40);
          const bh = boxLines.length * 11 + 12;
          ensureSpace(bh + 8);
          applyFill(SURFACE.tinted);
          applyStroke(LINE.base);
          doc.rect(margin + 24, y, contentW - 24, bh, 'FD');
          doc.setFont(FONT, WEIGHT.regular);
          doc.setFontSize(TYPE.body);
          applyInk(INK.secondary);
          doc.text(boxLines, margin + 32, y + 12);
          y += bh + 10;
        } else {
          y += 8;
        }
      }

      const overrideKeys = [
        String((q as any)?.id ?? ''),
        String((q as any)?.question_id ?? ''),
        String((q as any)?.label ?? ''),
        String(idx + 1),
      ].filter(Boolean);
      const overrides =
        overrideKeys.map((key) => options.auditOverridesByQuestion?.[key]).find((entry) => entry && Object.keys(entry).length) ??
        null;
      const overrideEntries = overrides ? Object.entries(overrides) : [];
      if (overrideEntries.length > 0 && (contentPolicy.markscheme || contentPolicy.attemptResults)) {
        const lines = overrideEntries.map(
          ([pointId, entry]) =>
            `${pointId} = ${entry?.awarded ?? 'kept'} - ${String(entry?.justification ?? '').slice(0, 220)}`,
        );
        const textLines = doc.splitTextToSize(lines.join('\n'), contentW - 60);
        const blockHeight = textLines.length * 10 + 20;
        ensureSpace(blockHeight + 6);
        applyFill(hexToPdfRgb(PDF_THEME_TOKENS.semantic.warningSoft));
        doc.rect(margin + 24, y, contentW - 24, blockHeight, 'F');
        doc.setFont(FONT, WEIGHT.bold);
        doc.setFontSize(TYPE.label);
        applyInk(hexToPdfRgb(PDF_THEME_TOKENS.semantic.warning));
        doc.text('Adjusted by teacher', margin + 30, y + 11);
        doc.setFont(FONT, WEIGHT.regular);
        doc.setFontSize(TYPE.caption);
        applyInk(INK.secondary);
        doc.text(textLines, margin + 30, y + 23);
        y += blockHeight + 6;
      }
    }
  }

  // Grading Matrix & Transparent Points-to-Achievement Mapping Table
  if (
    options.preset === 'matrix_only' ||
    options.preset === 'results_report' ||
    options.preset === 'teacher_copy' ||
    options.preset === 'branded_export'
  ) {
    drawSectionHeading(
      'Achievement-Level Mapping Table (Points vs. Achievement Levels)',
      `Scale: ${scale.name} — Points are raw marks earned; Achievement Levels interpret performance qualitatively against criteria.`,
    );

    const colWidths = [contentW * 0.2, contentW * 0.12, contentW * 0.14, contentW * 0.14, contentW * 0.4];
    const headers = ['Achievement Level', 'Grade / Band', '% Range', 'Raw Points Band', 'Performance Descriptor'];
    const rowH = 20;
    ensureSpace(rowH * (scale.bands.length + 1) + 12);

    applyFill(ACCENT.base);
    doc.rect(margin, y, contentW, rowH, 'F');
    doc.setFont(FONT, WEIGHT.bold);
    doc.setFontSize(TYPE.label);
    applyInk(INK.inverse);
    let cx = margin + 6;
    headers.forEach((h, i) => {
      doc.text(h, cx, y + 13);
      cx += colWidths[i];
    });
    y += rowH;

    scale.bands.forEach((band, idx) => {
      const minPts = totalMarks > 0 ? Math.round((band.minPct / 100) * totalMarks) : 0;
      const maxPts = totalMarks > 0 ? Math.round((band.maxPct / 100) * totalMarks) : 0;
      const descLines = doc.splitTextToSize(sanitizePdfText(band.descriptor), colWidths[4] - 10);
      const rh = Math.max(20, descLines.length * 10.5 + 8);
      ensureSpace(rh);

      applyFill(idx % 2 === 0 ? SURFACE.elevated : SURFACE.tinted);
      applyStroke(LINE.base);
      doc.rect(margin, y, contentW, rh, 'FD');

      doc.setFont(FONT, WEIGHT.bold);
      doc.setFontSize(TYPE.table);
      applyInk(INK.primary);
      cx = margin + 6;
      doc.text(sanitizePdfText(band.label), cx, y + 13);
      cx += colWidths[0];

      doc.setFont(FONT, WEIGHT.regular);
      doc.text(sanitizePdfText(band.gradeCode), cx, y + 13);
      cx += colWidths[1];
      doc.text(`${band.minPct}% – ${band.maxPct}%`, cx, y + 13);
      cx += colWidths[2];
      doc.text(totalMarks > 0 ? `${minPts} – ${maxPts} / ${totalMarks}` : '—', cx, y + 13);
      cx += colWidths[3];
      doc.text(descLines, cx, y + 12);
      y += rh;
    });
    y += 14;
  }

  // Criteria Rubric Matrix if criteria provided
  const criteriaList = options.criteria || [];
  if (criteriaList.length > 0 && contentPolicy.criteriaTable) {
    drawSectionHeading(
      'Assessment Criteria & Weightings',
      'Subject criteria linked to this assessment.',
    );
    const cWidths = [contentW * 0.28, contentW * 0.14, contentW * 0.14, contentW * 0.44];
    ensureSpace(24);
    applyFill(SURFACE.sunken);
    doc.rect(margin, y, contentW, 18, 'F');
    doc.setFont(FONT, WEIGHT.bold);
    doc.setFontSize(TYPE.label);
    applyInk(INK.primary);
    doc.text('Criterion', margin + 6, y + 12);
    doc.text('Max Points', margin + cWidths[0] + 6, y + 12);
    doc.text('Weighting', margin + cWidths[0] + cWidths[1] + 6, y + 12);
    doc.text('Focus / Descriptor', margin + cWidths[0] + cWidths[1] + cWidths[2] + 6, y + 12);
    y += 18;

    criteriaList.forEach((c) => {
      const desc = doc.splitTextToSize(sanitizePdfText(c.descriptor || '—'), cWidths[3] - 10);
      const rh = Math.max(19, desc.length * 10 + 8);
      ensureSpace(rh);
      applyStroke(LINE.base);
      doc.rect(margin, y, contentW, rh, 'D');
      doc.setFont(FONT, WEIGHT.bold);
      doc.setFontSize(TYPE.table);
      doc.text(sanitizePdfText(c.name || 'Criterion'), margin + 6, y + 12);
      doc.setFont(FONT, WEIGHT.regular);
      doc.text(String(c.max_marks ?? '—'), margin + cWidths[0] + 6, y + 12);
      doc.text(sanitizePdfText(c.weighting || 'Equal'), margin + cWidths[0] + cWidths[1] + 6, y + 12);
      doc.text(desc, margin + cWidths[0] + cWidths[1] + cWidths[2] + 6, y + 12);
      y += rh;
    });
    y += 14;
  }

  // SEPARATE Raw Points Report & Achievement-Level Report (for results_report / matrix_only / branded_export)
  const attempts = options.attempts || [];
  if (options.preset === 'results_report' || options.preset === 'matrix_only' || (options.preset === 'branded_export' && attempts.length > 0)) {
    drawSectionHeading(
      'Section A · Raw Points Report',
      'Exact numerical marks awarded out of total available test points (before qualitative banding).',
    );

    if (attempts.length === 0) {
      doc.setFont(FONT, WEIGHT.italic);
      doc.setFontSize(8.8);
      applyInk(INK.muted);
      doc.text('No graded student submissions recorded yet. Blank printable template row shown below.', margin, y + 10);
      y += 18;
    }

    const displayAttempts = attempts.length > 0
      ? attempts
      : [{ student_name: 'Sample Candidate (Template)', marks_awarded: Math.round(totalMarks * 0.68), total_marks: totalMarks, status: 'template' }];

    const pW = [contentW * 0.36, contentW * 0.18, contentW * 0.14, contentW * 0.14, contentW * 0.18];
    ensureSpace(22);
    applyFill(SURFACE.sunken);
    doc.rect(margin, y, contentW, 18, 'F');
    doc.setFont(FONT, WEIGHT.bold);
    doc.setFontSize(TYPE.label);
    applyInk(INK.primary);
    doc.text('Student', margin + 6, y + 12);
    doc.text('Raw Points Earned', margin + pW[0] + 6, y + 12);
    doc.text('Total Points', margin + pW[0] + pW[1] + 6, y + 12);
    doc.text('Percentage', margin + pW[0] + pW[1] + pW[2] + 6, y + 12);
    doc.text('Status', margin + pW[0] + pW[1] + pW[2] + pW[3] + 6, y + 12);
    y += 18;

    displayAttempts.forEach((a) => {
      const tot = Number(a.total_marks || totalMarks || 0);
      const earned = Number(a.marks_awarded || 0);
      const ev = evaluatePointsVsAchievement(earned, tot, scale);
      ensureSpace(19);
      applyStroke(LINE.base);
      doc.rect(margin, y, contentW, 18, 'D');
      doc.setFont(FONT, WEIGHT.regular);
      doc.setFontSize(TYPE.table);
      applyInk(INK.primary);
      doc.text(sanitizePdfText(a.student_name || 'Student'), margin + 6, y + 12);
      doc.text(String(ev.pointsEarned), margin + pW[0] + 6, y + 12);
      doc.text(String(ev.totalPoints || '—'), margin + pW[0] + pW[1] + 6, y + 12);
      doc.text(ev.percentageLabel, margin + pW[0] + pW[1] + pW[2] + 6, y + 12);
      doc.text(sanitizePdfText(a.status || 'submitted'), margin + pW[0] + pW[1] + pW[2] + pW[3] + 6, y + 12);
      y += 18;
    });
    y += 14;

    drawSectionHeading(
      'Section B · Achievement-Level Report',
      `Criterion-based performance interpretation using "${scale.name}" — shown separately from raw points.`,
    );

    const aW = [contentW * 0.28, contentW * 0.18, contentW * 0.14, contentW * 0.4];
    ensureSpace(22);
    applyFill(ACCENT.base);
    doc.rect(margin, y, contentW, 18, 'F');
    doc.setFont(FONT, WEIGHT.bold);
    doc.setFontSize(TYPE.label);
    applyInk(INK.inverse);
    doc.text('Student', margin + 6, y + 12);
    doc.text('Achievement Level', margin + aW[0] + 6, y + 12);
    doc.text('Grade / Band', margin + aW[0] + aW[1] + 6, y + 12);
    doc.text('Transparent Mapping Summary', margin + aW[0] + aW[1] + aW[2] + 6, y + 12);
    y += 18;

    displayAttempts.forEach((a) => {
      const tot = Number(a.total_marks || totalMarks || 0);
      const earned = Number(a.marks_awarded || 0);
      const ev = evaluatePointsVsAchievement(earned, tot, scale);
      ensureSpace(20);
      applyStroke(LINE.base);
      doc.rect(margin, y, contentW, 19, 'D');
      doc.setFont(FONT, WEIGHT.bold);
      doc.setFontSize(8.1);
      applyInk(INK.primary);
      doc.text(sanitizePdfText(a.student_name || 'Student'), margin + 6, y + 12.5);
      doc.text(sanitizePdfText(ev.achievementLabel), margin + aW[0] + 6, y + 12.5);
      doc.setFont(FONT, WEIGHT.regular);
      doc.text(sanitizePdfText(ev.gradeCode), margin + aW[0] + aW[1] + 6, y + 12.5);
      doc.text(sanitizePdfText(ev.transparentSummary), margin + aW[0] + aW[1] + aW[2] + 6, y + 12.5);
      y += 19;
    });
    y += 14;
  }

  // Optional Teacher Comments, Strengths, Gaps, Next Actions
  if (options.teacherComment || options.strengths || options.gaps || options.nextActions) {
    drawSectionHeading('Examiner Comments & Next Learning Actions');
    const blocks: Array<[string, string | undefined]> = [
      ['Overall Comment', options.teacherComment],
      ['Key Strengths', options.strengths],
      ['Priority Gaps', options.gaps],
      ['Recommended Next Actions', options.nextActions],
    ];
    for (const [heading, text] of blocks) {
      if (!text?.trim()) continue;
      const lines = doc.splitTextToSize(sanitizePdfText(text), contentW - 16);
      ensureSpace(lines.length * 11 + 22);
      doc.setFont(FONT, WEIGHT.bold);
      doc.setFontSize(TYPE.body);
      applyInk(ACCENT.base);
      doc.text(heading, margin, y + 10);
      y += 13;
      doc.setFont(FONT, WEIGHT.regular);
      doc.setFontSize(TYPE.body);
      applyInk(INK.secondary);
      doc.text(lines, margin + 8, y + 2);
      y += lines.length * 11 + 8;
    }
  }

  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 48) || 'assessment';
  const filename = `${slug}-${options.preset.replace(/_/g, '-')}.pdf`;
  const bytes = new Uint8Array(doc.output('arraybuffer'));
  return { bytes, filename };
}

export function triggerPdfDownload(bytes: Uint8Array, filename: string): void {
  const blob = new Blob([bytes.buffer as ArrayBuffer], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}
