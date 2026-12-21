/**
 * Stimulus Studio engine: structured stimulus authoring, one-go AI prompt
 * composition and the subject-aware saved prompt/structure library.
 *
 * Pure and deterministic. Prompt bodies come from the server-side registry;
 * this module only assembles variables and never embeds secrets.
 */

import { renderPrompt, type PromptTemplate, type PromptKey } from '../ai/promptRegistry.ts';
import { lockStimulusContext } from './contextLock.ts';

export type StimulusKind = 'primary_source' | 'data_table' | 'lab_setup' | 'case_study';

export interface StimulusTable {
  columns: string[];
  rows: string[][];
}

export interface StimulusDraft {
  id?: string;
  kind: StimulusKind;
  title: string;
  content: string;
  author?: string;
  year?: string;
  provenance?: string;
  lineNumbers?: boolean;
  table?: StimulusTable;
  rawData?: string;
  dataFormat?: 'csv' | 'json' | 'table';
  scenario?: { apparatus?: string[]; variables?: string[]; safety?: string };
  caseStudy?: { context?: string; sources?: string[]; stakeholders?: string[] };
  videoUrl?: string;
  videoThumbnailUrl?: string;
  videoAttribution?: string;
  questions?: Array<{ label: string; marks: number; commandTerm?: string }>;
}

export interface StimulusValidation {
  ok: boolean;
  errors: string[];
  warnings: string[];
  wordCount: number;
}

const MAX_CELL = 400;
const MAX_ROWS = 200;

function cleanCell(value: unknown): string {
  return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_CELL);
}

function splitCsvLine(line: string): string[] {
  const cells: string[] = [];
  let current = '';
  let quoted = false;
  for (let index = 0; index < line.length; index++) {
    const char = line[index];
    if (quoted) {
      if (char === '"' && line[index + 1] === '"') {
        current += '"';
        index += 1;
      } else if (char === '"') {
        quoted = false;
      } else {
        current += char;
      }
    } else if (char === '"') {
      quoted = true;
    } else if (char === ',') {
      cells.push(current);
      current = '';
    } else {
      current += char;
    }
  }
  cells.push(current);
  return cells;
}

/** Parses pasted CSV, JSON arrays, or a simple markdown-ish table. */
export function parseStimulusData(raw: string, format: 'csv' | 'json' | 'table'): { table: StimulusTable; errors: string[] } {
  const text = String(raw || '').trim();
  const errors: string[] = [];
  if (!text) return { table: { columns: [], rows: [] }, errors: ['Paste a table, CSV or JSON first.'] };

  if (format === 'json') {
    try {
      const parsed = JSON.parse(text);
      const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.rows) ? parsed.rows : [];
      if (!list.length) return { table: { columns: [], rows: [] }, errors: ['JSON must be an array of objects or an object with rows.'] };
      if (Array.isArray(parsed?.columns) && Array.isArray(parsed?.rows)) {
        return {
          table: {
            columns: parsed.columns.map(cleanCell),
            rows: parsed.rows.slice(0, MAX_ROWS).map((row: unknown[]) => row.map(cleanCell)),
          },
          errors,
        };
      }
      const columns: string[] = [...new Set<string>(list.flatMap((item: any) => Object.keys(item || {}) as string[]))];
      return {
        table: {
          columns,
          rows: list.slice(0, MAX_ROWS).map((item: any) => columns.map((column) => cleanCell(item?.[column]))),
        },
        errors,
      };
    } catch {
      return { table: { columns: [], rows: [] }, errors: ['That JSON could not be parsed.'] };
    }
  }

  const lines = text.split(/\r?\n/).filter((line) => line.trim());
  const rows = lines.map((line) => (format === 'csv' ? splitCsvLine(line) : line.split('|').map((cell) => cell.trim())));
  const columns = rows[0].map(cleanCell);
  const body = rows.slice(1, MAX_ROWS + 1).map((row) => columns.map((_, index) => cleanCell(row[index])));
  if (!columns.length) errors.push('No header row found.');
  const uneven = rows.slice(1).some((row) => row.length !== columns.length);
  if (uneven) errors.push('Some rows had a different number of cells; they were padded or trimmed to the header.');
  return { table: { columns, rows: body }, errors };
}

