export type ImageDisplaySize = 'small' | 'medium' | 'large';
export type ImageDisplayAlign = 'left' | 'center' | 'right';

export interface MarkdownImageMeta {
  size: ImageDisplaySize;
  align: ImageDisplayAlign;
  caption: string;
}

export interface VisualEquationTemplate {
  id: string;
  label: string;
  preview: string;
  latex: string;
  category: 'algebra' | 'calculus' | 'linear' | 'symbols';
}

export const QUICK_SPECIAL_CHARS: Array<{ char: string; label: string; latex?: string }> = [
  { char: '±', label: 'Plus-minus (±)' },
  { char: '≠', label: 'Not equal (≠)' },
  { char: '≤', label: 'Less than or equal (≤)' },
  { char: '≥', label: 'Greater than or equal (≥)' },
  { char: '≈', label: 'Approximately equal (≈)' },
  { char: '→', label: 'Arrow (→)' },
  { char: '⇒', label: 'Implies (⇒)' },
  { char: '∀', label: 'For all (∀)' },
  { char: '∃', label: 'There exists (∃)' },
  { char: '∈', label: 'Element of (∈)' },
  { char: '∑', label: 'Summation (∑)' },
  { char: '√', label: 'Square root (√)' },
  { char: 'π', label: 'Pi (π)' },
  { char: 'θ', label: 'Theta (θ)' },
  { char: 'Δ', label: 'Delta (Δ)' },
  { char: '°', label: 'Degree (°)' },
];

export const VISUAL_EQUATION_TEMPLATES: VisualEquationTemplate[] = [
  { id: 'frac', label: 'Fraction', preview: 'a / b', latex: '\\frac{a}{b}', category: 'algebra' },
  { id: 'pow', label: 'Power', preview: 'xⁿ', latex: 'x^{n}', category: 'algebra' },
  { id: 'sub', label: 'Subscript', preview: 'xₙ', latex: 'x_{n}', category: 'algebra' },
  { id: 'sqrt', label: 'Root', preview: '√x', latex: '\\sqrt{x}', category: 'algebra' },
  { id: 'quad', label: 'Quadratic', preview: '(-b±√Δ)/2a', latex: '\\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}', category: 'algebra' },
  { id: 'sum', label: 'Summation', preview: 'Σ k=1..n', latex: '\\sum_{k=1}^{n} a_{k}', category: 'calculus' },
  { id: 'int', label: 'Integral', preview: '∫ₐᵇ f(x)dx', latex: '\\int_{a}^{b} f(x)\\,dx', category: 'calculus' },
  { id: 'lim', label: 'Limit', preview: 'lim x→∞', latex: '\\lim_{x \\to \\infty} f(x)', category: 'calculus' },
  { id: 'deriv', label: 'Derivative', preview: 'dy / dx', latex: '\\frac{dy}{dx}', category: 'calculus' },
  { id: 'mat2', label: '2×2 Matrix', preview: '[a b; c d]', latex: '\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix}', category: 'linear' },
  { id: 'vec', label: 'Column Vec', preview: '[x; y; z]', latex: '\\begin{pmatrix} x \\\\ y \\\\ z \\end{pmatrix}', category: 'linear' },
  { id: 'cases', label: 'Piecewise', preview: '{ cases }', latex: 'f(x) = \\begin{cases} x^2, & x \\ge 0 \\\\ -x, & x < 0 \\end{cases}', category: 'linear' },
  { id: 'induct', label: 'Induction', preview: 'P(k) ⇒ P(k+1)', latex: 'P(k) \\implies P(k+1)', category: 'symbols' },
  { id: 'binom', label: 'Binomial', preview: 'n choose r', latex: '\\binom{n}{r}', category: 'symbols' },
];

const AUTO_REPLACE_RULES: Array<[RegExp, string]> = [
  [/<=/g, '≤'],
  [/>=/g, '≥'],
  [/!=/g, '≠'],
  [/=>/g, '⇒'],
  [/->/g, '→'],
  [/~=/g, '≈'],
  [/\+\/-/g, '±'],
];

/**
 * Safely auto-replaces plain-text math shorthands (`<=`, `>=`, `!=`, `->`, `=>`, `~=`)
 * outside of `$...$` / `$$...$$` raw LaTeX blocks so LaTeX syntax isn't broken.
 */
export function applyMathAutoReplace(text: string, enabled: boolean): string {
  if (!enabled || !text) return text;
  // Split preserving $...$ and $$...$$ segments untouched
  const parts = String(text).split(/(\$\$[\s\S]*?\$\$|\$[^$\n]+\$)/g);
  return parts
    .map((segment) => {
      if (segment.startsWith('$')) return segment;
      let out = segment;
      for (const [pattern, replacement] of AUTO_REPLACE_RULES) {
        out = out.replace(pattern, replacement);
      }
      return out;
    })
    .join('');
}

export function buildMarkdownImageSnippet(input: {
  src: string;
  caption?: string;
  size?: ImageDisplaySize;
  align?: ImageDisplayAlign;
}): string {
  const size = input.size || 'medium';
  const align = input.align || 'center';
  const cleanCaption = String(input.caption || '').replace(/[\r\n|"]/g, ' ').trim();
  const titleAttr = `size=${size};align=${align}${cleanCaption ? `|${cleanCaption}` : ''}`;
  const alt = cleanCaption || 'Inserted figure';
  return `![${alt}](${input.src} "${titleAttr}")`;
}

export function parseImageTitleMeta(rawTitle?: string | null): MarkdownImageMeta {
  const src = String(rawTitle || '').trim();
  const sizeMatch = src.match(/size=(small|medium|large)/i);
  const alignMatch = src.match(/align=(left|center|right)/i);
  const pipeIdx = src.indexOf('|');
  const caption = pipeIdx >= 0 ? src.slice(pipeIdx + 1).trim() : '';
  return {
    size: (sizeMatch?.[1]?.toLowerCase() as ImageDisplaySize) || 'medium',
    align: (alignMatch?.[1]?.toLowerCase() as ImageDisplayAlign) || 'center',
    caption,
  };
}

export interface EmbeddedMarkdownImage {
  fullMatch: string;
  alt: string;
  src: string;
  size: ImageDisplaySize;
  align: ImageDisplayAlign;
  caption: string;
  index: number;
}

export function extractMarkdownImages(text: string): EmbeddedMarkdownImage[] {
  const out: EmbeddedMarkdownImage[] = [];
  const re = /!\[([^\]]*)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(String(text || ''))) !== null) {
    const meta = parseImageTitleMeta(m[3]);
    out.push({
      fullMatch: m[0],
      alt: m[1] || meta.caption || 'Inserted figure',
      src: m[2],
      size: meta.size,
      align: meta.align,
      caption: meta.caption || (m[1] && m[1] !== 'Inserted figure' ? m[1] : ''),
      index: m.index,
    });
  }
  return out;
}

export function updateMarkdownImageAtIndex(
  text: string,
  targetMatchIndex: number,
  patch: Partial<MarkdownImageMeta> | null,
): string {
  const list = extractMarkdownImages(text);
  const found = list[targetMatchIndex];
  if (!found) return text;
  if (patch === null) {
    return (text.slice(0, found.index) + text.slice(found.index + found.fullMatch.length))
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }
  const replacement = buildMarkdownImageSnippet({
    src: found.src,
    size: patch.size ?? found.size,
    align: patch.align ?? found.align,
    caption: patch.caption ?? found.caption,
  });
  return text.slice(0, found.index) + replacement + text.slice(found.index + found.fullMatch.length);
}
