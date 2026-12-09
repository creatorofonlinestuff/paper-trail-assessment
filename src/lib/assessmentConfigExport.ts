/**
 * Structured Assessment Configuration Exporter (JSON + PDF Summary Blueprint)
 *
 * Produces a deterministic, versioned (schema_version "1.0.0"), re-importable
 * JSON specification separating assessment configuration from private learner data,
 * plus an accessible, selectable-text PDF Blueprint Summary for offline review.
 */

export type ExportScopePreset = 'full' | 'blueprint_only' | 'questions_only' | 'rubric_only';

export interface AssessmentConfigExportInput {
  id?: string;
  title: string;
  subject: string;
  level?: string;
  paperType?: string;
  durationMinutes?: number;
  language?: string;
  difficulty?: string;
  status?: string;
  version?: number;
  instructions?: string;
  globalContext?: string;
  exportedBy?: string;
  deliveryMode?: string;
  accessCode?: string;
  questions: Array<Record<string, any>>;
  criteria?: Array<Record<string, any>>;
  resources?: Array<Record<string, any>>;
  aiProvenance?: {
    provider?: string;
    model?: string;
    generatedAt?: string;
    templateVersion?: string;
  };
}

export interface AssessmentConfigJson {
  schema_version: '1.0.0';
  export_scope: ExportScopePreset;
  exported_at: string;
  exported_by: string;
  contains_student_data: false;
  assessment: {
    id: string;
    title: string;
    subject: string;
    level: string;
    paper_type: string;
    total_marks: number;
    duration_minutes: number;
    language: string;
    difficulty: string;
    global_context: string;
    status: string;
    delivery_mode: string;
    access_code: string;
    version: number;
    instructions: string;
  };
  blueprint?: {
    target_total_marks: number;
    question_count: number;
    mark_allocation: Record<string, number>;
    sections: Array<{
      id: string;
      title: string;
      marks: number;
      suggested_time_minutes: number;
      question_labels: string[];
    }>;
  };
  questions?: Array<{
    id: string;
    label: string;
    section: string;
    question_type: string;
    prompt: string;
    stimulus: string;
    marks: number;
    command_word: string;
    criterion: string;
    ao_tag: string;
    topic: string;
    answer_key: string;
    rubric: string;
  }>;
  grading?: {
    reporting_rule: string;
    achievement_scale: {
      type: 'criterion_based';
      levels: string[];
    };
    criteria: Array<{
      id: string;
      title: string;
      max_level: number;
      assigned_marks: number;
    }>;
  };
  resources?: Array<{
    id: string;
    title: string;
    type: string;
    file_name: string;
  }>;
  ai_generation: {
    provider: string;
    model: string;
    prompt_template_version: string;
    generated_at: string;
    validation_status: 'passed' | 'warnings';
    warnings: string[];
  };
}

export function slugifyFilename(title: string, version = 1): string {
  const base = String(title || 'assessment')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 56);
  return `${base || 'assessment'}-blueprint-v${Math.max(1, Math.round(version))}`;
}

function isGradableItem(q: Record<string, any>): boolean {
  const t = String(q?.question_type || q?.type || '').toLowerCase();
  return t !== 'instruction' && t !== 'text' && t !== 'section' && t !== 'heading' && t !== 'divider';
}

