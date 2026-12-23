/**
 * Heavy markdown + KaTeX renderer, loaded on demand by MathText.
 * Keeping this in its own module removes KaTeX and the remark/rehype pipeline
 * from the initial mobile entry chunk.
 */

import React from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import { sanitizeMathAndCurrency } from '../lib/mathSanitizer';

export function MathTextRenderer({
  text,
  className = '',
  as = 'span',
}: {
  text: unknown;
  className?: string;
  as?: 'span' | 'div' | 'p';
}) {
  const raw = sanitizeMathAndCurrency(text == null ? '' : String(text));

  const content = (
    <ReactMarkdown
      remarkPlugins={[remarkGfm, remarkMath]}
      rehypePlugins={[rehypeKatex]}
      components={{
        ...(as === 'span'
          ? {
              p: ({ children }) => <span className="math-inline-p">{children}</span>,
            }
          : {}),
        table: ({ node, ...props }) => (
          <div className="math-table-scroll">
            <table className="math-markdown-table" {...props} />
          </div>
        ),
      }}
    >
      {raw}
    </ReactMarkdown>
  );

  if (as === 'p') return <div className={className ? `math-text-p ${className}` : 'math-text-p'}>{content}</div>;
  if (as === 'div') return <div className={className || undefined}>{content}</div>;
  return <span className={className || undefined}>{content}</span>;
}
