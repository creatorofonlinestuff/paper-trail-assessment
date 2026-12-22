import React, { useState } from 'react';
import { MathText } from './MathText';
import { renderDiagramSvg } from '../lib/diagrams/technicalDiagram';
import type { StimulusBlock, StimulusDocument } from '../lib/stimuli/stimulusDocument';

function StimulusFigure({ src, alt, caption }: { src: string; alt: string; caption?: string }) {
  const [failed, setFailed] = useState(false);
  if (failed) {
    return (
      <div className="stimulus-document-fallback" role="note">
        <strong>Figure unavailable.</strong> {alt}
        {caption ? <span> {caption}</span> : null}
      </div>
    );
  }
  return (
    <figure className="stimulus-document-figure">
      <img src={src} alt={alt} loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed(true)} />
      {caption ? <figcaption>{caption}</figcaption> : null}
    </figure>
  );
}

function StimulusBlockView({ block }: { block: StimulusBlock }) {
  switch (block.type) {
    case 'heading':
      return React.createElement(
        `h${block.level}`,
        { className: `stimulus-document-heading level-${block.level}` },
        block.text,
      );
    case 'paragraph':
      return (
        <div className={`stimulus-document-paragraph${block.lead ? ' is-lead' : ''}`}>
          <MathText as="p" text={block.text} />
        </div>
      );
    case 'quote':
      return (
        <blockquote className="stimulus-document-quote">
          <MathText as="p" text={block.text} />
          {block.attribution ? <cite>— {block.attribution}</cite> : null}
        </blockquote>
      );
    case 'list': {
      const Tag = block.ordered ? 'ol' : 'ul';
      return (
        <Tag className="stimulus-document-list">
          {block.items.map((item, index) => (
            <li key={index}>
              <MathText text={item} />
            </li>
          ))}
        </Tag>
      );
    }
    case 'table':
      return (
        <figure className="stimulus-document-table">
          <div className="stimulus-document-table-scroll">
            <table>
              {block.caption ? <caption>{block.caption}</caption> : null}
              <thead>
                <tr>
                  {block.columns.map((column, index) => (
                    <th key={index} scope="col" style={{ textAlign: block.align[index] }}>
                      {column}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {block.rows.map((row, rowIndex) => (
                  <tr key={rowIndex}>
                    {block.columns.map((_, cellIndex) => (
                      <td key={cellIndex} style={{ textAlign: block.align[cellIndex] }}>
                        {row[cellIndex] ?? ''}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </figure>
      );
    case 'math':
      return block.display ? (
        <div className="stimulus-document-math is-display">
          <MathText text={`$$${block.latex}$$`} />
        </div>
      ) : (
        <span className="stimulus-document-math">
          <MathText text={`$${block.latex}$`} />
        </span>
      );
    case 'code':
      return (
        <figure className="stimulus-document-code">
          {block.caption ? <figcaption>{block.caption}</figcaption> : null}
          <pre>
            <code data-language={block.language}>{block.code}</code>
          </pre>
        </figure>
      );
    case 'diagram': {
      const rendered = renderDiagramSvg(block.spec);
      if (!rendered.ok) {
        return (
          <div className="stimulus-document-fallback" role="note">
            <strong>Diagram unavailable.</strong> {rendered.issues.slice(0, 3).join('; ')}
          </div>
        );
      }
      return (
        <figure className="stimulus-document-diagram">
          <div className="stimulus-document-diagram-canvas" dangerouslySetInnerHTML={{ __html: rendered.svg }} />
          {block.spec.caption || block.spec.title ? (
            <figcaption>{block.spec.caption || block.spec.title}</figcaption>
          ) : null}
        </figure>
      );
    }
    case 'figure':
      return <StimulusFigure src={block.src} alt={block.alt} caption={block.caption} />;
    case 'callout':
      return (
        <aside className={`stimulus-document-callout tone-${block.tone}`}>
          {block.title ? <strong>{block.title}</strong> : null}
          <MathText as="p" text={block.text} />
        </aside>
      );
    case 'source':
      return (
        <p className="stimulus-document-source">
          Source: {block.citation}
          {block.url ? (
            <>
              {' '}
              <a href={block.url} target="_blank" rel="noreferrer">
                Open source ↗
              </a>
            </>
          ) : null}
          {block.retrievedAt ? (
            <span className={`stimulus-source-badge tone-${block.live ? 'live' : 'curated'}`}>
              {block.live ? 'Verified' : 'Curated offline'} · retrieved {block.retrievedAt.slice(0, 10)}
            </span>
          ) : null}
        </p>
      );
    default:
      return null;
  }
}

export function StimulusDocumentView({
  document,
  className = '',
}: {
  document: StimulusDocument;
  className?: string;
}) {
  const meta = [document.subject, document.curriculum, document.kind?.replace(/_/g, ' ')]
    .filter(Boolean)
    .join(' · ');
  const provenance = document.provenance
    ? [document.provenance.author, document.provenance.year, document.provenance.source].filter(Boolean).join(', ')
    : '';
  return (
    <article className={`stimulus-document ${className}`.trim()} aria-label={`Stimulus: ${document.title}`}>
      <header className="stimulus-document-head">
        {meta ? <div className="eyebrow">{meta.toUpperCase()}</div> : null}
        <h2>{document.title}</h2>
        {provenance ? <p className="stimulus-document-provenance">{provenance}</p> : null}
      </header>
      <div className="stimulus-document-body">
        {document.blocks.map((block, index) => (
          <StimulusBlockView key={`${block.type}-${index}`} block={block} />
        ))}
      </div>
      {document.questions.length ? (
        <footer className="stimulus-document-questions">
          <h3>Linked questions</h3>
          <ol>
            {document.questions.map((question, index) => (
              <li key={`${question.label}-${index}`}>
                <div className="stimulus-document-question-head">
                  <strong>{question.label}</strong>
                  {question.commandTerm ? <span className="stimulus-document-command">{question.commandTerm}</span> : null}
                  <span className="mark-badge">{question.marks}</span>
                </div>
                {question.prompt ? <MathText as="p" text={question.prompt} /> : null}
              </li>
            ))}
          </ol>
        </footer>
      ) : null}
    </article>
  );
}
