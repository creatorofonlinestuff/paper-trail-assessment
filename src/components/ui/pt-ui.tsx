import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, Search, X } from 'lucide-react';

export function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(' ');
}

/* ---------------- Badge ---------------- */

export type BadgeTone = 'neutral' | 'accent' | 'success' | 'warning' | 'danger' | 'info' | 'outline';

export function Badge({
  children,
  tone = 'neutral',
  className,
  title,
}: {
  children: React.ReactNode;
  tone?: BadgeTone;
  className?: string;
  title?: string;
}) {
  return (
    <span className={cx('pt-badge', `pt-badge-${tone}`, className)} title={title}>
      {children}
    </span>
  );
}

/* ---------------- Progress ---------------- */

export function Progress({
  value,
  tone = 'accent',
  label,
  className,
}: {
  value: number;
  tone?: 'accent' | 'success' | 'warning' | 'danger';
  label?: string;
  className?: string;
}) {
  const clamped = Math.max(0, Math.min(100, Math.round(Number(value) || 0)));
  return (
    <div
      className={cx('pt-progress', `pt-progress-${tone}`, className)}
      role="progressbar"
      aria-valuenow={clamped}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-label={label}
    >
      <span className="pt-progress-fill" style={{ width: `${clamped}%` }} />
    </div>
  );
}

/* ---------------- Tabs ---------------- */

export interface TabItem<T extends string = string> {
  id: T;
  label: React.ReactNode;
  count?: number;
}

export function Tabs<T extends string>({
  items,
  value,
  onChange,
  ariaLabel,
  className,
}: {
  items: Array<TabItem<T>>;
  value: T;
  onChange: (id: T) => void;
  ariaLabel: string;
  className?: string;
}) {
  return (
    <div className={cx('pt-tabs', className)} role="tablist" aria-label={ariaLabel}>
      {items.map((item) => (
        <button
          key={item.id}
          type="button"
          role="tab"
          aria-selected={value === item.id}
          className={cx('pt-tab', value === item.id && 'is-active')}
          onClick={() => onChange(item.id)}
        >
          {item.label}
          {typeof item.count === 'number' && <span className="pt-tab-count">{item.count}</span>}
        </button>
      ))}
    </div>
  );
}

/* ---------------- Popover ---------------- */

export function Popover({
  trigger,
  children,
  align = 'start',
  className,
  ariaLabel,
}: {
  trigger: React.ReactNode;
  children: React.ReactNode;
  align?: 'start' | 'end';
  className?: string;
  ariaLabel?: string;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const panelId = useId();

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div className="pt-popover-root" ref={rootRef}>
      <span
        className="pt-popover-trigger"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        aria-controls={panelId}
      >
        {trigger}
      </span>
      {open && (
        <div
          id={panelId}
          role="dialog"
          aria-label={ariaLabel}
          className={cx('pt-popover-content', align === 'end' && 'is-end', className)}
        >
          {children}
        </div>
      )}
    </div>
  );
}

/* ---------------- Dialog / Sheet ---------------- */

function useDismiss(open: boolean, onClose: () => void) {
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, onClose]);
}

export function Dialog({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  size = 'md',
}: {
  open: boolean;
  onClose: () => void;
  title: React.ReactNode;
  description?: React.ReactNode;
  children: React.ReactNode;
  footer?: React.ReactNode;
  size?: 'sm' | 'md' | 'lg';
}) {
  useDismiss(open, onClose);
  if (!open || typeof document === 'undefined') return null;
  const titleId = `pt-dialog-title-${size}`;
  return createPortal(
    <div className="pt-overlay" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <div className={cx('pt-dialog', `pt-dialog-${size}`)} role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <header className="pt-dialog-head">
          <div>
            <h3 id={titleId}>{title}</h3>
            {description && <p>{description}</p>}
          </div>
          <button type="button" className="pt-icon-btn" aria-label="Close dialog" onClick={onClose}>
            <X size={16} />
          </button>
        </header>
        <div className="pt-dialog-body">{children}</div>
        {footer && <footer className="pt-dialog-foot">{footer}</footer>}
      </div>
    </div>,
    document.body,
  );
}

