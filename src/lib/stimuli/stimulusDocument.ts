/**
 * Canonical stimulus document contract.
 *
 * AI authors and imports emit one JSON document (`stimulus-document.v1`) of
 * typed blocks instead of loose prose and invented image URLs. The parser is
 * deliberately tolerant of hostile or legacy shapes but the output is strict,
 * bounded and safe to render: every field is length-capped, tables are
 * rectangular, diagrams are validated by the deterministic SVG engine and
 * figure URLs must be absolute HTTPS.
 */

import { renderDiagramSvg, type DiagramKind, type DiagramSpec } from '../diagrams/technicalDiagram.ts';

export const STIMULUS_DOCUMENT_VERSION = 'stimulus-document.v1';

export const STIMULUS_LIMITS = {
  blocks: 48,
  text: 8_000,
  tableColumns: 10,
  tableRows: 80,
  tableCell: 400,
  listItems: 40,
  questions: 24,
  code: 12_000,
  totalCharacters: 60_000,
  title: 160,
} as const;

export const STIMULUS_DIAGRAM_KINDS: DiagramKind[] = [
  'axes_chart',
  'free_body',
  'incline',
  'conical_pendulum',
  'circuit',
  'geometry',
];

export type StimulusBlockTone = 'info' | 'success' | 'warning' | 'danger';

export type StimulusBlock =
  | { type: 'heading'; level: 2 | 3 | 4; text: string }
  | { type: 'paragraph'; text: string; lead?: boolean }
  | { type: 'quote'; text: string; attribution?: string }
  | { type: 'list'; ordered: boolean; items: string[] }
  | {
      type: 'table';
      caption?: string;
      columns: string[];
      rows: string[][];
      align: Array<'left' | 'center' | 'right'>;
    }
  | { type: 'math'; latex: string; display: boolean }
  | { type: 'code'; language?: string; code: string; caption?: string }
  | { type: 'diagram'; spec: DiagramSpec }
  | { type: 'figure'; src: string; alt: string; caption?: string }
  | { type: 'callout'; tone: StimulusBlockTone; title?: string; text: string }
  | {
      type: 'source';
      citation: string;
      url?: string;
      retrievedAt?: string;
      verified?: boolean;
      live?: boolean;
      provider?: string;
    };

export interface StimulusQuestionLink {
  label: string;
  marks: number;
  commandTerm?: string;
  prompt?: string;
}

export interface StimulusDocument {
  version: typeof STIMULUS_DOCUMENT_VERSION;
  title: string;
  subject?: string;
  curriculum?: string;
  kind?: string;
  provenance?: { author?: string; year?: string; source?: string };
  blocks: StimulusBlock[];
  questions: StimulusQuestionLink[];
}

export interface StimulusDocumentResult {
  document: StimulusDocument;
  errors: string[];
  warnings: string[];
}

export interface ParsedStimulusResponse {
  documents: StimulusDocument[];
  questions: StimulusQuestionLink[];
  markAudit?: unknown;
  errors: string[];
  warnings: string[];
}

const BLOCK_TYPES = new Set([
  'heading',
  'paragraph',
  'quote',
  'list',
  'table',
  'math',
  'code',
  'diagram',
  'figure',
  'callout',
  'source',
]);

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function cleanText(value: unknown, max: number = STIMULUS_LIMITS.text): string {
  return String(value ?? '')
    .replace(/\u0000/g, '')
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, max);
}

function cleanInline(value: unknown, max: number = STIMULUS_LIMITS.text): string {
  return cleanText(value, max).replace(/\s+/g, ' ').trim();
}

function uniqueWarnings(list: string[]): string[] {
  return [...new Set(list)];
}

export function isSafeFigureUrl(value: unknown): boolean {
  const raw = String(value ?? '').trim();
  if (!raw || raw.length > 2_000) return false;
  try {
    const parsed = new URL(raw);
    return (
      parsed.protocol === 'https:' &&
      !parsed.username &&
      !parsed.password &&
      parsed.hostname.includes('.')
    );
  } catch {
    return false;
  }
}

