import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  Check,
  CornerDownLeft,
  Keyboard,
  Plus,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { Button, Toggle } from './UI';
import {
  BROKEN_KEY_PRESETS,
  VIRTUAL_KEYPAD_ROWS,
  createBindingId,
  formatPhysicalKey,
  physicalKeyId,
  removeBinding,
  sanitizeBindings,
  upsertBinding,
  type KeyRemapBinding,
} from '../lib/keyRemapEngine';

const TARGET_CHOICES = [
  'i',
  'e',
  'a',
  'o',
  's',
  't',
  'n',
  'r',
  'h',
  'Enter',
  'Space',
  'Tab',
  'Backspace',
];

interface CaptureState {
  id: string;
  from: string;
  to: string;
  isNew: boolean;
}

export interface KeyRemapperModalProps {
  open: boolean;
  remaps: KeyRemapBinding[];
  assistEnabled: boolean;
  onChange: (next: KeyRemapBinding[]) => void;
  onToggleAssist: (next: boolean) => void;
  onVirtualKey: (key: string) => void;
  onClose: () => void;
}

export function KeyRemapperModal({
  open,
  remaps,
  assistEnabled,
  onChange,
  onToggleAssist,
  onVirtualKey,
  onClose,
}: KeyRemapperModalProps) {
  const [capturing, setCapturing] = useState<CaptureState | null>(null);
  const [status, setStatus] = useState('');
  const [practice, setPractice] = useState('');
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const firstActionRef = useRef<HTMLButtonElement | null>(null);
  const restoreFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!open) {
      setCapturing(null);
      setStatus('');
      return;
    }
    restoreFocusRef.current = document.activeElement as HTMLElement | null;
    const timer = window.setTimeout(() => firstActionRef.current?.focus(), 0);
    return () => {
      window.clearTimeout(timer);
      restoreFocusRef.current?.focus?.();
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      if (capturing) {
        setCapturing(null);
        setStatus('Key capture cancelled.');
      } else {
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open, capturing, onClose]);

  useEffect(() => {
    if (!open || !capturing) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') return;
      const isModifierOnly = ['Shift', 'Control', 'Alt', 'Meta', 'CapsLock'].includes(event.key);
      const isAltKey = event.code === 'AltRight' || event.code === 'AltLeft';
      if (isModifierOnly && !isAltKey) return;
      event.preventDefault();
      event.stopPropagation();
      const from = physicalKeyId(event);
      if (!from) return;
      const next: KeyRemapBinding = { id: capturing.id, from, to: capturing.to || 'i' };
      onChange(sanitizeBindings(upsertBinding(remaps, next)));
      setCapturing(null);
      setStatus(`${formatPhysicalKey(from)} now types ${next.to === 'Enter' ? 'Enter' : `“${next.to}”`}.`);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open, capturing, remaps, onChange]);

  if (!open) return null;

  const beginCapture = (binding?: KeyRemapBinding) => {
    setStatus('');
    setCapturing(
      binding
        ? { id: binding.id, from: binding.from, to: binding.to, isNew: false }
        : { id: createBindingId(), from: '', to: 'i', isNew: true },
    );
  };

  const applyPreset = (preset: (typeof BROKEN_KEY_PRESETS)[number]) => {
    setCapturing(null);
    onChange(
      sanitizeBindings(upsertBinding(remaps, { id: `preset-${preset.id}`, from: preset.from, to: preset.to })),
    );
    setStatus(`Mapped ${formatPhysicalKey(preset.from)} → ${preset.to === 'Enter' ? 'Enter' : preset.to}.`);
  };

  const updateTarget = (binding: KeyRemapBinding, to: string) => {
    onChange(sanitizeBindings(upsertBinding(remaps, { ...binding, to })));
    setStatus(`${formatPhysicalKey(binding.from)} now types ${to === 'Enter' ? 'Enter' : `“${to}”`}.`);
  };

  const targetOptions = (current: string) =>
    TARGET_CHOICES.includes(current) ? TARGET_CHOICES : [current, ...TARGET_CHOICES];

  const moveRowFocus = (direction: 1 | -1, fromRow: number) => {
    const rows = Array.from(
      dialogRef.current?.querySelectorAll<HTMLElement>('[data-remap-row] .key-remap-key') ?? [],
    );
    if (!rows.length) return;
    const next = rows[Math.min(rows.length - 1, Math.max(0, fromRow + direction))];
    next?.focus();
  };

  const visibleRows = capturing ? remaps.filter((binding) => binding.id !== capturing.id) : remaps;

  return (
    <div
      className="pt-modal-backdrop key-remapper-backdrop"
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        className="pt-modal-card key-remapper-modal pt-animate-in"
        role="dialog"
        aria-modal="true"
        aria-labelledby="key-remapper-title"
        aria-describedby="key-remapper-desc"
        data-key-remap="off"
      >
        <div className="pt-modal-head">
          <div>
            <div className="eyebrow">EMERGENCY INPUT · NO MOUSE NEEDED</div>
            <h2 id="key-remapper-title">
              <Keyboard size={18} aria-hidden="true" /> Key remapper
            </h2>
            <p id="key-remapper-desc" className="key-remapper-sub">
              A key died mid-paper? Map any spare key to the character you lost and keep typing at full
              speed. <kbd>Ctrl</kbd>+<kbd>Alt</kbd>+<kbd>K</kbd> opens or closes this panel.
            </p>
          </div>
          <button type="button" className="icon-button" aria-label="Close key remapper" onClick={onClose}>
            <X size={18} />
          </button>
        </div>

        <div className="key-remapper-body">
          <section className="key-remapper-section" aria-labelledby="key-remap-presets-title">
            <h3 id="key-remap-presets-title">One-click broken-key presets</h3>
            <div className="key-remap-presets">
              {BROKEN_KEY_PRESETS.map((preset, index) => (
                <button
                  key={preset.id}
                  ref={index === 0 ? firstActionRef : undefined}
                  type="button"
                  className="key-remap-preset"
                  title={preset.note}
                  onClick={() => applyPreset(preset)}
                >
                  <kbd>{formatPhysicalKey(preset.from)}</kbd>
                  <ArrowRight size={12} aria-hidden="true" />
                  <span>{preset.to === 'Enter' ? 'Enter' : preset.to}</span>
                </button>
              ))}
            </div>
          </section>

          <section className="key-remapper-section" aria-labelledby="key-remap-active-title">
            <div className="key-remapper-section-head">
              <h3 id="key-remap-active-title">Active remaps</h3>
              <Button type="button" variant="secondary" className="small" onClick={() => beginCapture()}>
                <Plus size={13} /> Add remap
              </Button>
            </div>

            {capturing && (
              <div className="key-remap-row is-capturing" data-remap-row>
                <span className="key-remap-key is-listening" aria-live="polite">
                  <span className="key-remap-pulse" aria-hidden="true" />
                  {capturing.from ? formatPhysicalKey(capturing.from) : 'Press any spare key…'}
                </span>
                <ArrowRight size={14} aria-hidden="true" />
                <select
                  className="key-remap-target"
                  value={capturing.to}
                  aria-label="Character this key should type"
                  onChange={(event) => setCapturing({ ...capturing, to: event.target.value })}
                >
                  {targetOptions(capturing.to).map((choice) => (
                    <option key={choice} value={choice}>
                      {choice}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className="icon-button"
                  aria-label="Cancel key capture"
                  onClick={() => setCapturing(null)}
                >
                  <X size={14} />
                </button>
              </div>
            )}

            {visibleRows.length === 0 && !capturing ? (
              <p className="key-remap-empty">
                No remaps yet. Pick a preset above, or press <kbd>Add remap</kbd> and then press the spare key
                you want to use.
              </p>
            ) : (
              <ul className="key-remap-list">
                {visibleRows.map((binding, rowIndex) => (
                  <li
                    key={binding.id}
                    className="key-remap-row"
                    data-remap-row
                    onKeyDown={(event) => {
                      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                        event.preventDefault();
                        moveRowFocus(event.key === 'ArrowDown' ? 1 : -1, rowIndex);
                      }
                    }}
                  >
                    <button
                      type="button"
                      className="key-remap-key"
                      onClick={() => beginCapture(binding)}
                      aria-label={`Physical key ${formatPhysicalKey(binding.from)}. Activate to record a different key.`}
                      title="Record a different physical key"
                    >
                      {formatPhysicalKey(binding.from)}
                    </button>
                    <ArrowRight size={14} aria-hidden="true" />
                    <select
                      className="key-remap-target"
                      value={binding.to}
                      aria-label={`Character typed by ${formatPhysicalKey(binding.from)}`}
                      onChange={(event) => updateTarget(binding, event.target.value)}
                    >
                      {targetOptions(binding.to).map((choice) => (
                        <option key={choice} value={choice}>
                          {choice}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      className="icon-button"
                      aria-label={`Remove remap from ${formatPhysicalKey(binding.from)}`}
                      onClick={() => {
                        onChange(removeBinding(remaps, binding.id));
                        setStatus(`Removed ${formatPhysicalKey(binding.from)}.`);
                      }}
                    >
                      <Trash2 size={14} />
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <p className="key-remap-note">
              Shift and Caps Lock keep working like normal: <kbd>\</kbd> types i, <kbd>Shift</kbd>+
              <kbd>\</kbd> types I. Undo (<kbd>Ctrl</kbd>+<kbd>Z</kbd>) still works after a remapped key.
            </p>
          </section>

          <section className="key-remapper-section" aria-labelledby="key-remap-pad-title">
            <h3 id="key-remap-pad-title">Virtual key pad</h3>
            <p className="key-remap-note">
              Use the pad when even the spare key is unreliable. It types into the last answer box you used.
            </p>
            <div className="key-remap-pad" role="group" aria-label="Clickable virtual key pad">
              {VIRTUAL_KEYPAD_ROWS.map((row) => (
                <div className="key-remap-pad-row" key={row.join('-')}>
                  {row.map((key) => (
                    <button
                      key={key}
                      type="button"
                      className="key-remap-pad-key"
                      onClick={() => onVirtualKey(key)}
                      aria-label={key === 'Backspace' ? 'Backspace' : key}
                    >
                      {key === 'Enter' ? (
                        <CornerDownLeft size={14} aria-hidden="true" />
                      ) : key === 'Backspace' ? (
                        <X size={14} aria-hidden="true" />
                      ) : key === 'Space' ? (
                        '␣'
                      ) : key === 'Tab' ? (
                        '⇥'
                      ) : (
                        key
                      )}
                    </button>
                  ))}
                </div>
              ))}
            </div>
          </section>

          <section className="key-remapper-section" aria-labelledby="key-remap-assist-title">
            <div className="key-remapper-section-head">
              <h3 id="key-remap-assist-title">
                <Sparkles size={14} aria-hidden="true" /> Smart Missing-Key Assist
              </h3>
            </div>
            <Toggle
              label="Suggest missing-vowel words as I type"
              checked={assistEnabled}
              onChange={onToggleAssist}
            />
            <p className="key-remap-note">
              Turned on by your teacher or exam mode, it flags obvious typos like “thnk” → “think” right
              next to the answer box. Press <kbd>Tab</kbd> or <kbd>Alt</kbd>+<kbd>Enter</kbd> to accept,
              keep typing to ignore.
            </p>
          </section>

          <section className="key-remapper-section" aria-labelledby="key-remap-practice-title">
            <h3 id="key-remap-practice-title">Try it here</h3>
            <textarea
              className="key-remap-practice"
              data-key-remap="on"
              rows={3}
              value={practice}
              onChange={(event) => setPractice(event.target.value)}
              placeholder="Type with your remapped key here to test it before returning to your paper…"
              aria-label="Practice box for remapped keys"
            />
            <p className="key-remap-note">
              This box never saves your answer. Everything stays on your device.
            </p>
          </section>
        </div>

        <div className="key-remapper-footer">
          <span className="key-remap-status" role="status" aria-live="polite">
            {status ||
              `${remaps.length} active remap${remaps.length === 1 ? '' : 's'} · saved on this device`}
          </span>
          <div className="key-remapper-footer-actions">
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                setCapturing(null);
                onChange([]);
                setStatus('All remaps cleared.');
              }}
              disabled={!remaps.length}
            >
              Reset all
            </Button>
            <Button type="button" onClick={onClose}>
              <Check size={14} /> Done
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
