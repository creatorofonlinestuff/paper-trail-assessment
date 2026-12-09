export type BulkResourceCategory =
  | 'question_paper'
  | 'mark_scheme'
  | 'syllabus'
  | 'rubric'
  | 'video'
  | 'audio'
  | 'slides_notes'
  | 'csv_import'
  | 'json_import'
  | 'resource';

export interface ImportedQuestionDraft {
  prompt: string;
  marks: number;
  answer_key: string;
  rubric: string;
  question_type: 'short_answer' | 'extended' | 'mcq';
  topic: string;
}

export interface ImportedAssessmentDraft {
  id: string;
  title: string;
  subject: string;
  level: string;
  topic: string;
  assessment_type: string;
  total_points: number;
  achievement_scale: string;
  source_file: string;
  tags: string[];
  questions: ImportedQuestionDraft[];
  errors: string[];
  warnings: string[];
  isDuplicate: boolean;
  include: boolean;
}

export interface ClassifiedUploadItem {
  id: string;
  safeFilename: string;
  relativePath: string;
  sizeBytes: number;
  extension: string;
  category: BulkResourceCategory;
  detectedSubjectHint: string;
  detectedYear: string;
  detectedPaperLabel: string;
  detectedVariant: string;
  confidence: 'high' | 'medium' | 'low';
  summaryLabel: string;
  include: boolean;
}

export interface ImportAuditEntry {
  id: string;
  timestampIso: string;
  actorName: string;
  sourceName: string;
  importedCount: number;
  failedCount: number;
  skippedCount: number;
  mode: 'csv' | 'json' | 'folder' | 'subject_vault';
  note: string;
}

const MAX_IMPORT_BYTES = 5 * 1024 * 1024; // 5 MB text/JSON safeguard
const MAX_IMPORT_ASSESSMENTS = 120;
const MAX_QUESTIONS_PER_ASSESSMENT = 80;
const DANGEROUS_FORMULA_PREFIX = /^[=+\-@\t\r]/;

/**
 * Neutralizes spreadsheet formula injection when generating or exporting CSV cells.
 * OWASP recommendation: prefix leading =, +, -, @, tab, or CR with a single quote.
 */
