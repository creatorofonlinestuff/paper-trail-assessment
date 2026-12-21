# 06 · pt-ui Design System

> Code-complete blueprint for the single in-house UI kit: every primitive,
> the responsive invariants measured at 1440x900 and 390x844, and the
> accessibility contract each component must keep.

## 1. Purpose & real-world problem solved

A 100k-line product with two UI kits drifts: duplicated buttons, three
shades of the same border, dialogs that trap focus on one page and not
another. `pt-ui` is the one design system, so:

- every page composes the same primitives and CSS variables;
- one responsive rule fixes every drawer, dialog and table at once;
- accessibility (roles, labels, Escape, keyboard) is implemented once and
  inherited everywhere;
- installing shadcn or any external kit is an explicit non-goal.

The primitives are intentionally unstyled logic + class names: all visual
tokens live in `src/styles.css` (`--surface`, `--ink`, `--line`, `--action`,
spacing, radii, shadows).

## 2. Architecture & data flow

```
 page / feature component
        │
        ▼
 pt-ui primitive (React, controlled where it matters)
   ├─ Badge, Progress, StatTile, Disclosure      (pure presentation)
   ├─ Tabs, Command                              (local interaction state)
   ├─ Popover, Dialog, Sheet                     (portal + dismiss logic)
   └─ Table/THead/TBody/TR/TH/TD                  (semantic wrappers)
        │
        ▼
 CSS classes (.pt-*) + design tokens (var(--…))
        │
        ▼
 responsive layout
   ├─ ≥ 641px: sheet 520px, tabs wrap, tables scroll inside their wrapper
   └─ ≤ 640px: sheet 100%, tabs single-line with inner overflow-x
```

No primitive fetches data, reads storage or knows about a domain. State that
matters to the caller is either a prop or lifted (`value`/`onChange`).

## 3. Public TypeScript contracts & accessibility rules

```ts
export function cx(...parts: Array<string | false | null | undefined>): string;

export type BadgeTone = 'neutral' | 'accent' | 'success' | 'warning' | 'danger' | 'info' | 'outline';
export function Badge(props: { children: React.ReactNode; tone?: BadgeTone; className?: string; title?: string }): React.ReactElement;

export function Progress(props: { value: number; tone?: 'accent' | 'success' | 'warning' | 'danger'; label?: string; className?: string }): React.ReactElement;

export interface TabItem<T extends string = string> { id: T; label: React.ReactNode; count?: number; }
export function Tabs<T extends string>(props: { items: Array<TabItem<T>>; value: T; onChange: (id: T) => void; ariaLabel: string; className?: string }): React.ReactElement;

export function Popover(props: { trigger: React.ReactNode; children: React.ReactNode; align?: 'start' | 'end'; className?: string; ariaLabel?: string }): React.ReactElement;

export function Dialog(props: { open: boolean; onClose: () => void; title: React.ReactNode; description?: React.ReactNode; children: React.ReactNode; footer?: React.ReactNode; size?: 'sm' | 'md' | 'lg' }): React.ReactElement | null;

export function Sheet(props: { open: boolean; onClose: () => void; title: React.ReactNode; children: React.ReactNode; footer?: React.ReactNode; side?: 'right' | 'left' }): React.ReactElement | null;

export function Table(props: { children: React.ReactNode; className?: string }): React.ReactElement;
export function THead/TBody/TR/TH/TD(...): React.ReactElement;

export interface CommandItem { id: string; label: string; hint?: string; keywords?: string; }
export function Command(props: { items: CommandItem[]; onSelect: (id: string) => void; placeholder?: string; emptyText?: string; ariaLabel?: string; autoFocus?: boolean }): React.ReactElement;

export function StatTile(props: { label: string; value: React.ReactNode; hint?: React.ReactNode; tone?: 'neutral' | 'accent' | 'success' | 'warning' | 'danger' }): React.ReactElement;

export function Disclosure(props: { summary: React.ReactNode; children: React.ReactNode; defaultOpen?: boolean }): React.ReactElement;
```

**Accessibility rules (non-negotiable)**

1. Tabs: `role="tablist"` + `aria-label`, each tab `role="tab"` with
   `aria-selected`; the active tab is the only one with `.is-active`.
2. Progress: `role="progressbar"`, `aria-valuenow` clamped to 0-100,
   `aria-valuemin=0`, `aria-valuemax=100`, `aria-label` from `label`.