export function toEditorialTableMarkdown(table: StimulusTable): string {
  if (!table.columns.length) return '';
  const escape = (value: string) => String(value || '').replace(/\|/g, '\\|').replace(/\n/g, ' ');
  const lines = [
    `| ${table.columns.map(escape).join(' | ')} |`,
    `| ${table.columns.map(() => '---').join(' | ')} |`,
    ...table.rows.map((row) => `| ${table.columns.map((_, index) => escape(row[index] ?? '')).join(' | ')} |`),
  ];
  return lines.join('\n');
}

const YOUTUBE_HOST = /^https:\/\/(www\.|m\.)?(youtube\.com|youtu\.be)\//i;

export function validateStimulusDraft(draft: StimulusDraft): StimulusValidation {
  const errors: string[] = [];
  const warnings: string[] = [];
  const content = String(draft.content || '').trim();
  const wordCount = content ? content.split(/\s+/).length : 0;
  if (!String(draft.title || '').trim()) errors.push('Give the stimulus a title.');
  if (!content && !draft.table?.columns.length) errors.push('Add the passage, scenario or dataset.');

  if (draft.kind === 'primary_source') {
    if (!String(draft.provenance || '').trim()) warnings.push('Add the provenance so students can cite the source.');
    if (!String(draft.author || '').trim()) warnings.push('Add the author for a literary or primary source.');
    if (wordCount > 0 && wordCount < 40) warnings.push('Very short passage - check it can support the questions.');
    if (wordCount > 1200) warnings.push('Over 1200 words - consider splitting it into a stimulus plus an extension.');
  }
  if (draft.kind === 'data_table') {
    if (!draft.table?.columns.length) errors.push('A data table needs at least one column.');
    if (draft.table && draft.table.columns.length < 2) warnings.push('One column is a list, not a dataset - add a second variable.');
    if ((draft.table?.rows.length || 0) > 60) warnings.push('Large dataset - questions should sample specific rows.');
  }
  if (draft.kind === 'lab_setup') {
    if (!(draft.scenario?.variables || []).length) warnings.push('List the independent and dependent variables.');
    if (!String(draft.scenario?.safety || '').trim()) warnings.push('Add a safety note for a laboratory setup.');
  }
  if (draft.kind === 'case_study' && !String(draft.caseStudy?.context || '').trim()) {
    warnings.push('Add the case context so the questions have something to analyse.');
  }

  if (draft.videoUrl) {
    if (!YOUTUBE_HOST.test(draft.videoUrl)) errors.push('Video stimuli must be a real YouTube URL.');
    if (!draft.videoThumbnailUrl) warnings.push('Attach the video thumbnail so the printed paper still works.');
    if (!draft.videoAttribution) warnings.push('Credit the video creator.');
  } else if (draft.videoThumbnailUrl) {
    errors.push('A thumbnail without a video URL is confusing - add the URL or remove it.');
  }

  const questionContext = (draft.questions || [])
    .map((entry) => String(entry.label || ''))
    .filter(Boolean)
    .join('\n');
  if (questionContext) {
    const lock = lockStimulusContext(questionContext, draft);
    for (const entry of lock.issues) {
      if (entry.severity === 'error') errors.push(entry.message);
      else warnings.push(entry.message);
    }
  }

  return { ok: errors.length === 0, errors: [...new Set(errors)], warnings: [...new Set(warnings)], wordCount };
}

export interface OneGoStimulusInput {
  subject: string;
  curriculum: string;
  topic: string;
  kind: StimulusKind;
  marks: number;
  questionCount: number;
  level?: string;
  includeVideo?: boolean;
  teacherNotes?: string;
}

