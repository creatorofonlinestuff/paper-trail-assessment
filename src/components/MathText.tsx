import React, { useEffect, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import { Calculator, Check, ChevronDown, Plus, Table2, X } from 'lucide-react';
import { MARKDOWN_TABLE_TEMPLATES } from '../lib/mathFormat';
import { sanitizeMathAndCurrency } from '../lib/mathSanitizer';

export function MathText({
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

export function MathFormatter({ content, className = '' }: { content: string; className?: string }) {
  return <MathText text={content} className={className} as="div" />;
}

type MathCategoryKey = 'core' | 'calculus' | 'greek' | 'science';

const MATH_GROUPS: Record<
  MathCategoryKey,
  { label: string; items: Array<{ id: string; symbol: string; latex: string; title: string }> }
> = {
  core: {
    label: 'Core',
    items: [
      { id: 'frac', symbol: 'a/b', latex: '$\\frac{a}{b}$', title: 'Fraction' },
      { id: 'pow', symbol: 'x²', latex: '$x^{2}$', title: 'Power / Exponent' },
      { id: 'sub', symbol: 'xₙ', latex: '$x_{n}$', title: 'Subscript' },
      { id: 'sqrt', symbol: '√x', latex: '$\\sqrt{x}$', title: 'Square root' },
      { id: 'pm', symbol: '±', latex: '$\\pm$', title: 'Plus or minus' },
      { id: 'times', symbol: '×', latex: '$\\times$', title: 'Multiply' },
      { id: 'leq', symbol: '≤', latex: '$\\leq$', title: 'Less than or equal' },
      { id: 'geq', symbol: '≥', latex: '$\\geq$', title: 'Greater than or equal' },
      { id: 'neq', symbol: '≠', latex: '$\\neq$', title: 'Not equal' },
      { id: 'approx', symbol: '≈', latex: '$\\approx$', title: 'Approximately equal' },
      { id: 'block', symbol: '$$…$$', latex: '\n$$\n\\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}\n$$\n', title: 'Centered display equation' },
    ],
  },
  calculus: {
    label: 'Calculus',
    items: [
      { id: 'deriv', symbol: 'd/dx', latex: '$\\frac{dy}{dx}$', title: 'Derivative dy/dx' },
      { id: 'pderiv', symbol: '∂/∂x', latex: '$\\frac{\\partial f}{\\partial x}$', title: 'Partial derivative' },
      { id: 'int', symbol: '∫', latex: '$\\int_{a}^{b} f(x)\\,dx$', title: 'Definite integral' },
      { id: 'lim', symbol: 'lim', latex: '$\\lim_{x \\to 0}$', title: 'Limit' },
      { id: 'sum', symbol: 'Σ', latex: '$\\sum_{i=1}^{n} x_{i}$', title: 'Summation' },
      { id: 'infty', symbol: '∞', latex: '$\\infty$', title: 'Infinity' },
      { id: 'vec', symbol: 'v⃗', latex: '$\\vec{v}$', title: 'Vector' },
      { id: 'matrix', symbol: '[2×2]', latex: '$$\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix}$$', title: '2x2 Matrix' },
    ],
  },
  greek: {
    label: 'Greek & Logic',
    items: [
      { id: 'pi', symbol: 'π', latex: '$\\pi$', title: 'Pi' },
      { id: 'theta', symbol: 'θ', latex: '$\\theta$', title: 'Theta' },
      { id: 'delta', symbol: 'Δ', latex: '$\\Delta$', title: 'Delta / Change' },
      { id: 'alpha', symbol: 'α', latex: '$\\alpha$', title: 'Alpha' },
      { id: 'beta', symbol: 'β', latex: '$\\beta$', title: 'Beta' },
      { id: 'lambda', symbol: 'λ', latex: '$\\lambda$', title: 'Lambda' },
      { id: 'sigma', symbol: 'σ', latex: '$\\sigma$', title: 'Sigma' },
      { id: 'forall', symbol: '∀', latex: '$\\forall$', title: 'For all' },
      { id: 'exists', symbol: '∃', latex: '$\\exists$', title: 'There exists' },
      { id: 'implies', symbol: '⇒', latex: '$\\implies$', title: 'Implies' },
      { id: 'iff', symbol: '⇔', latex: '$\\iff$', title: 'If and only if' },
      { id: 'in', symbol: '∈', latex: '$\\in$', title: 'Element of' },
      { id: 'therefore', symbol: '∴', latex: '$\\therefore$', title: 'Therefore' },
    ],
  },
  science: {
    label: 'Science',
    items: [
      { id: 'arrow', symbol: '→', latex: '$\\rightarrow$', title: 'Reaction arrow' },
      { id: 'eqarrow', symbol: '⇌', latex: '$\\rightleftharpoons$', title: 'Equilibrium arrow' },
      { id: 'degc', symbol: '°C', latex: '$^\\circ\\text{C}$', title: 'Degrees Celsius' },
      { id: 'ohm', symbol: 'Ω', latex: '$\\Omega$', title: 'Ohm' },
      { id: 'micro', symbol: 'μ', latex: '$\\mu$', title: 'Micro / Mu' },
      { id: 'sci', symbol: '×10ⁿ', latex: '$\\times 10^{n}$', title: 'Scientific notation' },
      { id: 'mol', symbol: 'mol dm⁻³', latex: '$\\text{mol}\\,\\text{dm}^{-3}$', title: 'Molar concentration unit' },
      { id: 'ms2', symbol: 'm s⁻²', latex: '$\\text{m}\\,\\text{s}^{-2}$', title: 'Acceleration unit' },
    ],
  },
};

function buildMarkdownTable(headers: string[], rows: string[][]): string {
  const cleanCell = (v: string) => v.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ').trim() || ' ';
  const headLine = `| ${headers.map(cleanCell).join(' | ')} |`;
  const sepLine = `| ${headers.map(() => '---').join(' | ')} |`;
  const bodyLines = rows.map((r) => `| ${r.map(cleanCell).join(' | ')} |`);
  return `\n${headLine}\n${sepLine}\n${bodyLines.join('\n')}\n`;
}

export function MathToolbar({
  onInsert,
  compact = false,
  label = 'Math & Tables',
}: {
  onInsert: (snippet: string) => void;
  compact?: boolean;
  label?: string;
}) {
  const [activeTab, setActiveTab] = useState<MathCategoryKey>('core');
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const [tableOpen, setTableOpen] = useState(false);
  const [composerOpen, setComposerOpen] = useState(false);
  const templatesRef = useRef<HTMLDivElement | null>(null);
  const [composerExpr, setComposerExpr] = useState('\\frac{dy}{dx} = ');
  const [composerDisplay, setComposerDisplay] = useState(false);

  useEffect(() => {
    if (!templatesOpen) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (templatesRef.current && !templatesRef.current.contains(e.target as Node)) {
        setTemplatesOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setTemplatesOpen(false);
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [templatesOpen]);

  const [cols, setCols] = useState(3);
  const [rowsCount, setRowsCount] = useState(2);
  const [headers, setHeaders] = useState<string[]>(['Column 1', 'Column 2', 'Column 3']);
  const [grid, setGrid] = useState<string[][]>([
    ['', '', ''],
    ['', '', ''],
  ]);

  const resizeTable = (nextRows: number, nextCols: number) => {
    const r = Math.max(1, Math.min(8, nextRows));
    const c = Math.max(2, Math.min(6, nextCols));
    setRowsCount(r);
    setCols(c);
    setHeaders((prev) =>
      Array.from({ length: c }, (_, ci) => prev[ci] ?? `Column ${ci + 1}`),
    );
    setGrid((prev) =>
      Array.from({ length: r }, (_, ri) =>
        Array.from({ length: c }, (_, ci) => prev[ri]?.[ci] ?? ''),
      ),
    );
  };

  const currentItems = MATH_GROUPS[activeTab].items;

  return (
    <div
      className={'math-toolbar math-toolbar-v2 ' + (compact ? 'compact' : '')}
      role="toolbar"
      aria-label="Insert math formula or table"
    >
      <div className="math-toolbar-top">
        <div className="math-toolbar-tabs" role="tablist" aria-label={label}>
          {(Object.keys(MATH_GROUPS) as MathCategoryKey[]).map((key) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={activeTab === key}
              className={'math-tab-btn ' + (activeTab === key ? 'is-active' : '')}
              onClick={() => setActiveTab(key)}
            >
              {MATH_GROUPS[key].label}
            </button>
          ))}
        </div>
        <div className="math-toolbar-extras">
          <div className="math-templates-dropdown" ref={templatesRef}>
            <button
              type="button"
              className={'math-extra-btn ' + (templatesOpen ? 'is-active' : '')}
              aria-haspopup="menu"
              aria-expanded={templatesOpen}
              onClick={() => {
                setTemplatesOpen((v) => !v);
                setTableOpen(false);
                setComposerOpen(false);
              }}
              title="Insert a pre-formatted table template"
            >
              <Table2 size={12} /> Table Templates <ChevronDown size={12} />
            </button>
            {templatesOpen && (
              <div className="math-templates-menu" role="menu" aria-label="Table Templates">
                <div className="math-templates-menu-head">Pre-formatted Table Structures</div>
                {MARKDOWN_TABLE_TEMPLATES.map((tpl) => (
                  <button
                    key={tpl.id}
                    type="button"
                    role="menuitem"
                    className="math-template-option"
                    onClick={() => {
                      onInsert(tpl.markdown);
                      setTemplatesOpen(false);
                    }}
                  >
                    <div className="math-template-option-top">
                      <strong>{tpl.label}</strong>
                      <span className="math-template-size tabular-nums">{tpl.size}</span>
                    </div>
                    <span className="math-template-desc">{tpl.description}</span>
                  </button>
                ))}
                <button
                  type="button"
                  role="menuitem"
                  className="math-template-option is-custom"
                  onClick={() => {
                    setTemplatesOpen(false);
                    setTableOpen(true);
                  }}
                >
                  <div className="math-template-option-top">
                    <strong>Custom Table Builder…</strong>
                    <span className="math-template-size">R×C</span>
                  </div>
                  <span className="math-template-desc">Choose exact rows, columns &amp; fill values</span>
                </button>
              </div>
            )}
          </div>
          <button
            type="button"
            className={'math-extra-btn ' + (composerOpen ? 'is-active' : '')}
            onClick={() => {
              setComposerOpen((v) => !v);
              setTableOpen(false);
              setTemplatesOpen(false);
            }}
            title="Live LaTeX equation composer with preview"
          >
            <Calculator size={12} /> Equation
          </button>
          <button
            type="button"
            className={'math-extra-btn ' + (tableOpen ? 'is-active' : '')}
            onClick={() => {
              setTableOpen((v) => !v);
              setComposerOpen(false);
              setTemplatesOpen(false);
            }}
            title="Visual custom table grid builder"
          >
            <Table2 size={12} /> Custom Grid
          </button>
        </div>
      </div>

      <div className="math-toolbar-buttons">
        {currentItems.map((item) => (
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

      {composerOpen && (
        <div className="math-popover-panel">
          <div className="math-popover-head">
            <strong>Live Equation Composer</strong>
            <div className="math-popover-controls">
              <label className="math-inline-check">
                <input
                  type="checkbox"
                  checked={composerDisplay}
                  onChange={(e) => setComposerDisplay(e.target.checked)}
                />
                <span>Centered block</span>
              </label>
              <button
                type="button"
                className="icon-button"
                aria-label="Close equation composer"
                onClick={() => setComposerOpen(false)}
              >
                <X size={13} />
              </button>
            </div>
          </div>
          <div className="math-composer-row">
            <input
              type="text"
              value={composerExpr}
              onChange={(e) => setComposerExpr(e.target.value)}
              placeholder="e.g. \int_0^1 x^2 \, dx = \frac{1}{3}"
              aria-label="LaTeX expression"
            />
            <button
              type="button"
              className="button primary math-insert-commit"
              disabled={!composerExpr.trim()}
              onClick={() => {
                const clean = composerExpr.trim();
                onInsert(composerDisplay ? `\n$$\n${clean}\n$$\n` : `$${clean}$`);
                setComposerOpen(false);
              }}
            >
              <Check size={13} /> Insert
            </button>
          </div>
          {composerExpr.trim() && (
            <div className="math-composer-preview">
              <span className="muted">Preview:</span>
              <MathText
                as="span"
                text={composerDisplay ? `$$${composerExpr.trim()}$$` : `$${composerExpr.trim()}$`}
              />
            </div>
          )}
        </div>
      )}

      {tableOpen && (
        <div className="math-popover-panel">
          <div className="math-popover-head">
            <strong>Visual Table Builder</strong>
            <div className="math-popover-controls">
              <label className="math-dim-control">
                <span>Cols</span>
                <input
                  type="number"
                  min={2}
                  max={6}
                  value={cols}
                  onChange={(e) => resizeTable(rowsCount, Number(e.target.value) || 2)}
                  aria-label="Table columns"
                />
              </label>
              <label className="math-dim-control">
                <span>Rows</span>
                <input
                  type="number"
                  min={1}
                  max={8}
                  value={rowsCount}
                  onChange={(e) => resizeTable(Number(e.target.value) || 1, cols)}
                  aria-label="Table rows"
                />
              </label>
              <button
                type="button"
                className="icon-button"
                aria-label="Close table builder"
                onClick={() => setTableOpen(false)}
              >
                <X size={13} />
              </button>
            </div>
          </div>

          <div className="math-table-presets">
            <span className="muted">Quick preset:</span>
            {MARKDOWN_TABLE_TEMPLATES.map((tpl) => (
              <button
                key={tpl.id}
                type="button"
                className="text-button"
                onClick={() => {
                  onInsert(tpl.markdown);
                  setTableOpen(false);
                }}
              >
                <Plus size={11} /> {tpl.label}
              </button>
            ))}
          </div>

          <div className="math-visual-grid-scroll">
            <table className="math-visual-grid">
              <thead>
                <tr>
                  {headers.map((h, ci) => (
                    <th key={`h-${ci}`}>
                      <input
                        type="text"
                        value={h}
                        onChange={(e) =>
                          setHeaders((prev) => prev.map((v, idx) => (idx === ci ? e.target.value : v)))
                        }
                        placeholder={`Header ${ci + 1}`}
                        aria-label={`Column ${ci + 1} header`}
                      />
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {grid.map((row, ri) => (
                  <tr key={`r-${ri}`}>
                    {row.map((cell, ci) => (
                      <td key={`c-${ri}-${ci}`}>
                        <input
                          type="text"
                          value={cell}
                          onChange={(e) =>
                            setGrid((prev) =>
                              prev.map((r, rIdx) =>
                                rIdx === ri ? r.map((v, cIdx) => (cIdx === ci ? e.target.value : v)) : r,
                              ),
                            )
                          }
                          placeholder="Value or $x$"
                          aria-label={`Row ${ri + 1} column ${ci + 1}`}
                        />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="math-popover-foot">
            <span className="muted">Supports inline $LaTeX$ inside any cell.</span>
            <button
              type="button"
              className="button primary math-insert-commit"
              onClick={() => {
                onInsert(buildMarkdownTable(headers, grid));
                setTableOpen(false);
              }}
            >
              <Check size={13} /> Insert Table
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