3. Dialog: `role="dialog"`, `aria-modal="true"`, `aria-labelledby` pointing at
   the title; Escape closes; clicking the overlay (not its children) closes;
   the close button has `aria-label="Close dialog"`.
4. Sheet: `role="dialog"`, `aria-modal="true"`, `aria-label` from a string
   title; Escape closes; `aria-label="Close panel"` on the close button.
5. Popover: trigger exposes `aria-expanded` and `aria-controls`; panel is
   `role="dialog"` with `aria-label`; Escape and outside click close it.
6. Command: `role="listbox"` with `aria-label`, options `role="option"` +
   `aria-selected`; ArrowUp/Down move, Enter selects.
7. Tables: every header cell is `<th scope="col">`; the wrapper owns
   horizontal scrolling so the page never does.
8. Never encode meaning in colour alone - Badge/StatTile always carry text.

**Responsive invariants**

| Viewport | Rule | Measured |
|---|---|---|
| 1440x900 | Sheet `min(520px, 100%)`; page `scrollWidth === clientWidth` | sheet 520px, no overflow |
| 390x844 | `@media (max-width: 640px)`: sheet 100%, tabs `overflow-x:auto; flex-wrap:nowrap` | sheet 390px, no page overflow |
| Any | `.pt-table-wrap { overflow-x:auto }` keeps wide tables inside their card | document width unchanged |
| Any | Dialog `max-height: min(86vh, 760px)`, body scrolls | no clipped footer |
| Any | Popover `min-width:260px; max-width:380px` | never wider than the viewport at 390 |

The Playwright check is always the same expression:

```js
() => ({
  docScroll: document.documentElement.scrollWidth,
  docClient: document.documentElement.clientWidth,
  bodyScroll: document.body.scrollWidth,
  bodyClient: document.body.clientWidth,
})
// invariant: docScroll === docClient && bodyScroll === bodyClient
```

## 4. Core reference implementation

