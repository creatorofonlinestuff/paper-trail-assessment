import React, { useMemo, useState } from 'react';
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Columns3,
  Plus,
  Rows3,
  Table2,
  Trash2,
} from 'lucide-react';
import { hasMathNotation } from '../lib/mathFormat';
import {
  createEmptyTableBlock,
  parseRichContentBlocks,
  serializeRichContentBlocks,
  type RichContentBlock,
  type TableAlign,
  type TableContentBlock,
} from '../lib/richTableBlocks';
import { MathText } from './MathText';

function InlineEditableCell({
  value,
  isHeader = false,
  align = 'left',
  disabled = false,
  placeholder,
  ariaLabel,
  onChange,
}: {
  value: string;
  isHeader?: boolean;
  align?: TableAlign;
  disabled?: boolean;
  placeholder?: string;
  ariaLabel: string;
  onChange: (next: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const containsMath = hasMathNotation(value);

  if (!editing && containsMath) {
    return (
      <button
        type="button"
        disabled={disabled}
        className={`wy-cell-math-display align-${align} ${isHeader ? 'is-header' : ''}`}
        onClick={() => !disabled && setEditing(true)}
        title="Click to edit cell formula"
        aria-label={ariaLabel}
      >
        <MathText text={value} as="span" />
      </button>
    );
  }

  return (
    <input
      type="text"
      className={`wy-cell-input align-${align} ${isHeader ? 'is-header' : ''}`}
      value={value}
      disabled={disabled}
      placeholder={placeholder}
      aria-label={ariaLabel}
      onFocus={() => setEditing(true)}
      onBlur={() => setEditing(false)}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}

/**
 * Inline WYSIWYG Rich Content Editor.
 * Renders real, directly-editable, properly formatted HTML tables right inside
 * the writing flow from the very start — no raw pipe syntax (`|---|---|`) and
 * no separate duplicated table preview panel.
 */
export function RichContentEditor({
  value,
  onChange,
  placeholder = 'Write text here…',
  rows = 3,
  disabled = false,
  compact = false,
  showInsertTableChip = false,
  ariaLabel,
}: {
  value: string;
  onChange: (next: string) => void;
  placeholder?: string;
  rows?: number;
  disabled?: boolean;
  compact?: boolean;
  showInsertTableChip?: boolean;
  ariaLabel?: string;
}) {
  const blocks = useMemo(() => parseRichContentBlocks(value || ''), [value]);

  const commitBlocks = (nextBlocks: RichContentBlock[]) => {
    onChange(serializeRichContentBlocks(nextBlocks));
  };

  const updateTextBlock = (blockIndex: number, nextContent: string) => {
    const next = blocks.map((b, idx) =>
      idx === blockIndex && b.type === 'text' ? { ...b, content: nextContent } : b,
    );
    commitBlocks(next);
  };

  const updateTableBlock = (
    blockIndex: number,
    updater: (table: TableContentBlock) => TableContentBlock,
  ) => {
    const next = blocks.map((b, idx) =>
      idx === blockIndex && b.type === 'table' ? updater(b) : b,
    );
    commitBlocks(next);
  };

  const removeTableBlock = (blockIndex: number) => {
    const next = blocks.filter((_, idx) => idx !== blockIndex);
    commitBlocks(next);
  };

  const insertTableAfter = (blockIndex: number, r = 2, c = 3) => {
    const next = [...blocks];
    next.splice(blockIndex + 1, 0, createEmptyTableBlock(r, c));
    commitBlocks(next);
  };

  const cycleAlign = (current: TableAlign): TableAlign => {
    if (current === 'left') return 'center';
    if (current === 'center') return 'right';
    return 'left';
  };

  const hasAnyTable = blocks.some((b) => b.type === 'table');

  return (
    <div
      className={
        'wy-editor ' +
        (hasAnyTable ? 'has-table ' : '') +
        (compact ? 'is-compact ' : '') +
        (disabled ? 'is-disabled' : '')
      }
    >
      {blocks.map((block, bIdx) => {
        if (block.type === 'text') {
          const isTrailingAfterTable =
            hasAnyTable && bIdx === blocks.length - 1 && !block.content.trim();
          const computedRows = hasAnyTable
            ? isTrailingAfterTable
              ? 1
              : Math.max(2, Math.min(8, block.content.split('\n').length + 0))
            : rows;
          const proseHasMath = hasMathNotation(block.content);

          return (
            <div key={block.id} className="wy-text-block">
              <textarea
                className="wy-textarea"
                rows={computedRows}
                value={block.content}
                disabled={disabled}
                aria-label={ariaLabel || (bIdx === 0 ? 'Content text' : `Text paragraph ${bIdx + 1}`)}
                placeholder={
                  isTrailingAfterTable
                    ? 'Continue writing below the table…'
                    : bIdx === 0
                      ? placeholder
                      : 'Add text between tables…'
                }
                onChange={(e) => updateTextBlock(bIdx, e.target.value)}
              />
              {proseHasMath && (
                <div className="wy-inline-math-strip">
                  <span className="wy-inline-math-tag">Math</span>
                  <MathText text={block.content} as="div" />
                </div>
              )}
            </div>
          );
        }

        // Inline directly-editable formatted HTML table
        const colCount = block.headers.length;
        return (
          <div key={block.id} className="wy-table-card" role="region" aria-label="Formatted inline table">
            {!disabled && (
              <div className="wy-table-bar">
                <span className="wy-table-meta">
                  <Table2 size={13} />
                  <span>
                    Table · {block.rows.length}×{colCount}
                  </span>
                </span>
                <div className="wy-table-actions">
                  <button
                    type="button"
                    className="wy-table-btn"
                    title="Add row"
                    onClick={() =>
                      updateTableBlock(bIdx, (t) => ({
                        ...t,
                        rows: [...t.rows, Array.from({ length: t.headers.length }, () => '')],
                      }))
                    }
                  >
                    <Rows3 size={12} /> <Plus size={10} /> Row
                  </button>
                  <button
                    type="button"
                    className="wy-table-btn"
                    title="Add column"
                    disabled={colCount >= 10}
                    onClick={() =>
                      updateTableBlock(bIdx, (t) => ({
                        ...t,
                        headers: [...t.headers, `Column ${t.headers.length + 1}`],
                        alignments: [...t.alignments, 'left'],
                        rows: t.rows.map((r) => [...r, '']),
                      }))
                    }
                  >
                    <Columns3 size={12} /> <Plus size={10} /> Col
                  </button>
                  <button
                    type="button"
                    className="wy-table-btn is-danger"
                    title="Remove this table"
                    aria-label="Remove table"
                    onClick={() => removeTableBlock(bIdx)}
                  >
                    <Trash2 size={12} /> Remove
                  </button>
                </div>
              </div>
            )}

            <div className="wy-table-scroll">
              <table className="wy-table">
                <thead>
                  <tr>
                    {block.headers.map((header, ci) => {
                      const align = block.alignments[ci] || 'left';
                      return (
                        <th key={`h-${ci}`} className={`align-${align}`}>
                          <div className="wy-th-inner">
                            <InlineEditableCell
                              isHeader
                              value={header}
                              align={align}
                              disabled={disabled}
                              placeholder={`Column ${ci + 1}`}
                              ariaLabel={`Column ${ci + 1} header`}
                              onChange={(nextVal) =>
                                updateTableBlock(bIdx, (t) => ({
                                  ...t,
                                  headers: t.headers.map((h, i) => (i === ci ? nextVal : h)),
                                }))
                              }
                            />
                            {!disabled && (
                              <div className="wy-col-controls">
                                <button
                                  type="button"
                                  className="wy-tiny-icon"
                                  title={`Align column (currently ${align})`}
                                  aria-label={`Align column ${ci + 1}`}
                                  onClick={() =>
                                    updateTableBlock(bIdx, (t) => ({
                                      ...t,
                                      alignments: t.alignments.map((a, i) =>
                                        i === ci ? cycleAlign(a) : a,
                                      ),
                                    }))
                                  }
                                >
                                  {align === 'center' ? (
                                    <AlignCenter size={11} />
                                  ) : align === 'right' ? (
                                    <AlignRight size={11} />
                                  ) : (
                                    <AlignLeft size={11} />
                                  )}
                                </button>
                                {colCount > 2 && (
                                  <button
                                    type="button"
                                    className="wy-tiny-icon is-danger"
                                    title="Delete column"
                                    aria-label={`Delete column ${ci + 1}`}
                                    onClick={() =>
                                      updateTableBlock(bIdx, (t) => ({
                                        ...t,
                                        headers: t.headers.filter((_, i) => i !== ci),
                                        alignments: t.alignments.filter((_, i) => i !== ci),
                                        rows: t.rows.map((r) => r.filter((_, i) => i !== ci)),
                                      }))
                                    }
                                  >
                                    ×
                                  </button>
                                )}
                              </div>
                            )}
                          </div>
                        </th>
                      );
                    })}
                    {!disabled && <th className="wy-row-action-col" aria-label="Row actions" />}
                  </tr>
                </thead>
                <tbody>
                  {block.rows.map((row, ri) => (
                    <tr key={`r-${ri}`}>
                      {row.map((cell, ci) => (
                        <td key={`c-${ri}-${ci}`} className={`align-${block.alignments[ci] || 'left'}`}>
                          <InlineEditableCell
                            value={cell}
                            align={block.alignments[ci] || 'left'}
                            disabled={disabled}
                            placeholder="—"
                            ariaLabel={`Row ${ri + 1} column ${ci + 1}`}
                            onChange={(nextVal) =>
                              updateTableBlock(bIdx, (t) => ({
                                ...t,
                                rows: t.rows.map((r, rIdx) =>
                                  rIdx === ri ? r.map((v, cIdx) => (cIdx === ci ? nextVal : v)) : r,
                                ),
                              }))
                            }
                          />
                        </td>
                      ))}
                      {!disabled && (
                        <td className="wy-row-action-col">
                          {block.rows.length > 1 && (
                            <button
                              type="button"
                              className="wy-tiny-icon is-danger"
                              title="Delete row"
                              aria-label={`Delete row ${ri + 1}`}
                              onClick={() =>
                                updateTableBlock(bIdx, (t) => ({
                                  ...t,
                                  rows: t.rows.filter((_, rIdx) => rIdx !== ri),
                                }))
                              }
                            >
                              ×
                            </button>
                          )}
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        );
      })}

      {!disabled && showInsertTableChip && (
        <div className="wy-editor-foot">
          <button
            type="button"
            className="wy-insert-chip"
            onClick={() => insertTableAfter(Math.max(0, blocks.length - 1), 2, 3)}
          >
            <Table2 size={12} /> Insert formatted table
          </button>
          <span className="wy-foot-hint">Type $LaTeX$ in any cell for inline equations</span>
        </div>
      )}
    </div>
  );
}