function normalizeAlign(value: unknown, count: number): Array<'left' | 'center' | 'right'> {
  const input = Array.isArray(value) ? value : [];
  return Array.from({ length: count }, (_, index) => {
    const entry = String(input[index] ?? '').toLowerCase();
    return entry === 'center' || entry === 'right' ? entry : 'left';
  });
}

function normalizeTable(raw: Record<string, unknown>, warnings: string[]): StimulusBlock | null {
  let columns = Array.isArray(raw.columns) ? raw.columns.map((column) => cleanInline(column, 120)) : [];
  let rows = Array.isArray(raw.rows) ? raw.rows : [];
  if (!columns.length && rows.length && Array.isArray(rows[0])) {
    columns = (rows[0] as unknown[]).map((cell) => cleanInline(cell, 120));
    rows = rows.slice(1);
  }
  columns = columns.slice(0, STIMULUS_LIMITS.tableColumns);
  if (!columns.length) {
    warnings.push('A table block had no columns and was skipped.');
    return null;
  }
  const body = rows
    .slice(0, STIMULUS_LIMITS.tableRows)
    .map((row) =>
      columns.map((_, index) =>
        cleanInline(Array.isArray(row) ? row[index] : isRecord(row) ? row[columns[index]] : '', STIMULUS_LIMITS.tableCell),
      ),
    );
  if (rows.length > STIMULUS_LIMITS.tableRows) warnings.push('A table was trimmed to its row limit.');
  return {
    type: 'table',
    caption: cleanInline(raw.caption, 200) || undefined,
    columns,
    rows: body,
    align: normalizeAlign(raw.align, columns.length),
  };
}

function normalizeDiagram(raw: Record<string, unknown>, warnings: string[]): StimulusBlock | null {
  const candidate = isRecord(raw.spec) ? raw.spec : raw;
  const kind = String(candidate.kind ?? '') as DiagramKind;
  if (!STIMULUS_DIAGRAM_KINDS.includes(kind)) {
    warnings.push(`A diagram of kind "${kind || 'unknown'}" was skipped; only ${STIMULUS_DIAGRAM_KINDS.join(', ')} are supported.`);
    return null;
  }
  const spec = { ...candidate, kind } as DiagramSpec;
  const rendered = renderDiagramSvg(spec);
  if (!rendered.ok) {
    warnings.push(`A ${kind} diagram was skipped: ${rendered.issues.slice(0, 2).join('; ')}`);
    return null;
  }
  return { type: 'diagram', spec };
}