export function Sheet({
  open,
  onClose,
  title,
  children,
  footer,
  side = 'right',
}: {
  open: boolean;
  onClose: () => void;
  title: React.ReactNode;
  children: React.ReactNode;
  footer?: React.ReactNode;
  side?: 'right' | 'left';
}) {
  useDismiss(open, onClose);
  if (!open || typeof document === 'undefined') return null;
  return createPortal(
    <div className="pt-overlay" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <aside className={cx('pt-sheet', side === 'left' && 'is-left')} role="dialog" aria-modal="true" aria-label={typeof title === 'string' ? title : 'Panel'}>
        <header className="pt-dialog-head">
          <h3>{title}</h3>
          <button type="button" className="pt-icon-btn" aria-label="Close panel" onClick={onClose}>
            <X size={16} />
          </button>
        </header>
        <div className="pt-sheet-body">{children}</div>
        {footer && <footer className="pt-dialog-foot">{footer}</footer>}
      </aside>
    </div>,
    document.body,
  );
}

/* ---------------- Table ---------------- */

export function Table({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <div className={cx('pt-table-wrap', className)}>
      <table className="pt-table">{children}</table>
    </div>
  );
}
export function THead({ children }: { children: React.ReactNode }) {
  return <thead>{children}</thead>;
}
export function TBody({ children }: { children: React.ReactNode }) {
  return <tbody>{children}</tbody>;
}
export function TR({ children, className }: { children: React.ReactNode; className?: string }) {
  return <tr className={className}>{children}</tr>;
}
export function TH({ children }: { children: React.ReactNode }) {
  return <th scope="col">{children}</th>;
}
export function TD({ children, className }: { children: React.ReactNode; className?: string }) {
  return <td className={className}>{children}</td>;
}

/* ---------------- Command ---------------- */

export interface CommandItem {
  id: string;
  label: string;
  hint?: string;
  keywords?: string;
}

export function Command({
  items,
  onSelect,
  placeholder = 'Search…',
  emptyText = 'Nothing matches.',
  ariaLabel = 'Search options',
  autoFocus = false,
}: {
  items: CommandItem[];
  onSelect: (id: string) => void;
  placeholder?: string;
  emptyText?: string;
  ariaLabel?: string;
  autoFocus?: boolean;
}) {
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return items;
    return items.filter((item) =>
      `${item.label} ${item.hint || ''} ${item.keywords || ''}`.toLowerCase().includes(needle),
    );
  }, [items, query]);

  useEffect(() => {
    if (active >= filtered.length) setActive(0);
  }, [active, filtered.length]);

  return (
    <div className="pt-command">
      <div className="pt-command-search">
        <Search size={14} aria-hidden="true" />
        <input
          value={query}
          autoFocus={autoFocus}
          aria-label={ariaLabel}
          placeholder={placeholder}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'ArrowDown') {
              event.preventDefault();
              setActive((value) => (filtered.length ? (value + 1) % filtered.length : 0));
            } else if (event.key === 'ArrowUp') {
              event.preventDefault();
              setActive((value) => (filtered.length ? (value - 1 + filtered.length) % filtered.length : 0));
            } else if (event.key === 'Enter' && filtered[active]) {
              event.preventDefault();
              onSelect(filtered[active].id);
            }
          }}
        />
      </div>
      <ul className="pt-command-list" role="listbox" aria-label={ariaLabel}>
        {filtered.length === 0 && <li className="pt-command-empty">{emptyText}</li>}
        {filtered.map((item, index) => (
          <li key={item.id} role="option" aria-selected={index === active}>
            <button
              type="button"
              className={cx('pt-command-item', index === active && 'is-active')}
              onMouseEnter={() => setActive(index)}
              onClick={() => onSelect(item.id)}
            >
              <span>
                <strong>{item.label}</strong>
                {item.hint && <small>{item.hint}</small>}
              </span>
              {index === active && <Check size={13} aria-hidden="true" />}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/* ---------------- Small shared bits ---------------- */

export function StatTile({
  label,
  value,
  hint,
  tone = 'neutral',
}: {
  label: string;
  value: React.ReactNode;
  hint?: React.ReactNode;
  tone?: 'neutral' | 'accent' | 'success' | 'warning' | 'danger';
}) {
  return (
    <div className={cx('pt-stat-tile', `is-${tone}`)}>
      <span>{label}</span>
      <strong>{value}</strong>
      {hint && <small>{hint}</small>}
    </div>
  );
}

export function Disclosure({
  summary,
  children,
  defaultOpen = false,
}: {
  summary: React.ReactNode;
  children: React.ReactNode;
  defaultOpen?: boolean;
}) {
  return (
    <details className="pt-disclosure" open={defaultOpen || undefined}>
      <summary>
        {summary} <ChevronDown size={13} aria-hidden="true" />
      </summary>
      <div className="pt-disclosure-body">{children}</div>
    </details>
  );
}
