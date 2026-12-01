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
  { id: 'block', label: 'Display Block', symbol: '$$…$$', latex: '$$\\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}$$', title: 'Centered display equation' },
];
