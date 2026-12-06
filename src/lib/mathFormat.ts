export interface MathToken {
  type: 'text' | 'inline' | 'display';
  value: string;
}

/**
 * Splits mixed prose + LaTeX into safe plain-text and math segments.
 * Supports:
 *  - $$ ... $$ (display math)
 *  - \[ ... \] (display math)
 *  - $ ... $   (inline math, ignoring currency like "$50" or "$5 and $10")
 *  - \( ... \) (inline math)
 * Escaped "\$" is rendered literally as "$".
 */
export function tokenizeMathText(input: string): MathToken[] {
  const text = String(input ?? '');
  if (!text) return [];

  const tokens: MathToken[] = [];
  let buffer = '';
  let i = 0;

  const flushText = () => {
    if (buffer) {
      tokens.push({ type: 'text', value: buffer });
      buffer = '';
    }
  };

  while (i < text.length) {
    // Handle escaped \$
    if (text[i] === '\\' && text[i + 1] === '$') {
      buffer += '$';
      i += 2;
      continue;
    }

    // Handle \[ ... \] display math
    if (text[i] === '\\' && text[i + 1] === '[') {
      const end = text.indexOf('\\]', i + 2);
      if (end !== -1) {
        flushText();
        tokens.push({ type: 'display', value: text.slice(i + 2, end).trim() });
        i = end + 2;
        continue;
      }
    }

    // Handle \( ... \) inline math
    if (text[i] === '\\' && text[i + 1] === '(') {
      const end = text.indexOf('\\)', i + 2);
      if (end !== -1) {
        flushText();
        tokens.push({ type: 'inline', value: text.slice(i + 2, end).trim() });
        i = end + 2;
        continue;
      }
    }

    // Handle $$ ... $$ display math
    if (text[i] === '$' && text[i + 1] === '$') {
      const end = text.indexOf('$$', i + 2);
      if (end !== -1 && end > i + 2) {
        flushText();
        tokens.push({ type: 'display', value: text.slice(i + 2, end).trim() });
        i = end + 2;
        continue;
      }
    }

    // Handle $ ... $ inline math (avoid treating currency "$50 and $60" as math)
    if (text[i] === '$') {
      const nextChar = text[i + 1];
      // Don't start math if immediately followed by whitespace
      if (nextChar && !/\s/.test(nextChar)) {
        // Find closing unescaped single $ on same paragraph (no double newline)
        let close = i + 1;
        let found = -1;
        while (close < text.length) {
          if (text[close] === '\\' && text[close + 1] === '$') {
            close += 2;
            continue;
          }
          if (text[close] === '\n' && text[close + 1] === '\n') {
            break;
          }
          if (text[close] === '$' && text[close + 1] !== '$') {
            // Check character before closing $ is not whitespace
            if (!/\s/.test(text[close - 1])) {
              found = close;
            }
            break;
          }
          close += 1;
        }
        if (found !== -1) {
          const inner = text.slice(i + 1, found);
          // Heuristic: distinguish "$50 to $60" currency pairs from real math like "$x=5$" or "$\\frac{1}{2}$" or "$5^2$"
          const looksCurrencyPair = /^\d[\d,.]*(?:\s|$)/.test(inner) && !/[\\^_{}=+\-*/<>a-zA-Z]/.test(inner);
          if (!looksCurrencyPair && inner.length <= 500) {
            flushText();
            tokens.push({ type: 'inline', value: inner.trim() });
            i = found + 1;
            continue;
          }
        }
      }
    }

    buffer += text[i];
    i += 1;
  }

  flushText();
  return tokens;
}

export function hasMathNotation(input: string): boolean {
  return tokenizeMathText(input).some((t) => t.type !== 'text');
}

export interface MathSnippetItem {
  id: string;
  label: string;
  symbol: string;
  latex: string;
  title: string;
}