export function sanitizeCsvCell(value: unknown): string {
  const raw = String(value ?? '').replace(/\0/g, '');
  const guarded = DANGEROUS_FORMULA_PREFIX.test(raw) ? `'${raw}` : raw;
  if (/[",\r\n]/.test(guarded)) {
    return `"${guarded.replace(/"/g, '""')}"`;
  }
  return guarded;
}

/**
 * Treats uploaded filenames as untrusted metadata: strips traversal sequences,
 * control characters, leading dots, and caps total length.
 */
export function sanitizeUploadedFilename(filename: string): string {
  const base = String(filename || 'untitled')
    .replace(/\0/g, '')
    .replace(/\\/g, '/')
    .split('/')
    .pop() || 'untitled';
  const cleaned = base
    .replace(/[\u0000-\u001F\u007F<>:"|?*]/g, '_')
    .replace(/^\.+/, '')
    .replace(/\s+/g, ' ')
    .trim();
  const safe = cleaned || 'uploaded_file';
  return safe.length > 140 ? safe.slice(0, 140) : safe;
}

/**
 * RFC-4180 compliant CSV parser supporting quoted fields, escaped quotes, and multiline cells.
 */
export function parseCsvRows(input: string): string[][] {
  const text = String(input || '').replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1];
    if (inQuotes) {
      if (ch === '"' && next === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell.trim());
      cell = '';
    } else if (ch === '\r' && next === '\n') {
      row.push(cell.trim());
      if (row.some((c) => c.length > 0)) rows.push(row);
      row = [];
      cell = '';
      i++;
    } else if (ch === '\n' || ch === '\r') {
      row.push(cell.trim());
      if (row.some((c) => c.length > 0)) rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  row.push(cell.trim());
  if (row.some((c) => c.length > 0)) rows.push(row);
  return rows;
}

function normalizeHeader(h: string): string {
  return h.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
}

function stripFormulaLeadForDisplay(v: string): string {
  return String(v || '').replace(/\0/g, '').trim();
}

function finalizeDraftValidation(
  draft: ImportedAssessmentDraft,
  existingTitlesLower: Set<string>,
): ImportedAssessmentDraft {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (!draft.title.trim()) errors.push('Missing required field: title.');
  if (!draft.subject.trim()) errors.push('Missing required field: subject.');
  if (!draft.questions.length) {
    errors.push('At least one question is required.');
  }
  if (draft.questions.length > MAX_QUESTIONS_PER_ASSESSMENT) {
    errors.push(`Too many questions (${draft.questions.length} > max ${MAX_QUESTIONS_PER_ASSESSMENT}).`);
  }

  let sumMarks = 0;
  draft.questions.forEach((q, idx) => {
    if (!q.prompt.trim()) errors.push(`Question ${idx + 1} is missing prompt text.`);
    if (!Number.isFinite(q.marks) || q.marks < 0 || q.marks > 500) {
      errors.push(`Question ${idx + 1} has invalid marks (${q.marks}).`);
    } else {
      sumMarks += q.marks;
    }
    if (DANGEROUS_FORMULA_PREFIX.test(q.prompt) || DANGEROUS_FORMULA_PREFIX.test(q.answer_key)) {
      warnings.push(`Question ${idx + 1} begins with a formula character (=,+,-,@); sanitized on CSV export.`);
    }
  });

  if (draft.total_points <= 0 && sumMarks > 0) {
    draft.total_points = sumMarks;
    warnings.push(`Total points auto-filled to ${sumMarks} from question marks.`);
  } else if (sumMarks > 0 && draft.total_points > 0 && Math.abs(draft.total_points - sumMarks) > 0.01) {
    warnings.push(
      `Declared total_points (${draft.total_points}) differs from sum of question marks (${sumMarks}).`,
    );
  }

  const isDuplicate = Boolean(draft.title.trim() && existingTitlesLower.has(draft.title.trim().toLowerCase()));
  if (isDuplicate) {
    warnings.push('An assessment with this exact title already exists in your library.');
  }

  return {
    ...draft,
    errors,
    warnings,
    isDuplicate,
    include: errors.length === 0 && !isDuplicate,
  };
}

/**
 * Parses a bulk CSV matching the standard investigation schema:
 * title, subject, level, topic, assessment_type, total_points, achievement_scale, question, marks, answer_key, rubric, source_file, tags
 * Multiple rows with the same title + subject are grouped into one multi-question assessment.
 */
export function parseBulkAssessmentsCsv(
  csvText: string,
  existingTitles: string[] = [],
  sourceFilename = 'upload.csv',
): { drafts: ImportedAssessmentDraft[]; fatalError: string | null } {
  if (csvText.length > MAX_IMPORT_BYTES) {
    return { drafts: [], fatalError: 'CSV exceeds the 5 MB safety limit.' };
  }
  const rows = parseCsvRows(csvText);
  if (rows.length < 2) {
    return { drafts: [], fatalError: 'CSV must include a header row and at least one data row.' };
  }

  const headers = rows[0].map(normalizeHeader);
  const col = (name: string, aliases: string[] = []) => {
    const all = [name, ...aliases];
    return headers.findIndex((h) => all.includes(h));
  };

  const iTitle = col('title', ['assessment_title', 'paper_title', 'name']);
  const iSubject = col('subject', ['subject_name', 'course']);
  const iLevel = col('level', ['grade', 'programme', 'year']);
  const iTopic = col('topic', ['unit', 'strand']);
  const iType = col('assessment_type', ['type', 'format']);
  const iTotal = col('total_points', ['total_marks', 'max_points', 'points']);
  const iScale = col('achievement_scale', ['scale', 'grading_scale']);
  const iQuestion = col('question', ['prompt', 'question_text']);
  const iMarks = col('marks', ['question_marks', 'question_points', 'score']);
  const iAnswer = col('answer_key', ['answer', 'mark_scheme', 'solution']);
  const iRubric = col('rubric', ['criterion', 'criteria', 'descriptor']);
  const iSource = col('source_file', ['source', 'file']);
  const iTags = col('tags', ['tag', 'keywords']);

  if (iTitle === -1 || iSubject === -1 || iQuestion === -1) {
    return {
      drafts: [],
      fatalError: 'CSV header must contain at least: title, subject, and question.',
    };
  }

  const grouped = new Map<string, ImportedAssessmentDraft>();
  const safeSource = sanitizeUploadedFilename(sourceFilename);

  for (let r = 1; r < rows.length; r++) {
    const line = rows[r];
    const get = (idx: number) => (idx >= 0 && idx < line.length ? stripFormulaLeadForDisplay(line[idx]) : '');
    const title = get(iTitle);
    const subject = get(iSubject);
    const key = `${title.toLowerCase()}__${subject.toLowerCase()}`;

    if (!grouped.has(key)) {
      if (grouped.size >= MAX_IMPORT_ASSESSMENTS) break;
      const totalPts = Number(get(iTotal) || 0);
      const tagsRaw = get(iTags);
      grouped.set(key, {
        id: `csv-${r}-${Math.random().toString(36).slice(2, 7)}`,
        title,
        subject,
        level: get(iLevel) || 'MYP / High School',
        topic: get(iTopic) || 'General',
        assessment_type: get(iType) || 'practice_exam',
        total_points: Number.isFinite(totalPts) ? totalPts : 0,
        achievement_scale: get(iScale) || 'standard_mastery',
        source_file: sanitizeUploadedFilename(get(iSource) || safeSource),
        tags: tagsRaw ? tagsRaw.split(/[;|]/).map((t) => t.trim()).filter(Boolean) : [],
        questions: [],
        errors: [],
        warnings: [],
        isDuplicate: false,
        include: true,
      });
    }

    const entry = grouped.get(key)!;
    const rawMarks = get(iMarks);
    const marksNum = rawMarks === '' ? 4 : Number(rawMarks);
    const prompt = get(iQuestion);
    entry.questions.push({
      prompt,
      marks: marksNum,
      answer_key: get(iAnswer),
      rubric: get(iRubric),
      question_type: marksNum >= 6 ? 'extended' : 'short_answer',
      topic: get(iTopic) || entry.topic,
    });
  }

  const existingLower = new Set(existingTitles.map((t) => t.trim().toLowerCase()));
  const drafts = Array.from(grouped.values()).map((d) => finalizeDraftValidation(d, existingLower));
  return { drafts, fatalError: null };
}

/**
 * Strictly validates JSON bulk assessment payloads (array or `{ assessments: [...] }`).
 */
export function parseBulkAssessmentsJson(
  jsonText: string,
  existingTitles: string[] = [],
  sourceFilename = 'upload.json',
): { drafts: ImportedAssessmentDraft[]; fatalError: string | null } {
  if (jsonText.length > MAX_IMPORT_BYTES) {
    return { drafts: [], fatalError: 'JSON exceeds the 5 MB safety limit.' };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch (err) {
    return {
      drafts: [],
      fatalError: `Invalid JSON syntax: ${err instanceof Error ? err.message : 'could not parse'}`,
    };
  }

  const items = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === 'object' && Array.isArray((parsed as Record<string, unknown>).assessments)
      ? ((parsed as Record<string, unknown>).assessments as unknown[])
      : null;

  if (!items) {
    return {
      drafts: [],
      fatalError: 'JSON must be an array of assessment objects or { "assessments": [...] }.',
    };
  }
  if (items.length === 0) {
    return { drafts: [], fatalError: 'JSON contains 0 assessments.' };
  }
  if (items.length > MAX_IMPORT_ASSESSMENTS) {
    return { drafts: [], fatalError: `JSON exceeds max ${MAX_IMPORT_ASSESSMENTS} assessments per batch.` };
  }

  const existingLower = new Set(existingTitles.map((t) => t.trim().toLowerCase()));
  const safeSource = sanitizeUploadedFilename(sourceFilename);

  const drafts: ImportedAssessmentDraft[] = items.map((raw, idx) => {
    const obj = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
    const rawQs = Array.isArray(obj.questions) ? obj.questions : [];
    const questions: ImportedQuestionDraft[] = rawQs.map((q) => {
      const qo = (q && typeof q === 'object' ? q : {}) as Record<string, unknown>;
      const marks = Number(qo.marks ?? qo.points ?? 4);
      const qType = String(qo.question_type || qo.type || '');
      return {
        prompt: String(qo.prompt ?? qo.question ?? '').replace(/\0/g, '').trim(),
        marks,
        answer_key: String(qo.answer_key ?? qo.answer ?? qo.mark_scheme ?? '').replace(/\0/g, '').trim(),
        rubric: String(qo.rubric ?? qo.criteria ?? '').replace(/\0/g, '').trim(),
        question_type: qType === 'mcq' ? 'mcq' : qType === 'extended' || marks >= 6 ? 'extended' : 'short_answer',
        topic: String(qo.topic ?? obj.topic ?? 'General').replace(/\0/g, '').trim(),
      };
    });

    const draft: ImportedAssessmentDraft = {
      id: `json-${idx}-${Math.random().toString(36).slice(2, 7)}`,
      title: String(obj.title ?? '').replace(/\0/g, '').trim(),
      subject: String(obj.subject ?? '').replace(/\0/g, '').trim(),
      level: String(obj.level ?? obj.grade ?? 'MYP / High School').replace(/\0/g, '').trim(),
      topic: String(obj.topic ?? 'General').replace(/\0/g, '').trim(),
      assessment_type: String(obj.assessment_type ?? obj.type ?? 'practice_exam').replace(/\0/g, '').trim(),
      total_points: Number(obj.total_points ?? obj.total_marks ?? 0) || 0,
      achievement_scale: String(obj.achievement_scale ?? 'standard_mastery').replace(/\0/g, '').trim(),
      source_file: sanitizeUploadedFilename(String(obj.source_file ?? safeSource)),
      tags: Array.isArray(obj.tags) ? obj.tags.map((t) => String(t).trim()).filter(Boolean) : [],
      questions,
      errors: [],
      warnings: [],
      isDuplicate: false,
      include: true,
    };
    return finalizeDraftValidation(draft, existingLower);
  });

  return { drafts, fatalError: null };
}

/**
 * Transparent local pre-classifier for dropped folders, past papers, syllabi, videos, etc.
 */
export function classifyUploadedFile(
  filename: string,
  sizeBytes: number,
  relativePath = '',
  fallbackSubject = 'General',
): ClassifiedUploadItem {
  const safeFilename = sanitizeUploadedFilename(filename);
  const lower = `${relativePath} ${safeFilename}`.toLowerCase();
  const tokenized = lower.replace(/[_\-]+/g, ' ');
  const extMatch = safeFilename.match(/\.([a-z0-9]+)$/i);
  const extension = extMatch ? extMatch[1].toLowerCase() : '';

  let category: BulkResourceCategory = 'resource';
  let confidence: 'high' | 'medium' | 'low' = 'medium';

  if (extension === 'csv') {
    category = 'csv_import';
    confidence = 'high';
  } else if (extension === 'json') {
    category = 'json_import';
    confidence = 'high';
  } else if (['mp4', 'webm', 'mov', 'mkv', 'm4v'].includes(extension)) {
    category = 'video';
    confidence = 'high';
  } else if (['mp3', 'wav', 'm4a', 'ogg', 'flac'].includes(extension)) {
    category = 'audio';
    confidence = 'high';
  } else if (/mark\s?scheme|\bms\b|answer\s?key|solutions?|examiner\s?report/.test(tokenized)) {
    category = 'mark_scheme';
    confidence = 'high';
  } else if (/syllabus|curriculum|subject\s?guide|specification|course\s?outline/.test(tokenized)) {
    category = 'syllabus';
    confidence = 'high';
  } else if (/rubric|criteria|criterion|band\s?descriptor|grade\s?boundar/.test(tokenized)) {
    category = 'rubric';
    confidence = 'high';
  } else if (/past\s?paper|paper\s?[1-4]|mock|exam|\bqp\b|specimen|may\s?20|nov\s?20|\bm\d{2}\b|\bn\d{2}\b|\bs\d{2}\b|\bw\d{2}\b/.test(tokenized)) {
    category = 'question_paper';
    confidence = 'high';
  } else if (['ppt', 'pptx', 'key'].includes(extension) || /slides?|notes?|summary|worksheet|handout/.test(tokenized)) {
    category = 'slides_notes';
    confidence = 'medium';
  } else {
    confidence = 'low';
  }

  const yearMatch = tokenized.match(/\b(20[1-2][0-9])\b/);
  const detectedYear = yearMatch ? yearMatch[1] : '';

  const paperMatch = tokenized.match(/paper\s?([1-4][a-b]?)|\bp([1-4])\b/i);
  const detectedPaperLabel = paperMatch ? `Paper ${(paperMatch[1] || paperMatch[2]).toUpperCase()}` : '';

  const variantMatch = tokenized.match(/\b(tz[0-2]|hl|sl|core|extended|v[1-3])\b/i);
  const detectedVariant = variantMatch ? variantMatch[1].toUpperCase() : '';

  const subjectHints: Array<[RegExp, string]> = [
    [/math|calculus|algebra|geometry|trig/, 'Mathematics'],
    [/phys|mechanics|thermo|kinematics/, 'Physics'],
    [/chem|organic|stoich/, 'Chemistry'],
    [/bio|genetics|ecology|cell/, 'Biology'],
    [/english|lang[\s_-]?lit|poetry|rhetoric|essay/, 'Language & Literature'],
    [/spanish|espanol/, 'Spanish'],
    [/french|francais/, 'French'],
    [/hist|ww2|cold[\s_-]?war/, 'History'],
    [/econ|macro|micro|inflation/, 'Economics'],
    [/geo|climate|urban/, 'Geography'],
    [/comp[\s_-]?sci|python|algorithm/, 'Computer Science'],
  ];
  const matchedSubj = subjectHints.find(([re]) => re.test(lower));
  const detectedSubjectHint = matchedSubj ? matchedSubj[1] : fallbackSubject;

  const prettyCat: Record<BulkResourceCategory, string> = {
    question_paper: 'Past Paper / Exam',
    mark_scheme: 'Mark Scheme',
    syllabus: 'Syllabus / Guide',
    rubric: 'Rubric / Criteria',
    video: 'Video Lecture',
    audio: 'Audio / Listening',
    slides_notes: 'Notes / Slides',
    csv_import: 'Bulk CSV',
    json_import: 'Bulk JSON',
    resource: 'Study Resource',
  };

  const parts = [prettyCat[category], detectedPaperLabel, detectedYear, detectedVariant].filter(Boolean);
  return {
    id: `file-${Math.random().toString(36).slice(2, 9)}`,
    safeFilename,
    relativePath: relativePath || safeFilename,
    sizeBytes,
    extension,
    category,
    detectedSubjectHint,
    detectedYear,
    detectedPaperLabel,
    detectedVariant,
    confidence,
    summaryLabel: `Detected: ${parts.join(' · ')}`,
    include: true,
  };
}

export function buildSafeCsvTemplate(): string {
  const header = [
    'title',
    'subject',
    'level',
    'topic',
    'assessment_type',
    'total_points',
    'achievement_scale',
    'question',
    'marks',
    'answer_key',
    'rubric',
    'source_file',
    'tags',
  ];
  const rows = [
    [
      'IB Lang & Lit Paper 1 - Editorial Analysis',
      'Language & Literature',
      'IB DP HL',
      'Persuasive Rhetoric',
      'timed_mock',
      '20',
      'ib_dp_1_7',
      'Analyse how the author uses tonal shifts and metaphor to position the target audience.',
      '10',
      'Identifies shift from ironic detachment to urgent call-to-action; quotes two extended metaphors with reader effect.',
      'Criterion A (5 pts): insight & textual evidence. Criterion B (5 pts): stylistic evaluation.',
      'may_2025_p1.pdf',
      'rhetoric;paper1;unseen',
    ],
    [
      'IB Lang & Lit Paper 1 - Editorial Analysis',
      'Language & Literature',
      'IB DP HL',
      'Persuasive Rhetoric',
      'timed_mock',
      '20',
      'ib_dp_1_7',
      'Evaluate how layout choices reinforce the editorial headline.',
      '10',
      'Explains contrast, focal pull-quote, and pacing between paragraphs.',
      'Criterion B (5 pts): structural choices. Criterion C (5 pts): coherent organisation.',
      'may_2025_p1.pdf',
      'visual-literacy;layout',
    ],
    [
      'Differential Calculus Checkpoint',
      'Mathematics',
      'IB MYP 5',
      'Chain Rule & Optimisation',
      'practice_exam',
      '10',
      'standard_mastery',
      'Differentiate f(x) = (3x^2 - 5)^4 using the chain rule and simplify.',
      '4',
      "f'(x) = 4(3x^2 - 5)^3 * 6x = 24x(3x^2 - 5)^3",
      'M1 outer derivative, M1 inner derivative, A2 simplified expression.',
      'calc_unit3.pdf',
      'calculus;chain-rule',
    ],
    [
      'Differential Calculus Checkpoint',
      'Mathematics',
      'IB MYP 5',
      'Chain Rule & Optimisation',
      'practice_exam',
      '10',
      'standard_mastery',
      'Find and classify the stationary points of g(x) = x^3 - 3x^2 + 2.',
      '6',
      'x = 0 (local max, y=2), x = 2 (local min, y=-2) verified via second derivative test.',
      'M1 g\'(x)=0, A1 x-values, M1 second derivative test, A3 full coordinates & nature.',
      'calc_unit3.pdf',
      'calculus;optimisation',
    ],
  ];
  return [header, ...rows].map((r) => r.map(sanitizeCsvCell).join(',')).join('\n');
}

export function buildSafeJsonTemplate(): string {
  return JSON.stringify(
    {
      version: '1.0',
      assessments: [
        {
          title: 'Thermodynamics & Gas Laws Diagnostic',
          subject: 'Physics',
          level: 'IB DP SL',
          topic: 'Thermal Physics',
          assessment_type: 'practice_exam',
          total_points: 10,
          achievement_scale: 'standard_mastery',
          source_file: 'phys_2024_p2.pdf',
          tags: ['gas-laws', 'entropy'],
          questions: [
            {
              prompt: 'Convert 27 degrees C to Kelvin and calculate the pressure of 2.0 mol of an ideal gas in a 0.050 m^3 container.',
              marks: 4,
              question_type: 'short_answer',
              answer_key: 'T = 300 K; P = nRT/V = (2.0 * 8.31 * 300) / 0.050 = 9.97 x 10^4 Pa.',
              rubric: '1 pt Kelvin conversion, 1 pt formula substitution, 2 pts answer + unit.',
            },
            {
              prompt: 'Explain at the molecular level why compressing a gas isothermally increases pressure.',
              marks: 6,
              question_type: 'extended',
              answer_key: 'Constant T means constant mean kinetic energy; smaller volume increases collision frequency per unit wall area, raising force/area.',
              rubric: '2 pts kinetic energy link, 2 pts collision frequency, 2 pts clear link to P = F/A.',
            },
          ],
        },
      ],
    },
    null,
    2,
  );
}

export const IMPORT_AUDIT_STORAGE_KEY = 'papertrail.importAudit.v1';

export function loadImportAuditLog(): ImportAuditEntry[] {
  try {
    if (typeof window === 'undefined') return [];
    const raw = window.localStorage.getItem(IMPORT_AUDIT_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.slice(0, 40) : [];
  } catch {
    return [];
  }
}

export function appendImportAuditLog(entry: ImportAuditEntry): ImportAuditEntry[] {
  const next = [entry, ...loadImportAuditLog()].slice(0, 40);
  try {
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(IMPORT_AUDIT_STORAGE_KEY, JSON.stringify(next));
    }
  } catch {
    // ignore storage errors
  }
  return next;
}
