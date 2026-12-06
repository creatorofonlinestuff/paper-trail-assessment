/**
 * Pure block parser & serializer for inline WYSIWYG formatted tables.
 * Converts mixed prose + GitHub-Flavored Markdown tables into structured
 * editable blocks (no raw pipe syntax exposed during authoring) and round-trips
 * cleanly back to standard Markdown so database storage, KaTeX rendering,
 * AI grading, and PDF export stay 100% compatible.
 */

export type TableAlign = 'left' | 'center' | 'right';

export interface TextContentBlock {
  type: 'text';
  id: string;
  content: string;
}

export interface TableContentBlock {
  type: 'table';
  id: string;
  headers: string[];
  alignments: TableAlign[];
  rows: string[][];
}

export type RichContentBlock = TextContentBlock | TableContentBlock;

/** Split a Markdown table row into unescaped cell strings. */
export function splitMarkdownTableRow(line: string): string[] {
  let trimmed = line.trim();
  if (trimmed.startsWith('|')) trimmed = trimmed.slice(1);
  if (trimmed.endsWith('|') && !trimmed.endsWith('\\|')) {
    trimmed = trimmed.slice(0, -1);
  }
  const cells: string[] = [];
  let buf = '';
  let inMath = false;
  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i];
    if (ch === '\\' && trimmed[i + 1] === '|') {
      buf += '|';
      i += 1;
    } else if (ch === '\\' && trimmed[i + 1] === '$') {
      buf += '\\$';
      i += 1;
    } else if (ch === '$') {
      if (inMath) {
        inMath = false;
      } else if (trimmed.indexOf('$', i + 1) !== -1) {
        inMath = true;
      }
      buf += ch;
    } else if (ch === '|' && !inMath) {
      cells.push(buf.trim());
      buf = '';
    } else {
      buf += ch;
    }
  }
  cells.push(buf.trim());
  return cells;
}

/** Check if a line is a valid GFM table separator row like `|---|:---:|---:|`. */
export function parseTableSeparatorRow(line: string): TableAlign[] | null {
  const trimmed = line.trim();
  if (!trimmed.includes('|') || !trimmed.includes('-')) return null;
  const rawCells = splitMarkdownTableRow(trimmed);
  if (rawCells.length < 1) return null;
  const aligns: TableAlign[] = [];
  for (const cell of rawCells) {
    const clean = cell.replace(/\s+/g, '');
    if (!/^:?-{2,}:?$/.test(clean)) return null;
    if (clean.startsWith(':') && clean.endsWith(':')) aligns.push('center');
    else if (clean.endsWith(':')) aligns.push('right');
    else aligns.push('left');
  }
  return aligns;
}

function escapeTableCell(value: string): string {
  const cleaned = String(value ?? '')
    .replace(/\r?\n/g, ' ')
    .replace(/\|/g, '\\|')
    .trim();
  return cleaned || ' ';
}

function alignToSeparator(align: TableAlign): string {
  if (align === 'center') return ':---:';
  if (align === 'right') return '---:';
  return '---';
}