export function buildAssessmentConfigJson(
  input: AssessmentConfigExportInput,
  scope: ExportScopePreset = 'full',
  nowIso = new Date().toISOString(),
): AssessmentConfigJson {
  const rawQuestions = Array.isArray(input.questions) ? input.questions : [];
  const gradable = rawQuestions.filter(isGradableItem);

  const sectionMap = new Map<
    string,
    { title: string; marks: number; question_labels: string[] }
  >();
  const aoAllocation: Record<string, number> = {};
  const criterionMarks: Record<string, number> = {};
  const warnings: string[] = [];

  const normalizedQuestions = gradable.map((q, idx) => {
    const marks = Math.max(0, Number(q.marks ?? q.max_marks ?? 0));
    const label = String(q.label || `Q${idx + 1}`);
    const section = String(q.section_label || q.section || 'Section A · Main Paper').trim();
    const ao = String(q.ao_tag || q.assessment_objective || 'General').trim() || 'General';
    const criterion = String(q.criterion_label || q.criterion || 'Unassigned').trim() || 'Unassigned';
    const prompt = String(q.prompt || '').trim();
    const answerKey = String(q.answer_key || q.model_answer || '').trim();

    if (!prompt) warnings.push(`${label} has an empty question prompt.`);
    if (marks <= 0) warnings.push(`${label} has 0 marks assigned.`);
    if (!answerKey) warnings.push(`${label} is missing an answer guide / mark scheme.`);

    const secEntry = sectionMap.get(section) || { title: section, marks: 0, question_labels: [] };
    secEntry.marks += marks;
    secEntry.question_labels.push(label);
    sectionMap.set(section, secEntry);

    aoAllocation[ao] = (aoAllocation[ao] || 0) + marks;
    criterionMarks[criterion] = (criterionMarks[criterion] || 0) + marks;

    return {
      id: String(q.id || `q_${idx + 1}`),
      label,
      section,
      question_type: String(q.question_type || 'structured_response'),
      prompt,
      stimulus: String(q.source || q.stimulus || '').trim(),
      marks,
      command_word: String(q.command_term || q.command_word || '').trim(),
      criterion,
      ao_tag: ao,
      topic: String(q.topic || '').trim(),
      answer_key: answerKey,
      rubric: String(q.rubric || q.marking_notes || '').trim(),
    };
  });

  const totalMarks = normalizedQuestions.reduce((acc, q) => acc + q.marks, 0);
  const durationMinutes = Math.max(5, Math.round(Number(input.durationMinutes || 60)));

  const sections = Array.from(sectionMap.values()).map((sec, idx) => ({
    id: `section_${idx + 1}`,
    title: sec.title,
    marks: sec.marks,
    suggested_time_minutes:
      totalMarks > 0 ? Math.max(2, Math.round((sec.marks / totalMarks) * durationMinutes)) : 0,
    question_labels: sec.question_labels,
  }));

  const criteriaList = (input.criteria || []).map((c, idx) => {
    const title = String(c.name || c.title || `Criterion ${idx + 1}`);
    return {
      id: String(c.id || `crit_${idx + 1}`),
      title,
      max_level: Number(c.max_level ?? 8),
      assigned_marks: criterionMarks[title] || 0,
    };
  });

  const resourcesList = (input.resources || []).map((r, idx) => ({
    id: String(r.id || `res_${idx + 1}`),
    title: String(r.title || r.name || r.filename || `Resource ${idx + 1}`),
    type: String(r.category || r.type || 'document'),
    file_name: String(r.filename || r.name || ''),
  }));

  const payload: AssessmentConfigJson = {
    schema_version: '1.0.0',
    export_scope: scope,
    exported_at: nowIso,
    exported_by: String(input.exportedBy || 'teacher@papertrail.local'),
    contains_student_data: false,
    assessment: {
      id: String(input.id || slugifyFilename(input.title, input.version || 1)),
      title: String(input.title || 'Untitled assessment paper'),
      subject: String(input.subject || 'General'),
      level: String(input.level || 'IB MYP / DP'),
      paper_type: String(input.paperType || 'Assessment Paper'),
      total_marks: totalMarks,
      duration_minutes: durationMinutes,
      language: String(input.language || 'en'),
      difficulty: String(input.difficulty || 'balanced'),
      global_context: String(input.globalContext || ''),
      status: String(input.status || 'draft'),
      delivery_mode: String(input.deliveryMode || 'standard'),
      access_code: String(input.accessCode || ''),
      version: Math.max(1, Math.round(Number(input.version || 1))),
      instructions: String(input.instructions || ''),
    },
    ai_generation: {
      provider: String(input.aiProvenance?.provider || 'manual_or_mixed'),
      model: String(input.aiProvenance?.model || 'unspecified'),
      prompt_template_version: String(input.aiProvenance?.templateVersion || 'papertrail-blueprint-v1'),
      generated_at: String(input.aiProvenance?.generatedAt || nowIso),
      validation_status: warnings.length === 0 ? 'passed' : 'warnings',
      warnings: warnings.slice(0, 20),
    },
  };

  if (scope === 'full' || scope === 'blueprint_only') {
    payload.blueprint = {
      target_total_marks: totalMarks,
      question_count: normalizedQuestions.length,
      mark_allocation: aoAllocation,
      sections,
    };
    payload.resources = resourcesList;
  }
  if (scope === 'full' || scope === 'questions_only') {
    payload.questions = normalizedQuestions;
  }
  if (scope === 'full' || scope === 'blueprint_only' || scope === 'rubric_only') {
    payload.grading = {
      reporting_rule:
        'Raw points and criterion-based achievement levels are reported separately; achievement levels are not a direct linear conversion of raw points.',
      achievement_scale: {
        type: 'criterion_based',
        levels: ['Emerging (1–2)', 'Developing (3–4)', 'Secure (5–6)', 'Advanced (7–8)'],
      },
      criteria: criteriaList,
    };
  }

  return payload;
}