export function buildOneGoStimulusPrompt(
  input: OneGoStimulusInput,
  overrides: Partial<Record<PromptKey, PromptTemplate>> = {},
): { system: string; user: string; promptKey: PromptKey } {
  const rendered = renderPrompt(
    'question_nuance',
    {
      subject: input.subject,
      gradeLevel: input.level || input.curriculum,
      commandTerm: 'guided by the questions',
      evidence: `${input.questionCount} linked questions across ${input.marks} marks`,
    },
    overrides,
  );
  const kindDirective =
    input.kind === 'primary_source'
      ? 'Author one authentic primary source or literary passage (150-350 words) with author, year, provenance and numbered lines.'
      : input.kind === 'data_table'
        ? 'Author one realistic dataset (5-8 columns, 8-15 rows) and render it as an editorial markdown table with units in the headers.'
        : input.kind === 'lab_setup'
          ? 'Author one laboratory setup (apparatus, variables, safety, expected observations) that is physically plausible.'
          : 'Author one case-study dossier (context, 2-3 sources, stakeholders, tensions) suitable for extended analysis.';
  const videoRule = input.includeVideo
    ? 'If you include a video, place it ONLY in the stimuli section, use a real resolvable YouTube URL (never invent an id), add its thumbnail image URL and attribution, and make at least one question cite that stimulus id explicitly.'
    : 'Do not include video stimuli.';
  const user = [
    rendered.user,
    '',
    'TASK: Generate the stimulus AND its linked questions in ONE pass.',
    `Subject: ${input.subject}. Curriculum: ${input.curriculum}. Topic: ${input.topic}.`,
    kindDirective,
    `Produce exactly ${input.questionCount} linked questions worth ${input.marks} marks total. Differentiate 2-, 3- and 4-mark items genuinely (single-step recall vs mechanism vs analysis).`,
    'A 4-mark compare & contrast item must split 2 marks listening + 2 marks reading. Every true/false item must require a justification.',
    videoRule,
    'Keep the stimulus in its own stimuli section; questions reference it by id. No decorative media.',
    input.teacherNotes ? `Teacher notes: ${input.teacherNotes}` : '',
    'Return strict JSON with "stimuli", "questions" and "markAudit". No prose outside JSON.',
  ]
    .filter(Boolean)
    .join('\n');
  return { system: rendered.system, user, promptKey: 'question_nuance' };
}

/* ---------------- Saved prompts & structures ---------------- */

export interface SavedPromptStructure {
  id: string;
  subject: string;
  curriculum: string;
  paperLabel: string;
  promptTemplate: string;
  sections: Array<{ title: string; questionTypes: string[]; marks: number }>;
  totalMarks: number;
  updatedAtMs: number;
  usageCount: number;
}

const LIBRARY_KEY = 'papertrail:prompt-structure-library:v1';
const MAX_LIBRARY = 120;

function normalizeToken(value: string): string {
  return String(value || '').trim().toLowerCase();
}

export function structureKey(entry: Pick<SavedPromptStructure, 'subject' | 'curriculum' | 'paperLabel'>): string {
  return [entry.subject, entry.curriculum, entry.paperLabel].map(normalizeToken).join('::');
}

export type PromptStructureInput = Omit<SavedPromptStructure, 'id' | 'updatedAtMs' | 'usageCount' | 'totalMarks'> &
  Partial<Pick<SavedPromptStructure, 'id' | 'usageCount' | 'totalMarks'>>;

export function savePromptStructure(
  library: SavedPromptStructure[],
  entry: PromptStructureInput,
  nowMs = Date.now(),
): SavedPromptStructure[] {
  const key = structureKey(entry);
  const existing = (library || []).find((item) => structureKey(item) === key);
  const sections = (entry.sections || [])
    .slice(0, 20)
    .map((section) => ({
      title: String(section.title || 'Section').slice(0, 120),
      questionTypes: (section.questionTypes || []).slice(0, 12).map((type) => String(type).slice(0, 40)),
      marks: Math.max(0, Math.min(200, Math.round(Number(section.marks) || 0))),
    }));
  const totalMarks = sections.reduce((sum, section) => sum + section.marks, 0);
  const next: SavedPromptStructure = {
    id: existing?.id || entry.id || `struct_${Math.abs(hashString(key)).toString(36)}`,
    subject: String(entry.subject || 'General').slice(0, 80),
    curriculum: String(entry.curriculum || 'General').slice(0, 80),
    paperLabel: String(entry.paperLabel || 'Untitled paper').slice(0, 120),
    promptTemplate: String(entry.promptTemplate || '').slice(0, 4000),
    sections,
    totalMarks,
    updatedAtMs: nowMs,
    usageCount: existing?.usageCount ?? entry.usageCount ?? 0,
  };
  return [next, ...(library || []).filter((item) => structureKey(item) !== key)].slice(0, MAX_LIBRARY);
}