export function parseMarkdownBlocks(text: string): StimulusBlock[] {
  const blocks: StimulusBlock[] = [];
  const lines = String(text ?? '').replace(/\r\n/g, '\n').split('\n');
  let index = 0;
  while (index < lines.length) {
    const line = lines[index];
    if (!line.trim()) {
      index += 1;
      continue;
    }
    const fence = line.match(/^```(\w+)?\s*$/);
    if (fence) {
      const body: string[] = [];
      index += 1;
      while (index < lines.length && !/^```\s*$/.test(lines[index])) {
        body.push(lines[index]);
        index += 1;
      }
      index += 1;
      blocks.push({ type: 'code', language: fence[1] || undefined, code: cleanText(body.join('\n'), STIMULUS_LIMITS.code) });
      continue;
    }
    const heading = line.match(/^(#{1,6})\s+(.*)$/);
    if (heading) {
      blocks.push({
        type: 'heading',
        level: clamp(heading[1].length + 1, 2, 4) as 2 | 3 | 4,
        text: cleanInline(heading[2], 300),
      });
      index += 1;
      continue;
    }
    const isTable = line.includes('|') && /^\s*\|?[\s:|-]+\|[\s:|-]*$/.test(lines[index + 1] ?? '');
    if (isTable) {
      const tableLines: string[] = [line];
      index += 2;
      while (index < lines.length && lines[index].includes('|') && lines[index].trim()) {
        tableLines.push(lines[index]);
        index += 1;
      }
      const split = (row: string) =>
        row.replace(/^\s*\|/, '').replace(/\|\s*$/, '').split('|').map((cell) => cell.trim());
      const columns = split(tableLines[0]);
      const rows = tableLines.slice(1).map(split);
      blocks.push({
        type: 'table',
        columns,
        rows: rows.map((row) => columns.map((_, cell) => row[cell] ?? '')),
        align: normalizeAlign([], columns.length),
      });
      continue;
    }
    const listMatch = line.match(/^\s*(?:[-*+]|\d+[.)])\s+(.*)$/);
    if (listMatch) {
      const ordered = /^\s*\d/.test(line);
      const items: string[] = [];
      while (index < lines.length) {
        const match = lines[index].match(/^\s*(?:[-*+]|\d+[.)])\s+(.*)$/);
        if (!match) break;
        items.push(cleanInline(match[1], 1_000));
        index += 1;
      }
      blocks.push({ type: 'list', ordered, items: items.slice(0, STIMULUS_LIMITS.listItems) });
      continue;
    }
    const quoteMatch = line.match(/^\s*>\s?(.*)$/);
    if (quoteMatch) {
      const body: string[] = [];
      while (index < lines.length) {
        const match = lines[index].match(/^\s*>\s?(.*)$/);
        if (!match) break;
        body.push(match[1]);
        index += 1;
      }
      blocks.push({ type: 'quote', text: cleanText(body.join('\n')) });
      continue;
    }
    const paragraph: string[] = [];
    while (index < lines.length) {
      const current = lines[index];
      if (!current.trim() || /^```/.test(current) || /^#{1,6}\s/.test(current) || /^\s*[-*+]\s/.test(current) || /^\s*\d+[.)]\s/.test(current)) break;
      paragraph.push(current);
      index += 1;
    }
    const merged = cleanText(paragraph.join('\n'));
    if (merged) blocks.push({ type: 'paragraph', text: merged });
  }
  return blocks;
}

function normalizeBlock(raw: unknown, warnings: string[]): StimulusBlock | null {
  if (typeof raw === 'string') {
    const parsed = parseMarkdownBlocks(raw);
    if (parsed.length === 1) return parsed[0];
    if (parsed.length > 1) {
      warnings.push('A string block contained several markdown blocks; only the first was kept.');
      return parsed[0];
    }
    return null;
  }
  if (!isRecord(raw)) return null;
  const type = String(raw.type ?? '').toLowerCase();
  if (!BLOCK_TYPES.has(type)) {
    const fallback = cleanText(raw.text ?? raw.content);
    if (fallback) {
      warnings.push(`Unknown block type "${type || 'missing'}" was rendered as a paragraph.`);
      return { type: 'paragraph', text: fallback };
    }
    warnings.push(`Unknown block type "${type || 'missing'}" was skipped.`);
    return null;
  }
  switch (type) {
    case 'heading':
      return {
        type: 'heading',
        level: clamp(Number(raw.level) || 2, 2, 4) as 2 | 3 | 4,
        text: cleanInline(raw.text, 300),
      };
    case 'paragraph': {
      const text = cleanText(raw.text ?? raw.content);
      return text ? { type: 'paragraph', text, lead: raw.lead === true } : null;
    }
    case 'quote': {
      const text = cleanText(raw.text ?? raw.content);
      return text ? { type: 'quote', text, attribution: cleanInline(raw.attribution, 200) || undefined } : null;
    }
    case 'list': {
      const items = (Array.isArray(raw.items) ? raw.items : [])
        .map((item) => cleanInline(item, 1_000))
        .filter(Boolean)
        .slice(0, STIMULUS_LIMITS.listItems);
      return items.length ? { type: 'list', ordered: raw.ordered === true, items } : null;
    }
    case 'table':
      return normalizeTable(raw, warnings);
    case 'math': {
      const latex = cleanText(raw.latex ?? raw.text, 4_000);
      return latex ? { type: 'math', latex, display: raw.display !== false } : null;
    }
    case 'code': {
      const code = cleanText(raw.code ?? raw.text, STIMULUS_LIMITS.code);
      return code
        ? { type: 'code', code, language: cleanInline(raw.language, 40) || undefined, caption: cleanInline(raw.caption, 200) || undefined }
        : null;
    }
    case 'diagram':
      return normalizeDiagram(raw, warnings);
    case 'figure': {
      const src = String(raw.src ?? raw.url ?? '').trim();
      if (!isSafeFigureUrl(src)) {
        warnings.push('A figure with a non-HTTPS or malformed URL was skipped; use a diagram block instead.');
        return null;
      }
      return {
        type: 'figure',
        src,
        alt: cleanInline(raw.alt ?? raw.caption, 300) || 'Stimulus figure',
        caption: cleanInline(raw.caption, 300) || undefined,
      };
    }
    case 'callout': {
      const text = cleanText(raw.text ?? raw.content);
      if (!text) return null;
      const tone = String(raw.tone ?? 'info');
      return {
        type: 'callout',
        tone: tone === 'success' || tone === 'warning' || tone === 'danger' ? tone : 'info',
        title: cleanInline(raw.title, 160) || undefined,
        text,
      };
    }
    case 'source': {
      const citation = cleanInline(raw.citation ?? raw.text, 500);
      if (!citation) return null;
      return {
        type: 'source',
        citation,
        url: isSafeFigureUrl(raw.url) ? String(raw.url) : undefined,
        retrievedAt: cleanInline(raw.retrievedAt, 40) || undefined,
        verified: raw.verified === true,
        live: raw.live === true,
        provider: cleanInline(raw.provider, 60) || undefined,
      };
    }
    default:
      return null;
  }
}

function normalizeQuestions(raw: unknown, warnings: string[]): StimulusQuestionLink[] {
  if (!Array.isArray(raw)) return [];
  if (raw.length > STIMULUS_LIMITS.questions) warnings.push('Questions were trimmed to the document limit.');
  return raw
    .slice(0, STIMULUS_LIMITS.questions)
    .map((entry, index) => {
      const record = isRecord(entry) ? entry : {};
      return {
        label: cleanInline(record.label, 40) || String(index + 1),
        marks: clamp(Math.round(Number(record.marks) || 0), 0, 100),
        commandTerm: cleanInline(record.commandTerm, 60) || undefined,
        prompt: cleanText(record.prompt ?? record.text, 2_000) || undefined,
      };
    })
    .filter((entry) => entry.marks > 0 || entry.prompt);
}

function normalizeProvenance(raw: unknown): StimulusDocument['provenance'] {
  if (!isRecord(raw)) return undefined;
  const provenance = {
    author: cleanInline(raw.author, 120) || undefined,
    year: cleanInline(raw.year, 20) || undefined,
    source: cleanInline(raw.source, 240) || undefined,
  };
  return Object.values(provenance).some(Boolean) ? provenance : undefined;
}

function documentFromLegacy(record: Record<string, unknown>, warnings: string[]): Record<string, unknown> {
  const blocks: unknown[] = Array.isArray(record.blocks) ? [...record.blocks] : [];
  if (!blocks.length) {
    const content = cleanText(record.content);
    if (content) blocks.push(...parseMarkdownBlocks(content));
    if (isRecord(record.table) && Array.isArray(record.table.columns)) {
      blocks.push({ type: 'table', columns: record.table.columns, rows: record.table.rows });
    }
  }
  if (!blocks.length && record.text) blocks.push({ type: 'paragraph', text: record.text });
  if (!blocks.length) warnings.push('The stimulus had no renderable content.');
  return {
    version: STIMULUS_DOCUMENT_VERSION,
    title: record.title ?? 'Untitled stimulus',
    subject: record.subject,
    curriculum: record.curriculum,
    kind: record.kind,
    provenance:
      record.provenance ??
      (record.author || record.year || record.source
        ? { author: record.author, year: record.year, source: record.source }
        : undefined),
    blocks,
    questions: record.questions,
  };
}

export function normalizeStimulusDocument(input: unknown): StimulusDocumentResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  let record: Record<string, unknown> = {};
  if (typeof input === 'string') {
    const text = input.trim();
    if (!text) {
      errors.push('The stimulus document is empty.');
    } else {
      try {
        const parsed = JSON.parse(text);
        if (isRecord(parsed)) record = parsed;
        else if (Array.isArray(parsed)) record = { blocks: parsed };
        else record = { content: text };
      } catch {
        record = { content: text, title: 'Stimulus' };
      }
    }
  } else if (Array.isArray(input)) {
    record = { blocks: input };
  } else if (isRecord(input)) {
    record = input;
  } else if (input != null) {
    errors.push('The stimulus document must be a JSON object, array or string.');
  } else {
    errors.push('The stimulus document is missing.');
  }

  if (Array.isArray(record.stimuli)) {
    warnings.push('A multi-stimulus response was reduced to its first stimulus; use parseStimulusResponse for the full set.');
    record = isRecord(record.stimuli[0]) ? (record.stimuli[0] as Record<string, unknown>) : { blocks: record.stimuli };
  }
  if (isRecord(record.document)) record = record.document as Record<string, unknown>;
  if (!Array.isArray(record.blocks)) record = documentFromLegacy(record, warnings);

  const rawBlocks = Array.isArray(record.blocks) ? record.blocks : [];
  if (rawBlocks.length > STIMULUS_LIMITS.blocks) warnings.push('Blocks were trimmed to the document limit.');
  const blocks: StimulusBlock[] = [];
  for (const raw of rawBlocks.slice(0, STIMULUS_LIMITS.blocks)) {
    const block = normalizeBlock(raw, warnings);
    if (block) blocks.push(block);
  }
  if (!blocks.length && !errors.length) errors.push('No renderable blocks were found in the stimulus document.');

  const questions = normalizeQuestions(record.questions, warnings);
  const document: StimulusDocument = {
    version: STIMULUS_DOCUMENT_VERSION,
    title: cleanInline(record.title, STIMULUS_LIMITS.title) || 'Untitled stimulus',
    subject: cleanInline(record.subject, 80) || undefined,
    curriculum: cleanInline(record.curriculum, 80) || undefined,
    kind: cleanInline(record.kind, 40) || undefined,
    provenance: normalizeProvenance(record.provenance),
    blocks,
    questions,
  };

  const characters = stimulusDocumentPlainText(document).length;
  if (characters > STIMULUS_LIMITS.totalCharacters) {
    errors.push(`The stimulus is ${characters} characters; the limit is ${STIMULUS_LIMITS.totalCharacters}.`);
  }
  const marks = questions.reduce((sum, question) => sum + question.marks, 0);
  if (questions.length && marks === 0) warnings.push('Linked questions have no marks assigned.');

  return { document, errors, warnings: uniqueWarnings(warnings) };
}

export function extractJsonObject(raw: string): unknown {
  const text = String(raw ?? '').trim();
  if (!text) return null;
  const unfenced = text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  try {
    return JSON.parse(unfenced);
  } catch {
    const start = unfenced.indexOf('{');
    const end = unfenced.lastIndexOf('}');
    if (start < 0 || end <= start) return null;
    try {
      return JSON.parse(unfenced.slice(start, end + 1));
    } catch {
      return null;
    }
  }
}

export function parseStimulusResponse(raw: unknown): ParsedStimulusResponse {
  const parsed = typeof raw === 'string' ? extractJsonObject(raw) : raw;
  if (parsed == null) {
    return { documents: [], questions: [], errors: ['The response did not contain a JSON object.'], warnings: [] };
  }
  const record = isRecord(parsed) ? parsed : {};
  const stimuli = Array.isArray(record.stimuli)
    ? record.stimuli
    : Array.isArray(record.documents)
      ? record.documents
      : record.document
        ? [record.document]
        : [parsed];
  const documents: StimulusDocument[] = [];
  const errors: string[] = [];
  const warnings: string[] = [];
  for (const stimulus of stimuli) {
    const result = normalizeStimulusDocument(stimulus);
    if (result.document.blocks.length) documents.push(result.document);
    errors.push(...result.errors);
    warnings.push(...result.warnings);
  }
  const questions = normalizeQuestions(
    record.questions ?? documents.flatMap((document) => document.questions),
    warnings,
  );
  return {
    documents,
    questions,
    markAudit: record.markAudit ?? record.mark_audit,
    errors: [...new Set(errors)],
    warnings: uniqueWarnings(warnings),
  };
}

export function stimulusDocumentPlainText(document: StimulusDocument): string {
  const parts: string[] = [document.title];
  for (const block of document.blocks) {
    switch (block.type) {
      case 'heading':
      case 'paragraph':
      case 'quote':
      case 'callout':
        parts.push(block.text);
        break;
      case 'list':
        parts.push(block.items.join('\n'));
        break;
      case 'table':
        parts.push(block.columns.join(' '), ...block.rows.map((row) => row.join(' ')));
        break;
      case 'math':
        parts.push(block.latex);
        break;
      case 'code':
        parts.push(block.code);
        break;
      case 'diagram':
        parts.push(block.spec.title ?? '', block.spec.caption ?? '');
        break;
      case 'figure':
        parts.push(block.alt, block.caption ?? '');
        break;
      case 'source':
        parts.push(block.citation);
        break;
    }
  }
  for (const question of document.questions) parts.push(question.prompt ?? '', question.label);
  return parts.filter(Boolean).join('\n');
}

export function countStimulusWords(document: StimulusDocument): number {
  const text = stimulusDocumentPlainText(document).trim();
  return text ? text.split(/\s+/).length : 0;
}

export function stimulusDocumentToMarkdown(document: StimulusDocument): string {
  const lines: string[] = [`# ${document.title}`];
  const meta = [document.subject, document.curriculum, document.kind].filter(Boolean).join(' · ');
  if (meta) lines.push('', `_${meta}_`);
  if (document.provenance) {
    const provenance = [document.provenance.author, document.provenance.year, document.provenance.source]
      .filter(Boolean)
      .join(', ');
    if (provenance) lines.push('', `_${provenance}_`);
  }
  for (const block of document.blocks) {
    switch (block.type) {
      case 'heading':
        lines.push('', `${'#'.repeat(block.level)} ${block.text}`);
        break;
      case 'paragraph':
        lines.push('', block.text);
        break;
      case 'quote':
        lines.push('', `> ${block.text.replace(/\n/g, '\n> ')}`);
        if (block.attribution) lines.push(`> — ${block.attribution}`);
        break;
      case 'list':
        lines.push('', ...block.items.map((item, index) => `${block.ordered ? `${index + 1}.` : '-'} ${item}`));
        break;
      case 'table':
        if (block.columns.length) {
          const escape = (value: string) => value.replace(/\|/g, '\\|').replace(/\n/g, ' ');
          lines.push(
            '',
            ...(block.caption ? [`**${block.caption}**`, ''] : []),
            `| ${block.columns.map(escape).join(' | ')} |`,
            `| ${block.columns.map(() => '---').join(' | ')} |`,
            ...block.rows.map((row) => `| ${block.columns.map((_, index) => escape(row[index] ?? '')).join(' | ')} |`),
          );
        }
        break;
      case 'math':
        lines.push('', block.display ? `$$${block.latex}$$` : `$${block.latex}$`);
        break;
      case 'code':
        if (block.caption) lines.push('', `**${block.caption}**`);
        lines.push('', `\`\`\`${block.language ?? ''}`, block.code, '```');
        break;
      case 'diagram':
        lines.push('', `[Figure: ${block.spec.caption || block.spec.title || block.spec.kind}]`);
        break;
      case 'figure':
        lines.push('', `![${block.alt}](${block.src})`);
        if (block.caption) lines.push(`_${block.caption}_`);
        break;
      case 'callout':
        lines.push('', `> **${block.title || block.tone}**: ${block.text}`);
        break;
      case 'source':
        lines.push('', `_Source: ${block.citation}_`);
        break;
    }
  }
  if (document.questions.length) {
    lines.push('', '## Questions');
    document.questions.forEach((question, index) => {
      const prompt = question.prompt ? ` ${question.prompt}` : '';
      lines.push(`${question.label || index + 1}.${prompt} [${question.marks}]`);
    });
  }
  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

export function emptyStimulusDocument(title = 'Untitled stimulus'): StimulusDocument {
  return { version: STIMULUS_DOCUMENT_VERSION, title, blocks: [], questions: [] };
}