export function serializeAssessmentConfigJson(
  payload: AssessmentConfigJson,
  pretty = true,
): string {
  return JSON.stringify(payload, null, pretty ? 2 : undefined);
}

/**
 * Generates and downloads a selectable-text PDF Blueprint Summary using jsPDF.
 */
export async function downloadAssessmentBlueprintPdf(
  payload: AssessmentConfigJson,
  options?: { includeQuestions?: boolean },
): Promise<string> {
  const { jsPDF } = await import('jspdf');
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 44;
  const maxWidth = pageWidth - margin * 2;
  let y = 52;

  const ensureSpace = (needed: number) => {
    if (y + needed > pageHeight - 52) {
      doc.addPage();
      y = 52;
    }
  };

  const sectionHeader = (title: string) => {
    ensureSpace(34);
    y += 10;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(95, 78, 42);
    doc.text(title.toUpperCase(), margin, y);
    y += 5;
    doc.setDrawColor(210, 200, 180);
    doc.setLineWidth(0.7);
    doc.line(margin, y, pageWidth - margin, y);
    y += 14;
    doc.setTextColor(28, 28, 32);
  };

  // Document header banner
  doc.setFillColor(24, 29, 38);
  doc.rect(0, 0, pageWidth, 108, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(218, 181, 106);
  doc.text('PAPERTRAIL  ·  ASSESSMENT BLUEPRINT SUMMARY', margin, 32);

  doc.setFontSize(17);
  doc.setTextColor(255, 255, 255);
  const titleLines = doc.splitTextToSize(payload.assessment.title, maxWidth);
  doc.text(titleLines.slice(0, 2), margin, 56);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(210, 214, 222);
  const metaLine = [
    payload.assessment.subject,
    payload.assessment.level,
    `${payload.assessment.total_marks} raw marks`,
    `${payload.assessment.duration_minutes} min`,
    `v${payload.assessment.version}`,
  ]
    .filter(Boolean)
    .join('  ·  ');
  doc.text(metaLine, margin, 82);
  doc.setFontSize(8.5);
  doc.text(
    `Prepared by: ${payload.exported_by}   |   Exported: ${payload.exported_at.slice(0, 10)}   |   Schema ${payload.schema_version}`,
    margin,
    97,
  );

  y = 128;

  if (payload.assessment.instructions) {
    sectionHeader('Assessment Intent & Candidate Instructions');
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(10);
    const lines = doc.splitTextToSize(payload.assessment.instructions, maxWidth);
    ensureSpace(lines.length * 14 + 8);
    doc.text(lines, margin, y);
    y += lines.length * 14 + 6;
  }

  if (payload.blueprint) {
    sectionHeader('Section Structure & Time Allocation');
    doc.setFontSize(10);
    for (const sec of payload.blueprint.sections) {
      ensureSpace(20);
      doc.setFont('helvetica', 'bold');
      doc.text(sec.title, margin, y);
      doc.setFont('helvetica', 'normal');
      const right = `${sec.marks} marks  ·  ~${sec.suggested_time_minutes} min  (${sec.question_labels.join(', ')})`;
      doc.text(right, pageWidth - margin, y, { align: 'right' });
      y += 16;
    }
    ensureSpace(18);
    doc.setFont('helvetica', 'bold');
    doc.text('Total', margin, y + 2);
    doc.text(
      `${payload.blueprint.target_total_marks} raw marks  ·  ${payload.assessment.duration_minutes} min`,
      pageWidth - margin,
      y + 2,
      { align: 'right' },
    );
    y += 18;

    const aoEntries = Object.entries(payload.blueprint.mark_allocation);
    if (aoEntries.length > 0) {
      sectionHeader('Mark Allocation by Assessment Objective');
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(10);
      for (const [ao, pts] of aoEntries) {
        ensureSpace(16);
        const pct =
          payload.blueprint.target_total_marks > 0
            ? Math.round((pts / payload.blueprint.target_total_marks) * 100)
            : 0;
        doc.text(ao, margin, y);
        doc.text(`${pts} marks (${pct}%)`, pageWidth - margin, y, { align: 'right' });
        y += 15;
      }
    }
  }

  if (payload.grading) {
    sectionHeader('Grading Model (Points vs Achievement Levels)');
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9.5);
    const ruleLines = doc.splitTextToSize(payload.grading.reporting_rule, maxWidth);
    ensureSpace(ruleLines.length * 13 + 10);
    doc.text(ruleLines, margin, y);
    y += ruleLines.length * 13 + 8;
    if (payload.grading.criteria.length > 0) {
      for (const c of payload.grading.criteria) {
        ensureSpace(16);
        doc.text(`• ${c.title}`, margin, y);
        doc.text(`Max level ${c.max_level}`, pageWidth - margin, y, { align: 'right' });
        y += 14;
      }
    }
  }

  if (payload.resources && payload.resources.length > 0) {
    sectionHeader('Linked Resource Evidence');
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9.5);
    for (const r of payload.resources) {
      ensureSpace(15);
      doc.text(`• ${r.title}${r.file_name ? ` (${r.file_name})` : ''}`, margin, y);
      y += 14;
    }
  }

  if (options?.includeQuestions && payload.questions && payload.questions.length > 0) {
    sectionHeader(`Questions & Mark Scheme (${payload.questions.length} items)`);
    for (const q of payload.questions) {
      const qLines = doc.splitTextToSize(
        `${q.label}  [${q.marks} marks${q.command_word ? ` · ${q.command_word}` : ''}]: ${q.prompt.replace(/\*\*/g, '')}`,
        maxWidth,
      );
      ensureSpace(qLines.length * 13 + 28);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9.5);
      doc.text(qLines, margin, y);
      y += qLines.length * 13 + 3;
      if (q.answer_key) {
        doc.setFont('helvetica', 'italic');
        doc.setFontSize(8.8);
        doc.setTextColor(75, 78, 86);
        const aLines = doc.splitTextToSize(`Mark scheme: ${q.answer_key}`, maxWidth - 12);
        ensureSpace(aLines.length * 11 + 8);
        doc.text(aLines, margin + 10, y);
        y += aLines.length * 11 + 8;
        doc.setTextColor(28, 28, 32);
      } else {
        y += 6;
      }
    }
  }

  sectionHeader('Validation & Provenance');
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.text(
    `Validation status: ${payload.ai_generation.validation_status.toUpperCase()}   ·   Delivery mode: ${payload.assessment.delivery_mode.toUpperCase()}${payload.assessment.access_code ? `   ·   Code: ${payload.assessment.access_code}` : ''}`,
    margin,
    y,
  );
  y += 14;
  doc.text(
    `AI provenance: ${payload.ai_generation.provider} / ${payload.ai_generation.model}`,
    margin,
    y,
  );
  y += 16;
  if (payload.ai_generation.warnings.length > 0) {
    for (const w of payload.ai_generation.warnings.slice(0, 6)) {
      ensureSpace(14);
      doc.text(`! ${w}`, margin, y);
      y += 13;
    }
  }

  // Review signature footer
  ensureSpace(64);
  y += 18;
  doc.setDrawColor(160, 160, 168);
  doc.line(margin, y + 18, margin + 220, y + 18);
  doc.line(pageWidth - margin - 150, y + 18, pageWidth - margin, y + 18);
  doc.setFontSize(8.5);
  doc.setTextColor(95, 98, 106);
  doc.text('Reviewed & approved by', margin, y + 30);
  doc.text('Date', pageWidth - margin - 150, y + 30);

  const fileName = `${slugifyFilename(payload.assessment.title, payload.assessment.version)}.pdf`;
  doc.save(fileName);
  return fileName;
}