export const MATH_SNIPPETS: MathSnippetItem[] = [
  { id: 'frac', label: 'Fraction', symbol: 'a/b', latex: '$\\frac{a}{b}$', title: 'Fraction' },
  { id: 'pow', label: 'Power', symbol: 'x²', latex: '$x^{2}$', title: 'Exponent / Power' },
  { id: 'sub', label: 'Subscript', symbol: 'xₙ', latex: '$x_{n}$', title: 'Subscript' },
  { id: 'sqrt', label: 'Root', symbol: '√x', latex: '$\\sqrt{x}$', title: 'Square root' },
  { id: 'int', label: 'Integral', symbol: '∫', latex: '$\\int_{a}^{b} f(x)\\,dx$', title: 'Definite integral' },
  { id: 'sum', label: 'Sum', symbol: 'Σ', latex: '$\\sum_{i=1}^{n} x_{i}$', title: 'Summation' },
  { id: 'lim', label: 'Limit', symbol: 'lim', latex: '$\\lim_{x \\to 0}$', title: 'Limit' },
  { id: 'pi', label: 'Pi', symbol: 'π', latex: '$\\pi$', title: 'Pi' },
  { id: 'theta', label: 'Theta', symbol: 'θ', latex: '$\\theta$', title: 'Theta' },
  { id: 'delta', label: 'Delta', symbol: 'Δ', latex: '$\\Delta$', title: 'Delta / Change' },
  { id: 'pm', label: 'Plus/Minus', symbol: '±', latex: '$\\pm$', title: 'Plus or minus' },
  { id: 'leq', label: '≤', symbol: '≤', latex: '$\\leq$', title: 'Less than or equal' },
  { id: 'geq', label: '≥', symbol: '≥', latex: '$\\geq$', title: 'Greater than or equal' },
  { id: 'neq', label: '≠', symbol: '≠', latex: '$\\neq$', title: 'Not equal' },
  { id: 'arrow', label: 'Arrow', symbol: '→', latex: '$\\rightarrow$', title: 'Reaction / Implies arrow' },
  { id: 'vec', label: 'Vector', symbol: 'v⃗', latex: '$\\vec{v}$', title: 'Vector' },
  { id: 'forall', label: 'For all', symbol: '∀', latex: '$\\forall$', title: 'For all' },
  { id: 'exists', label: 'Exists', symbol: '∃', latex: '$\\exists$', title: 'There exists' },
  { id: 'implies', label: 'Implies', symbol: '⇒', latex: '$\\implies$', title: 'Implies' },
  { id: 'iff', label: 'Iff', symbol: '⇔', latex: '$\\iff$', title: 'If and only if' },
  { id: 'in', label: 'In set', symbol: '∈', latex: '$\\in$', title: 'Element of' },
  { id: 'block', label: 'Display Block', symbol: '$$…$$', latex: '$$\\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}$$', title: 'Centered display equation' },
];

