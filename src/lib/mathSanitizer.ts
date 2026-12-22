/**
 * Normalizes AI-authored prose before it reaches remark-math/KaTeX.
 *
 * Three leaks are repaired deterministically:
 * - currency dollars are rewritten to `USD 50,000` so they never open math;
 * - bare `frac{a}{b}` / `sqrt(x)` commands gain their backslash;
 * - contiguous LaTeX commands are wrapped once in `$...$` (or `$$...$$` for
 *   `cases`) instead of being double-wrapped.
 *
 * Fenced code blocks are left untouched, and already-delimited math is never
 * re-wrapped, so the transform is idempotent.
 */

interface Segment {
  value: string;
  math: boolean;
}

const CURRENCY = /(?<!\\)\$\s?(\d[\d,]*(?:\.\d+)?)(?![\dA-Za-z$^_+\-*/=<>\\])(?=\s|$|[,;:)\].])/g;

function splitMathSegments(text: string): Segment[] {
  const segments: Segment[] = [];
  let buffer = '';
  let index = 0;
  const flush = () => {
    if (buffer) {
      segments.push({ value: buffer, math: false });
      buffer = '';
    }
  };
  while (index < text.length) {
    const char = text[index];
    if (char === '\\' && text[index + 1] === '$') {
      buffer += '\\$';
      index += 2;
      continue;
    }
    if (char === '$' && text[index + 1] === '$') {
      const end = text.indexOf('$$', index + 2);
      if (end !== -1) {
        flush();
        segments.push({ value: text.slice(index, end + 2), math: true });
        index = end + 2;
        continue;
      }
    }
    if (char === '$') {
      let cursor = index + 1;
      while (cursor < text.length) {
        if (text[cursor] === '\\') {
          cursor += 2;
          continue;
        }
        if (text[cursor] === '$') break;
        if (text[cursor] === '\n' && text[cursor + 1] === '\n') {
          cursor = text.length;
          break;
        }
        cursor += 1;
      }
      if (cursor < text.length && text[cursor] === '$') {
        flush();
        segments.push({ value: text.slice(index, cursor + 1), math: true });
        index = cursor + 1;
        continue;
      }
    }
    if (char === '\\' && (text[index + 1] === '[' || text[index + 1] === '(')) {
      const close = text[index + 1] === '[' ? '\\]' : '\\)';
      const end = text.indexOf(close, index + 2);
      if (end !== -1) {
        flush();
        segments.push({ value: text.slice(index, end + 2), math: true });
        index = end + 2;
        continue;
      }
    }
    buffer += char;
    index += 1;
  }
  flush();
  return segments;
}

interface LatexSpan {
  start: number;
  end: number;
  display: boolean;
}

function consumeBalancedGroups(text: string, start: number): number {
  let cursor = start;
  for (let group = 0; group < 4; group += 1) {
    const rest = text.slice(cursor);
    const match = rest.match(/^\s*\{/);
    if (!match) break;
    let depth = 0;
    let index = cursor + match[0].length - 1;
    let closed = false;
    for (; index < text.length; index += 1) {
      if (text[index] === '{') depth += 1;
      else if (text[index] === '}') {
        depth -= 1;
        if (depth === 0) {
          index += 1;
          closed = true;
          break;
        }
      }
    }
    if (!closed) {
      const lineEnd = text.indexOf('\n', cursor);
      return lineEnd === -1 ? text.length : lineEnd;
    }
    cursor = index;
  }
  return cursor;
}

function repairBraceBalance(text: string): string {
  let output = '';
  let depth = 0;
  for (const char of text) {
    if (char === '{') {
      depth += 1;
      output += char;
    } else if (char === '}') {
      if (depth > 0) {
        depth -= 1;
        output += char;
      }
    } else {
      output += char;
    }
  }
  return depth > 0 ? output + '}'.repeat(depth) : output;
}

function findLatexSpans(text: string): LatexSpan[] {
  const spans: LatexSpan[] = [];
  const command = /\\(begin\{([a-zA-Z*]+)\}|end\{([a-zA-Z*]+)\}|[a-zA-Z]+)/g;
  let match: RegExpExecArray | null;
  let lastEnd = 0;
  while ((match = command.exec(text))) {
    if (match.index < lastEnd) continue;
    if (match[1].startsWith('end{')) continue;
    if (match[2]) {
      const close = text.indexOf(`\\end{${match[2]}}`, match.index + match[0].length);
      if (close === -1) continue;
      const end = close + `\\end{${match[2]}}`.length;
      spans.push({ start: match.index, end, display: true });
      lastEnd = end;
      command.lastIndex = end;
      continue;
    }
    const end = consumeBalancedGroups(text, match.index + match[0].length);
    spans.push({ start: match.index, end, display: false });
    lastEnd = end;
    command.lastIndex = Math.max(end, match.index + match[0].length);
  }
  return spans;
}

function wrapLatexSpans(text: string): string {
  const spans = findLatexSpans(text);
  if (!spans.length) return text;
  let output = '';
  let cursor = 0;
  for (const span of spans) {
    if (span.start < cursor) continue;
    output += text.slice(cursor, span.start);
    const body = repairBraceBalance(text.slice(span.start, span.end).trim());
    output += span.display ? `$$${body}$$` : `$${body}$`;
    cursor = span.end;
  }
  output += text.slice(cursor);
  return output;
}

function normalizeBareCommands(text: string): string {
  return text
    .replace(/(?<![\\a-zA-Z])frac\{/g, '\\frac{')
    .replace(/(?<![\\a-zA-Z])sqrt\(([^()]*)\)/g, '\\sqrt{$1}')
    .replace(/(?<![\\a-zA-Z])sqrt\{/g, '\\sqrt{');
}

function transformTextSegment(segment: string): string {
  const normalized = normalizeBareCommands(segment);
  return wrapLatexSpans(normalized);
}

function transformChunk(chunk: string): string {
  return splitMathSegments(chunk.replace(CURRENCY, 'USD $1'))
    .map((segment) => {
      if (!segment.math) return transformTextSegment(segment.value);
      const fence: '$' | '$$' =
        segment.value.startsWith('$$') || segment.value.startsWith('\\[') ? '$$' : '$';
      const body =
        fence === '$$' ? segment.value.slice(2, -2) : segment.value.slice(1, -1);
      const normalized = normalizeBareCommands(body);
      return normalized === body ? segment.value : `${fence}${normalized}${fence}`;
    })
    .join('');
}

export function sanitizeMathAndCurrency(raw: unknown): string {
  const text = String(raw ?? '');
  if (!text) return '';
  return text
    .split(/(```[\s\S]*?```)/g)
    .map((part, index) => (index % 2 === 1 ? part : transformChunk(part)))
    .join('');
}