function hashString(value: string): number {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index++) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  return hash | 0;
}

export interface StructureRecommendation {
  entry: SavedPromptStructure;
  score: number;
  reasons: string[];
}

export function recommendStructures(
  library: SavedPromptStructure[],
  query: { subject: string; curriculum?: string; topic?: string },
  limit = 3,
): StructureRecommendation[] {
  const subject = normalizeToken(query.subject);
  const curriculum = normalizeToken(query.curriculum || '');
  const topicTokens = normalizeToken(query.topic || '').split(/[^a-z0-9]+/).filter((token) => token.length > 2);
  return (library || [])
    .map((entry) => {
      let score = Math.min(12, Math.max(0, Number(entry.usageCount) || 0));
      const reasons: string[] = [];
      if (subject && normalizeToken(entry.subject) === subject) {
        score += 50;
        reasons.push('Same subject');
      } else if (subject && normalizeToken(entry.subject).includes(subject)) {
        score += 25;
        reasons.push('Related subject');
      }
      if (curriculum && normalizeToken(entry.curriculum) === curriculum) {
        score += 30;
        reasons.push('Same curriculum');
      }
      const haystack = `${entry.paperLabel} ${entry.promptTemplate}`.toLowerCase();
      const hits = topicTokens.filter((token) => haystack.includes(token)).length;
      if (hits) {
        score += hits * 10;
        reasons.push(`Topic match (${hits})`);
      }
      if (entry.totalMarks) score += Math.min(5, entry.totalMarks / 20);
      return { entry, score: Math.round(score * 10) / 10, reasons };
    })
    .filter((item) => item.score > 0)
    .sort((left, right) => right.score - left.score || right.entry.updatedAtMs - left.entry.updatedAtMs)
    .slice(0, Math.max(1, limit));
}

export function parseSavedPromptLibrary(raw: string): SavedPromptStructure[] {
  try {
    const parsed = JSON.parse(String(raw || '[]'));
    const list = Array.isArray(parsed) ? parsed : [];
    return list
      .filter((item: any) => item && typeof item === 'object' && item.paperLabel)
      .slice(0, MAX_LIBRARY)
      .map((item: any, index: number) => ({
        id: String(item.id || `struct_${index}`),
        subject: String(item.subject || 'General').slice(0, 80),
        curriculum: String(item.curriculum || 'General').slice(0, 80),
        paperLabel: String(item.paperLabel).slice(0, 120),
        promptTemplate: String(item.promptTemplate || '').slice(0, 4000),
        sections: Array.isArray(item.sections)
          ? item.sections.slice(0, 20).map((section: any) => ({
              title: String(section?.title || 'Section').slice(0, 120),
              questionTypes: Array.isArray(section?.questionTypes) ? section.questionTypes.map((type: unknown) => String(type).slice(0, 40)) : [],
              marks: Math.max(0, Number(section?.marks) || 0),
            }))
          : [],
        totalMarks: Math.max(0, Number(item.totalMarks) || 0),
        updatedAtMs: Number(item.updatedAtMs) || 0,
        usageCount: Math.max(0, Number(item.usageCount) || 0),
      }));
  } catch {
    return [];
  }
}

export function serializeSavedPromptLibrary(library: SavedPromptStructure[]): string {
  return JSON.stringify((library || []).slice(0, MAX_LIBRARY));
}

export function applyStructureToBlueprint(entry: SavedPromptStructure): {
  paperLabel: string;
  totalMarks: number;
  sections: Array<{ title: string; questionTypes: string[]; marks: number }>;
  questionTypes: string[];
} {
  return {
    paperLabel: entry.paperLabel,
    totalMarks: entry.totalMarks,
    sections: entry.sections,
    questionTypes: [...new Set(entry.sections.flatMap((section) => section.questionTypes))],
  };
}

export const SAVED_PROMPT_LIBRARY_KEY = LIBRARY_KEY;
