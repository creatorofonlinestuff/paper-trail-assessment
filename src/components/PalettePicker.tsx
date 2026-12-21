import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Palette as PaletteIcon, Sparkles } from 'lucide-react';
import type { CatalogPalette, PaletteCatalogSource } from '../lib/paletteCatalog';

/**
 * Accessible palette popover.
 *
 * The trigger shows the active palette's swatch strip. The popover is a
 * listbox with ArrowUp/ArrowDown/Home/End/Enter/Escape support, per-option
 * swatches and OKLCH badges, and a live `--pt-preview-*` strip that updates as
 * the active option changes. Curated presets commit through `onChangePreset`;
 * studio/AI/synced palettes commit through `onSelectCustom`.
 */

const SOURCE_LABEL: Record<PaletteCatalogSource, string> = {
  preset: 'Curated',
  perceptual: 'OKLCH',
  studio: 'Studio',
  ai: 'AI',
  server: 'Synced',
};

function fourColors(colors: string[]): string[] {
  const fallback = colors[colors.length - 1] || '#000000';
  return Array.from({ length: 4 }, (_, index) => colors[index] || fallback);
}

function SwatchStrip({ colors, className }: { colors: string[]; className: string }) {
  return (
    <span className={className} aria-hidden="true">
      {fourColors(colors).map((hex, index) => (
        <span key={`${hex}-${index}`} style={{ background: hex }} />
      ))}
    </span>
  );
}

export interface PalettePickerProps {
  palettes: CatalogPalette[];
  /** Active curated palette id, e.g. "espresso-gold". */
  value?: string;
  /** Active custom/studio palette id. */
  activeCustomId?: string | null;
  onChangePreset: (presetId: string) => void;
  onSelectCustom: (palette: CatalogPalette) => void;
  onOpenStudio: () => void;
  disabled?: boolean;
}

export function PalettePicker({
  palettes,
  value,
  activeCustomId,
  onChangePreset,
  onSelectCustom,
  onOpenStudio,
  disabled = false,
}: PalettePickerProps) {
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  const selectedIndex = useMemo(
    () =>
      palettes.findIndex((palette) =>
        palette.presetId ? palette.presetId === value : Boolean(activeCustomId) && palette.id === activeCustomId,
      ),
    [palettes, value, activeCustomId],
  );
  const selected = selectedIndex >= 0 ? palettes[selectedIndex] : null;
  const active = palettes[activeIndex] ?? null;

  useEffect(() => {
    if (!open) return;
    setActiveIndex(selectedIndex >= 0 ? selectedIndex : 0);
    const frame = requestAnimationFrame(() => listRef.current?.focus());
    return () => cancelAnimationFrame(frame);
    // Opening is the only moment the active row resets.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent | TouchEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('touchstart', onPointerDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('touchstart', onPointerDown);
    };
  }, [open]);

  const close = (refocus = true) => {
    setOpen(false);
    if (refocus) triggerRef.current?.focus();
  };

  const choose = (palette: CatalogPalette | null) => {
    if (!palette) return;
    if (palette.presetId) onChangePreset(palette.presetId);
    else onSelectCustom(palette);
    close();
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (!open) {
      if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(event.key)) {
        event.preventDefault();
        setOpen(true);
      }
      return;
    }
    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault();
        setActiveIndex((index) => Math.min(palettes.length - 1, index + 1));
        break;
      case 'ArrowUp':
        event.preventDefault();
        setActiveIndex((index) => Math.max(0, index - 1));
        break;
      case 'Home':
        event.preventDefault();
        setActiveIndex(0);
        break;
      case 'End':
        event.preventDefault();
        setActiveIndex(Math.max(0, palettes.length - 1));
        break;
      case 'Enter':
      case ' ':
        event.preventDefault();
        choose(active);
        break;
      case 'Escape':
        event.preventDefault();
        close();
        break;
      case 'Tab':
        setOpen(false);
        break;
      default:
        break;
    }
  };

  const previewStyle = active
    ? ({
        '--pt-preview-1': active.swatches[0],
        '--pt-preview-2': active.swatches[1],
        '--pt-preview-3': active.swatches[2],
        '--pt-preview-4': active.swatches[3],
      } as React.CSSProperties)
    : undefined;

  return (
    <div className="pt-palette-picker" ref={rootRef} onKeyDown={onKeyDown}>
      <button
        ref={triggerRef}
        type="button"
        className="pt-palette-trigger"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`Theme palette${selected ? `: ${selected.name}` : ''}`}
        disabled={disabled}
        onClick={() => setOpen((current) => !current)}
      >
        <SwatchStrip colors={selected?.swatches || []} className="pt-palette-trigger__swatches" />
        <span className="pt-palette-trigger__label">{selected?.name || 'Theme palette'}</span>
        <ChevronDown size={13} className={open ? 'pt-palette-trigger__chevron is-open' : 'pt-palette-trigger__chevron'} aria-hidden="true" />
      </button>

      {open && (
        <div className="pt-palette-popover" style={previewStyle}>
          <div className="pt-palette-popover__head">
            <span>
              <PaletteIcon size={13} aria-hidden="true" /> Palette library
              <em>{palettes.length}</em>
            </span>
            <button
              type="button"
              className="pt-palette-studio-link"
              onClick={() => {
                setOpen(false);
                onOpenStudio();
              }}
            >
              <Sparkles size={12} aria-hidden="true" /> AI studio
            </button>
          </div>

          <div
            ref={listRef}
            className="pt-palette-list"
            role="listbox"
            tabIndex={-1}
            aria-label="Theme palettes"
            aria-activedescendant={active ? `pt-palette-option-${activeIndex}` : undefined}
          >
            {palettes.length === 0 && <p className="pt-palette-empty">No palettes yet - generate one in the AI studio.</p>}
            {palettes.map((palette, index) => {
              const isSelected = index === selectedIndex;
              return (
                <div
                  key={palette.id}
                  id={`pt-palette-option-${index}`}
                  role="option"
                  aria-selected={isSelected}
                  tabIndex={-1}
                  className={`pt-palette-option${index === activeIndex ? ' is-active' : ''}${isSelected ? ' is-selected' : ''}`}
                  onMouseEnter={() => setActiveIndex(index)}
                  onClick={() => choose(palette)}
                >
                  <SwatchStrip colors={palette.swatches} className="pt-palette-option__swatches" />
                  <span className="pt-palette-option__copy">
                    <strong>{palette.name}</strong>
                    <small>{palette.subtitle}</small>
                  </span>
                  <span className="pt-palette-option__meta">
                    <em className={`pt-palette-source is-${palette.source}`}>{SOURCE_LABEL[palette.source]}</em>
                    <small>{palette.mode === 'dark' ? 'Dark' : 'Light'}</small>
                    {isSelected && <Check size={13} aria-hidden="true" />}
                  </span>
                </div>
              );
            })}
          </div>

          {active && (
            <div className="pt-palette-preview" aria-live="polite">
              <span className="pt-palette-preview__strip" aria-hidden="true" />
              <div className="pt-palette-preview__meta">
                <code>{active.oklch[0] || ''}</code>
                <span>{active.hexes.slice(0, 4).join(' · ')}</span>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