```tsx
import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, Search, X } from 'lucide-react';

export function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(' ');
}

/* ---------------- Badge ---------------- */
export type BadgeTone = 'neutral' | 'accent' | 'success' | 'warning' | 'danger' | 'info' | 'outline';

export function Badge({ children, tone = 'neutral', className, title }: {
  children: React.ReactNode; tone?: BadgeTone; className?: string; title?: string;
}) {
  return (
    <span className={cx('pt-badge', `pt-badge-${tone}`, className)} title={title}>
      {children}
    </span>
  );
}

/* ---------------- Progress ---------------- */
export function Progress({ value, tone = 'accent', label, className }: {
  value: number; tone?: 'accent' | 'success' | 'warning' | 'danger'; label?: string; className?: string;
}) {
  const clamped = Math.max(0, Math.min(100, Math.round(Number(value) || 0)));
  return (
    <div className={cx('pt-progress', `pt-progress-${tone}`, className)} role="progressbar"
      aria-valuenow={clamped} aria-valuemin={0} aria-valuemax={100} aria-label={label}>
      <span className="pt-progress-fill" style={{ width: `${clamped}%` }} />
    </div>
  );
}

/* ---------------- Tabs ---------------- */
export interface TabItem<T extends string = string> { id: T; label: React.ReactNode; count?: number; }

export function Tabs<T extends string>({ items, value, onChange, ariaLabel, className }: {
  items: Array<TabItem<T>>; value: T; onChange: (id: T) => void; ariaLabel: string; className?: string;
}) {
  return (
    <div className={cx('pt-tabs', className)} role="tablist" aria-label={ariaLabel}>
      {items.map((item) => (
        <button key={item.id} type="button" role="tab" aria-selected={value === item.id}
          className={cx('pt-tab', value === item.id && 'is-active')} onClick={() => onChange(item.id)}>
          {item.label}
          {typeof item.count === 'number' && <span className="pt-tab-count">{item.count}</span>}
        </button>
      ))}
    </div>
  );
}

/* ---------------- Popover ---------------- */
export function Popover({ trigger, children, align = 'start', className, ariaLabel }: {
  trigger: React.ReactNode; children: React.ReactNode; align?: 'start' | 'end'; className?: string; ariaLabel?: string;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const panelId = useId();
  useEffect(() => {
    if (!open) return;
    const onPointer = (event: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onPointer); document.removeEventListener('keydown', onKey); };
  }, [open]);
  return (
    <div className="pt-popover-root" ref={rootRef}>
      <span className="pt-popover-trigger" onClick={() => setOpen((value) => !value)} aria-expanded={open} aria-controls={panelId}>
        {trigger}
      </span>
      {open && (
        <div id={panelId} role="dialog" aria-label={ariaLabel} className={cx('pt-popover-content', align === 'end' && 'is-end', className)}>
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
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, onClose]);
}

export function Dialog({ open, onClose, title, description, children, footer, size = 'md' }: {
  open: boolean; onClose: () => void; title: React.ReactNode; description?: React.ReactNode;
  children: React.ReactNode; footer?: React.ReactNode; size?: 'sm' | 'md' | 'lg';
}) {
  useDismiss(open, onClose);
  if (!open || typeof document === 'undefined') return null;
  const titleId = `pt-dialog-title-${size}`;
  return createPortal(
    <div className="pt-overlay" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <div className={cx('pt-dialog', `pt-dialog-${size}`)} role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <header className="pt-dialog-head">
          <div><h3 id={titleId}>{title}</h3>{description && <p>{description}</p>}</div>
          <button type="button" className="pt-icon-btn" aria-label="Close dialog" onClick={onClose}><X size={16} /></button>
        </header>
        <div className="pt-dialog-body">{children}</div>
        {footer && <footer className="pt-dialog-foot">{footer}</footer>}
      </div>
    </div>,
    document.body,
  );
}

export function Sheet({ open, onClose, title, children, footer, side = 'right' }: {
  open: boolean; onClose: () => void; title: React.ReactNode; children: React.ReactNode;
  footer?: React.ReactNode; side?: 'right' | 'left';
}) {
  useDismiss(open, onClose);
  if (!open || typeof document === 'undefined') return null;
  return createPortal(
    <div className="pt-overlay" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <aside className={cx('pt-sheet', side === 'left' && 'is-left')} role="dialog" aria-modal="true"
        aria-label={typeof title === 'string' ? title : 'Panel'}>
        <header className="pt-dialog-head">
          <h3>{title}</h3>
          <button type="button" className="pt-icon-btn" aria-label="Close panel" onClick={onClose}><X size={16} /></button>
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
  return <div className={cx('pt-table-wrap', className)}><table className="pt-table">{children}</table></div>;
}
export function THead({ children }: { children: React.ReactNode }) { return <thead>{children}</thead>; }
export function TBody({ children }: { children: React.ReactNode }) { return <tbody>{children}</tbody>; }
export function TR({ children, className }: { children: React.ReactNode; className?: string }) { return <tr className={className}>{children}</tr>; }
export function TH({ children }: { children: React.ReactNode }) { return <th scope="col">{children}</th>; }
export function TD({ children, className }: { children: React.ReactNode; className?: string }) { return <td className={className}>{children}</td>; }

/* ---------------- Command ---------------- */
export interface CommandItem { id: string; label: string; hint?: string; keywords?: string; }

export function Command({ items, onSelect, placeholder = 'Search…', emptyText = 'Nothing matches.', ariaLabel = 'Search options', autoFocus = false }: {
  items: CommandItem[]; onSelect: (id: string) => void; placeholder?: string; emptyText?: string; ariaLabel?: string; autoFocus?: boolean;
}) {
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return items;
    return items.filter((item) => `${item.label} ${item.hint || ''} ${item.keywords || ''}`.toLowerCase().includes(needle));
  }, [items, query]);
  useEffect(() => { if (active >= filtered.length) setActive(0); }, [active, filtered.length]);
  return (
    <div className="pt-command">
      <div className="pt-command-search">
        <Search size={14} aria-hidden="true" />
        <input value={query} autoFocus={autoFocus} aria-label={ariaLabel} placeholder={placeholder}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'ArrowDown') { event.preventDefault(); setActive((v) => (filtered.length ? (v + 1) % filtered.length : 0)); }
            else if (event.key === 'ArrowUp') { event.preventDefault(); setActive((v) => (filtered.length ? (v - 1 + filtered.length) % filtered.length : 0)); }
            else if (event.key === 'Enter' && filtered[active]) { event.preventDefault(); onSelect(filtered[active].id); }
          }} />
      </div>
      <ul className="pt-command-list" role="listbox" aria-label={ariaLabel}>
        {filtered.length === 0 && <li className="pt-command-empty">{emptyText}</li>}
        {filtered.map((item, index) => (
          <li key={item.id} role="option" aria-selected={index === active}>
            <button type="button" className={cx('pt-command-item', index === active && 'is-active')}
              onMouseEnter={() => setActive(index)} onClick={() => onSelect(item.id)}>
              <span><strong>{item.label}</strong>{item.hint && <small>{item.hint}</small>}</span>
              {index === active && <Check size={13} aria-hidden="true" />}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/* ---------------- Small shared bits ---------------- */
export function StatTile({ label, value, hint, tone = 'neutral' }: {
  label: string; value: React.ReactNode; hint?: React.ReactNode; tone?: 'neutral' | 'accent' | 'success' | 'warning' | 'danger';
}) {
  return (
    <div className={cx('pt-stat-tile', `is-${tone}`)}>
      <span>{label}</span><strong>{value}</strong>{hint && <small>{hint}</small>}
    </div>
  );
}

export function Disclosure({ summary, children, defaultOpen = false }: {
  summary: React.ReactNode; children: React.ReactNode; defaultOpen?: boolean;
}) {
  return (
    <details className="pt-disclosure" open={defaultOpen || undefined}>
      <summary>{summary} <ChevronDown size={13} aria-hidden="true" /></summary>
      <div className="pt-disclosure-body">{children}</div>
    </details>
  );
}
```

