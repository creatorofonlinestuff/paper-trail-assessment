import React from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import { MATH_SNIPPETS } from '../lib/mathFormat';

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

export function MathFormatter({ content, className = '' }: { content: string; className?: string }) {
  return <MathText text={content} className={className} as="div" />;
}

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
