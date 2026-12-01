import React, { useMemo } from 'react';
import katex from 'katex';
import { MATH_SNIPPETS, tokenizeMathText } from '../lib/mathFormat';

/**
 * Renders mixed plain text and LaTeX math ($...$, $$...$$, \(...\), \[...\])
 * using KaTeX. Prose stays as safe React text; only KaTeX-generated math DOM is
 * inserted via katex.renderToString with trust: false.
 */
function renderFormattedProse(value: string, keyPrefix: string): React.ReactNode {
  const nodes: React.ReactNode[] = [];
  const pattern = /(\*\*[^*\n]+?\*\*|\*[^*\n]+?\*)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let partIdx = 0;

  while ((match = pattern.exec(value)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(<React.Fragment key={`${keyPrefix}-t-${partIdx++}`}>{value.slice(lastIndex, match.index)}</React.Fragment>);
    }
    const token = match[0];
    if (token.startsWith('**') && token.endsWith('**') && token.length > 4) {
      nodes.push(<strong key={`${keyPrefix}-b-${partIdx++}`}>{token.slice(2, -2)}</strong>);
    } else if (token.startsWith('*') && token.endsWith('*') && token.length > 2) {
      nodes.push(<em key={`${keyPrefix}-i-${partIdx++}`}>{token.slice(1, -1)}</em>);
    } else {
      nodes.push(<React.Fragment key={`${keyPrefix}-r-${partIdx++}`}>{token}</React.Fragment>);
    }
    lastIndex = match.index + token.length;
  }

  if (lastIndex < value.length) {
    nodes.push(<React.Fragment key={`${keyPrefix}-end`}>{value.slice(lastIndex)}</React.Fragment>);
  }
  return nodes.length ? nodes : value;
}

export function MathText({
  text,
  className = '',
  as = 'span',
}: {
  text: unknown;
  className?: string;
  as?: 'span' | 'div' | 'p';
}) {
  const raw = text == null ? '' : String(text);
  const tokens = useMemo(() => tokenizeMathText(raw), [raw]);

  const content = tokens.map((tok, idx) => {
    if (tok.type === 'text') {
      return <React.Fragment key={idx}>{renderFormattedProse(tok.value, `m-${idx}`)}</React.Fragment>;
    }
    const isDisplay = tok.type === 'display';
    let html = '';
    try {
      html = katex.renderToString(tok.value, {
        displayMode: isDisplay,
        throwOnError: false,
        strict: false,
        trust: false,
      });
    } catch {
      return <React.Fragment key={idx}>{isDisplay ? `$$${tok.value}$$` : `$${tok.value}$`}</React.Fragment>;
    }
    return (
      <span
        key={idx}
        className={isDisplay ? 'katex-display-wrap' : 'katex-inline-wrap'}
        dangerouslySetInnerHTML={{ __html: html }}
      />
    );
  });

  if (as === 'p') return <p className={className || undefined}>{content}</p>;
  if (as === 'div') return <div className={className || undefined}>{content}</div>;
  return <span className={className || undefined}>{content}</span>;
}

/**
 * Beginner-friendly LaTeX formula bar for teachers and students.
 * Clicking any button inserts clean LaTeX directly into the target field.
 */
export function MathToolbar({
  onInsert,
  compact = false,
  label = 'Quick Math',
}: {
  onInsert: (snippet: string) => void;
  compact?: boolean;
  label?: string;
}) {
  const items = compact ? MATH_SNIPPETS.slice(0, 12) : MATH_SNIPPETS;
  return (
    <div className={'math-toolbar ' + (compact ? 'compact' : '')} role="toolbar" aria-label="Insert math formula">
      <span className="math-toolbar-label">{label}</span>
      <div className="math-toolbar-buttons">
        {items.map((item) => (
          <button
            key={item.id}
            type="button"
            className="math-toolbar-btn"
            title={`${item.title}: inserts ${item.latex}`}
            onClick={() => onInsert(item.latex)}
          >
            {item.symbol}
          </button>
        ))}
      </div>
    </div>
  );
}