### Design tokens the primitives rely on

```css
.pt-badge { border-radius: 999px; border: 1px solid var(--line); background: var(--soft); font-size: 10.5px; font-weight: 700; text-transform: uppercase; }
.pt-progress { height: 7px; border-radius: 999px; background: color-mix(in srgb, var(--ink) 12%, var(--surface)); overflow: hidden; }
.pt-progress-fill { background: var(--action); transition: width 320ms var(--ease-ui); }
.pt-overlay { position: fixed; inset: 0; z-index: 200; display: flex; align-items: center; justify-content: center; padding: 16px; background: rgba(10, 8, 7, 0.55); backdrop-filter: blur(3px); }
.pt-dialog { width: min(560px, 100%); max-height: min(86vh, 760px); display: flex; flex-direction: column; border-radius: 16px; background: var(--surface); }
.pt-sheet { position: fixed; top: 0; right: 0; bottom: 0; width: min(520px, 100%); display: flex; flex-direction: column; background: var(--surface); }
.pt-sheet-body { flex: 1; padding: 16px 18px; overflow: auto; }
.pt-table-wrap { width: 100%; overflow-x: auto; border: 1px solid var(--line); border-radius: 12px; }
.pt-popover-content { position: absolute; top: calc(100% + 6px); min-width: 260px; max-width: 380px; z-index: 60; }
```

## 5. Failure modes, fallbacks & test invariants

| Failure | Fallback | Guard |
|---|---|---|
| No `document` (SSR/test) | Dialog and Sheet render `null` | `if (!open || typeof document === 'undefined') return null` |
| Overlay click on content | Does not close (`event.target === currentTarget`) | mousedown handler |
| Escape while open | Closes via `useDismiss` | document keydown |
| Popover outside click | Closes | root `contains` check |
| Progress value NaN/negative/over 100 | Clamped 0-100 | `aria-valuenow` always valid |
| Tabs overflow at 390 | Inner `overflow-x: auto` only | page `scrollWidth === clientWidth` |
| Wide table at 390 | `.pt-table-wrap` scrolls, page does not | document width unchanged |
| Sheet at 390 | `width: 100%` via `@media (max-width: 640px)` | measured sheet 390px |
| Command with no matches | `emptyText` row, no crash | `filtered.length === 0` branch |
| Dialog taller than viewport | `max-height: min(86vh, 760px)`, body scrolls | footer stays visible |

Verification harness:

```bash
npm run lint     # tsc --noEmit, includes every pt-ui consumer
npm run dev      # then open /?preview=next-tier
```

Playwright invariants measured in this repo:

```js
// 1440x900
{ docScroll: 1440, docClient: 1440, bodyScroll: 1440, bodyClient: 1440, sheetWidth: 520 }
// 390x844
{ docScroll: 390, docClient: 390, bodyScroll: 390, bodyClient: 390, sheetWidth: 390 }
// zero console errors after navigation, tab switches, sync refresh and a teacher override
```

Screenshots: `docs/visual-audit/live-session-{1440x900,390x844}.png` and
`docs/visual-audit/free-response-grading-{1440x900,390x844}.png`.