/** Parse raw Markdown text into ordered text and inline table blocks. */
export function parseRichContentBlocks(raw: string): RichContentBlock[] {
  const text = String(raw ?? '').replace(/\r\n/g, '\n');
  if (!text) {
    return [{ type: 'text', id: 'b-0', content: '' }];
  }

  const lines = text.split('\n');
  const blocks: RichContentBlock[] = [];
  let textBuf: string[] = [];
  let blockIdx = 0;

  const flushText = (forceKeep = false) => {
    const joined = textBuf.join('\n');
    textBuf = [];
    if (joined.trim().length > 0 || forceKeep) {
      blocks.push({
        type: 'text',
        id: `b-${blockIdx++}`,
        content: joined.replace(/^\n+|\n+$/g, ''),
      });
    }
  };

  let i = 0;
  while (i < lines.length) {
    const curr = lines[i];
    const next = i + 1 < lines.length ? lines[i + 1] : '';

    if (curr.includes('|') && parseTableSeparatorRow(next)) {
      const headersRaw = splitMarkdownTableRow(curr);
      const sepAligns = parseTableSeparatorRow(next)!;
      if (headersRaw.length >= 2 && sepAligns.length >= 1) {
        flushText(false);
        const colCount = Math.max(headersRaw.length, sepAligns.length);
        const headers = Array.from({ length: colCount }, (_, ci) => headersRaw[ci] ?? '');
        const alignments: TableAlign[] = Array.from(
          { length: colCount },
          (_, ci) => sepAligns[ci] ?? 'left',
        );
        const rows: string[][] = [];
        let j = i + 2;
        while (j < lines.length) {
          const rowLine = lines[j];
          if (!rowLine.trim() || !rowLine.includes('|')) break;
          // Stop if another separator immediately follows a fresh header
          if (j + 1 < lines.length && parseTableSeparatorRow(lines[j + 1])) break;
          const rowCells = splitMarkdownTableRow(rowLine);
          rows.push(Array.from({ length: colCount }, (_, ci) => rowCells[ci] ?? ''));
          j += 1;
        }
        if (rows.length === 0) {
          rows.push(Array.from({ length: colCount }, () => ''));
        }
        blocks.push({
          type: 'table',
          id: `b-${blockIdx++}`,
          headers,
          alignments,
          rows,
        });
        i = j;
        continue;
      }
    }

    textBuf.push(curr);
    i += 1;
  }

  flushText(blocks.length === 0);

  // Guarantee there is always a clean trailing text block after a table so users can keep typing underneath
  if (blocks.length > 0 && blocks[blocks.length - 1].type === 'table') {
    blocks.push({ type: 'text', id: `b-${blockIdx++}`, content: '' });
  }

  return blocks;
}

/** Serialize ordered text & table blocks back to clean GitHub-Flavored Markdown. */
export function serializeRichContentBlocks(blocks: RichContentBlock[]): string {
  const parts: string[] = [];
  for (const block of blocks) {
    if (block.type === 'text') {
      const trimmed = block.content.replace(/^\n+|\n+$/g, '');
      if (trimmed.length > 0) {
        parts.push(trimmed);
      }
    } else {
      const colCount = Math.max(1, block.headers.length);
      const headers = Array.from({ length: colCount }, (_, ci) => escapeTableCell(block.headers[ci] ?? ''));
      const seps = Array.from({ length: colCount }, (_, ci) => alignToSeparator(block.alignments[ci] ?? 'left'));
      const headerLine = `| ${headers.join(' | ')} |`;
      const sepLine = `| ${seps.join(' | ')} |`;
      const bodyLines = (block.rows.length ? block.rows : [Array.from({ length: colCount }, () => '')]).map(
        (r) => `| ${Array.from({ length: colCount }, (_, ci) => escapeTableCell(r[ci] ?? '')).join(' | ')} |`,
      );
      parts.push([headerLine, sepLine, ...bodyLines].join('\n'));
    }
  }
  return parts.join('\n\n');
}

/** Create a clean empty formatted table block with sensible column headers. */
export function createEmptyTableBlock(rows = 2, cols = 3, idSuffix?: string): TableContentBlock {
  const safeRows = Math.max(1, Math.min(20, rows));
  const safeCols = Math.max(2, Math.min(10, cols));
  return {
    type: 'table',
    id: `tbl-${idSuffix || Date.now()}`,
    headers: Array.from({ length: safeCols }, (_, ci) => `Column ${ci + 1}`),
    alignments: Array.from({ length: safeCols }, () => 'left' as TableAlign),
    rows: Array.from({ length: safeRows }, () => Array.from({ length: safeCols }, () => '')),
  };
}

/** Convenience: check whether raw text contains any GFM table. */
export function hasMarkdownTable(raw: string): boolean {
  return parseRichContentBlocks(raw).some((b) => b.type === 'table');
}

/** Append a fresh blank formatted table to an existing Markdown string. */
export function appendFormattedTable(raw: string, rows = 2, cols = 3): string {
  const blocks = parseRichContentBlocks(raw);
  const cleaned = [...blocks];
  const last = cleaned[cleaned.length - 1];
  if (cleaned.length > 1 && last && last.type === 'text' && !last.content.trim()) {
    cleaned.pop();
  }
  const only = cleaned[0];
  if (cleaned.length === 1 && only && only.type === 'text' && !only.content.trim()) {
    return serializeRichContentBlocks([createEmptyTableBlock(rows, cols)]);
  }
  cleaned.push(createEmptyTableBlock(rows, cols));
  return serializeRichContentBlocks(cleaned);
}