export const SPECIAL_CHAR_GROUPS: Array<{
  title: string;
  items: Array<{ symbol: string; latex: string; label: string }>;
}> = [
  {
    title: 'Logic & Proof',
    items: [
      { symbol: '∀', latex: '$\\forall$', label: 'For all' },
      { symbol: '∃', latex: '$\\exists$', label: 'There exists' },
      { symbol: '⇒', latex: '$\\implies$', label: 'Implies' },
      { symbol: '⇔', latex: '$\\iff$', label: 'If and only if' },
      { symbol: '¬', latex: '$\\neg$', label: 'Logical NOT' },
      { symbol: '∧', latex: '$\\land$', label: 'Logical AND' },
      { symbol: '∨', latex: '$\\lor$', label: 'Logical OR' },
      { symbol: '∴', latex: '$\\therefore$', label: 'Therefore' },
      { symbol: '∎', latex: '$\\blacksquare$', label: 'Q.E.D.' },
    ],
  },
  {
    title: 'Sets & Calculus',
    items: [
      { symbol: '∈', latex: '$\\in$', label: 'Element of' },
      { symbol: '∉', latex: '$\\notin$', label: 'Not element of' },
      { symbol: '⊂', latex: '$\\subset$', label: 'Subset' },
      { symbol: '∪', latex: '$\\cup$', label: 'Union' },
      { symbol: '∩', latex: '$\\cap$', label: 'Intersection' },
      { symbol: 'ℝ', latex: '$\\mathbb{R}$', label: 'Real numbers' },
      { symbol: 'ℕ', latex: '$\\mathbb{N}$', label: 'Natural numbers' },
      { symbol: '∞', latex: '$\\infty$', label: 'Infinity' },
      { symbol: '∂', latex: '$\\partial$', label: 'Partial derivative' },
    ],
  },
  {
    title: 'Greek & Science',
    items: [
      { symbol: 'α', latex: '$\\alpha$', label: 'Alpha' },
      { symbol: 'β', latex: '$\\beta$', label: 'Beta' },
      { symbol: 'γ', latex: '$\\gamma$', label: 'Gamma' },
      { symbol: 'λ', latex: '$\\lambda$', label: 'Lambda' },
      { symbol: 'μ', latex: '$\\mu$', label: 'Mu / Micro' },
      { symbol: 'σ', latex: '$\\sigma$', label: 'Sigma' },
      { symbol: 'Ω', latex: '$\\Omega$', label: 'Ohm' },
      { symbol: '°C', latex: '$^\\circ\\text{C}$', label: 'Degrees Celsius' },
      { symbol: '⇌', latex: '$\\rightleftharpoons$', label: 'Equilibrium' },
    ],
  },
];

export const MARKDOWN_TABLE_TEMPLATES: Array<{
  id: string;
  label: string;
  size: string;
  description: string;
  markdown: string;
}> = [
  {
    id: 'grid-2x2',
    label: '2×2 Grid',
    size: '2×2',
    description: 'Compact two-column grid with headers',
    markdown:
      '\n| Column 1 | Column 2 |\n|---|---|\n| | |\n| | |\n',
  },
  {
    id: 'grid-3x3',
    label: '3×3 with Headers',
    size: '3×3',
    description: 'Balanced three-column table with 3 rows',
    markdown:
      '\n| Header 1 | Header 2 | Header 3 |\n|---|---|---|\n| | | |\n| | | |\n| | | |\n',
  },
  {
    id: 'data',
    label: 'Data / Math Table',
    size: '3×3',
    description: 'Values, formula evaluation & rate of change',
    markdown:
      '\n| $x$ | $f(x) = x^2 + 1$ | Rate of change |\n|---|:---:|---|\n| $-1$ | $2$ | Decreasing |\n| $0$ | $1$ | Turning point |\n| $2$ | $5$ | Increasing |\n',
  },
  {
    id: 'compare',
    label: 'Comparison Table',
    size: '2×3',
    description: 'Side-by-side concept analysis matrix',
    markdown:
      '\n| Criterion | Concept A | Concept B |\n|---|---|---|\n| Mechanism | Point 1 | Point 1 |\n| Evidence | Source quote | Source quote |\n',
  },
  {
    id: 'lab-trials',
    label: 'Lab Trials Table',
    size: '3×4',
    description: 'Repeated experimental measurements & mean',
    markdown:
      '\n| Independent | Trial 1 | Trial 2 | Mean |\n|---|:---:|:---:|:---:|\n| | | | |\n| | | | |\n| | | | |\n',
  },
  {
    id: 'rubric',
    label: 'Step Markscheme Table',
    size: '2×3',
    description: 'Value points, formulas & mark allocation',
    markdown:
      '\n| Step / Value Point | Formula / Evidence | Marks |\n|---|---|---:|\n| State rule | $E = mc^2$ | 1 |\n| Substitute & unit | Accurate working with S.I. unit | 2 |\n',
  },
];

export const PROOF_JUSTIFICATIONS = [
  'Given',
  'Definition',
  'Algebraic simplification',
  'Substitution',
  'Chain / Product rule',
  'Triangle / Inequality property',
  'Base case (n = 1)',
  'Inductive hypothesis',
  'Inductive step',
  'Contradiction reached',
  'Therefore (Q.E.D.)',
] as const;

