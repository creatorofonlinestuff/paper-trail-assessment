import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Download,
  Keyboard,
  RotateCcw,
  Search,
  Upload,
  X,
} from 'lucide-react';
import {
  DEFAULT_SHORTCUTS,
  buildDefaultShortcutConfig,
  eventToBinding,
  findShortcutConflict,
  formatBindingForDisplay,
  type ShortcutActionId,
  type ShortcutCategory,
  type ShortcutConfigMap,
} from '../lib/shortcutManager';
import { Button } from './UI';

const CATEGORY_ORDER: ShortcutCategory[] = ['General', 'AI', 'Builder', 'Appearance'];

export function ShortcutsHelpModal({
  open,
  onClose,
  config,
  onChangeConfig,
  onTriggerAction,
}: {
  open: boolean;
  onClose: () => void;
  config: ShortcutConfigMap;
  onChangeConfig: (next: ShortcutConfigMap) => void;
  onTriggerAction?: (action: ShortcutActionId) => void;
}) {
  const [query, setQuery] = useState('');
  const [recordingId, setRecordingId] = useState<ShortcutActionId | null>(null);
  const [conflictMsg, setConflictMsg] = useState('');
  const [statusMsg, setStatusMsg] = useState('');
  const importRef = useRef<HTMLInputElement | null>(null);

  const isMac = useMemo(
    () => typeof navigator !== 'undefined' && /mac|iphone|ipad/i.test(navigator.platform || navigator.userAgent),
    [],
  );

  useEffect(() => {
    if (!open) {
      setRecordingId(null);
      setConflictMsg('');
      setQuery('');
    }
  }, [open]);

  useEffect(() => {
    if (!open || !recordingId) return;
    const handleKey = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Escape') {
        setRecordingId(null);
        setConflictMsg('');
        return;
      }
      const nextBinding = eventToBinding(e);
      if (!nextBinding) return;
      const conflict = findShortcutConflict(config, recordingId, nextBinding);
      if (conflict) {
        const other = DEFAULT_SHORTCUTS.find((s) => s.id === conflict);
        setConflictMsg(
          `Already used by “${other?.label || conflict}”. Pick another key or disable the other shortcut first.`,
        );
        return;
      }
      const updated: ShortcutConfigMap = {
        ...config,
        [recordingId]: {
          ...config[recordingId],
          binding: nextBinding,
          enabled: true,
        },
      };
      onChangeConfig(updated);
      setRecordingId(null);
      setConflictMsg('');
      setStatusMsg(`Updated shortcut to ${formatBindingForDisplay(nextBinding, isMac)}.`);
      window.setTimeout(() => setStatusMsg(''), 2200);
    };
    window.addEventListener('keydown', handleKey, true);
    return () => window.removeEventListener('keydown', handleKey, true);
  }, [open, recordingId, config, onChangeConfig, isMac]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return DEFAULT_SHORTCUTS;
    return DEFAULT_SHORTCUTS.filter(
      (s) =>
        s.label.toLowerCase().includes(q) ||
        s.description.toLowerCase().includes(q) ||
        s.category.toLowerCase().includes(q) ||
        (config[s.id]?.binding || s.defaultBinding).toLowerCase().includes(q),
    );
  }, [query, config]);

  if (!open) return null;

  const toggleEnabled = (id: ShortcutActionId) => {
    onChangeConfig({
      ...config,
      [id]: {
        ...config[id],
        enabled: !config[id]?.enabled,
      },
    });
  };

  const resetAll = () => {
    onChangeConfig(buildDefaultShortcutConfig());
    setRecordingId(null);
    setConflictMsg('');
    setStatusMsg('Restored default shortcuts.');
    window.setTimeout(() => setStatusMsg(''), 2200);
  };

  const exportProfile = () => {
    const blob = new Blob(
      [JSON.stringify({ schema: 'papertrail-shortcuts-v1', shortcuts: config }, null, 2)],
      { type: 'application/json' },
    );
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'papertrail-shortcuts.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    setStatusMsg('Exported shortcuts profile.');
    window.setTimeout(() => setStatusMsg(''), 2200);
  };

  const importProfile = async (file: File) => {
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const src = parsed?.shortcuts || parsed;
      const base = buildDefaultShortcutConfig();
      for (const def of DEFAULT_SHORTCUTS) {
        const entry = src?.[def.id];
        if (entry && typeof entry.binding === 'string' && entry.binding.trim()) {
          base[def.id] = {
            binding: entry.binding.trim(),
            enabled: entry.enabled !== false,
          };
        }
      }
      onChangeConfig(base);
      setStatusMsg('Imported shortcuts profile.');
      window.setTimeout(() => setStatusMsg(''), 2200);
    } catch {
      setConflictMsg('Could not read that JSON file. Please export a valid Papertrail profile.');
    }
  };

  return (
    <div
      className="pt-modal-backdrop"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="pt-modal-card shortcuts-modal pt-animate-in"
        role="dialog"
        aria-modal="true"
        aria-labelledby="shortcuts-modal-title"
      >
        <div className="pt-modal-head">
          <div>
            <div className="eyebrow">ACCESSIBLE NAVIGATION · CUSTOMIZABLE</div>
            <h2 id="shortcuts-modal-title">
              <Keyboard size={18} aria-hidden="true" /> Keyboard shortcuts
            </h2>
            <p className="export-config-sub">
              Click any key combo to record your own shortcut. Shortcuts automatically pause while
              typing inside forms or editors.
            </p>
          </div>
          <button
            type="button"
            className="icon-button"
            aria-label="Close keyboard shortcuts"
            onClick={onClose}
          >
            <X size={18} />
          </button>
        </div>

        <div className="shortcuts-toolbar">
          <label className="shortcuts-search">
            <Search size={14} aria-hidden="true" />
            <input
              type="text"
              placeholder="Search actions or keys…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
          <div className="shortcuts-toolbar-btns">
            <button type="button" className="chatbot-subtle-link" onClick={exportProfile}>
              <Download size={12} /> Export
            </button>
            <button
              type="button"
              className="chatbot-subtle-link"
              onClick={() => importRef.current?.click()}
            >
              <Upload size={12} /> Import
            </button>
            <input
              ref={importRef}
              type="file"
              accept="application/json,.json"
              className="sr-only"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void importProfile(f);
                e.currentTarget.value = '';
              }}
            />
          </div>
        </div>

        {conflictMsg && (
          <div className="shortcuts-alert is-error" role="alert">
            <AlertTriangle size={14} /> {conflictMsg}
          </div>
        )}
        {statusMsg && !conflictMsg && (
          <div className="shortcuts-alert is-ok" role="status">
            {statusMsg}
          </div>
        )}

        <div className="shortcuts-list-scroll">
          {CATEGORY_ORDER.map((cat) => {
            const items = filtered.filter((s) => s.category === cat);
            if (items.length === 0) return null;
            return (
              <section key={cat} className="shortcuts-group">
                <h3>{cat}</h3>
                <ul>
                  {items.map((def) => {
                    const entry = config[def.id] || {
                      binding: def.defaultBinding,
                      enabled: true,
                    };
                    const isRecording = recordingId === def.id;
                    const display = formatBindingForDisplay(entry.binding, isMac);
                    return (
                      <li
                        key={def.id}
                        className={`shortcut-row ${!entry.enabled ? 'is-disabled' : ''}`}
                      >
                        <div className="shortcut-info">
                          <div className="shortcut-label-line">
                            <strong>{def.label}</strong>
                            {def.scope !== 'global' && (
                              <span className="shortcut-scope-tag">{def.scope}</span>
                            )}
                          </div>
                          <span>{def.description}</span>
                        </div>
                        <div className="shortcut-controls">
                          {onTriggerAction && def.id !== 'open_shortcuts' && (
                            <button
                              type="button"
                              className="shortcut-run-btn"
                              onClick={() => {
                                onClose();
                                onTriggerAction(def.id);
                              }}
                              title={`Run ${def.label}`}
                            >
                              Run
                            </button>
                          )}
                          <button
                            type="button"
                            className={`shortcut-kbd-btn ${isRecording ? 'is-recording' : ''}`}
                            onClick={() => {
                              setConflictMsg('');
                              setRecordingId(isRecording ? null : def.id);
                            }}
                            title={
                              isRecording
                                ? 'Press a key combination (Esc to cancel)'
                                : 'Click to customize shortcut'
                            }
                          >
                            {isRecording ? 'Press keys…' : display}
                          </button>
                          <label className="tai-switch shortcut-toggle" title="Enable or disable shortcut">
                            <input
                              type="checkbox"
                              checked={entry.enabled}
                              onChange={() => toggleEnabled(def.id)}
                              aria-label={`Enable ${def.label} shortcut`}
                            />
                          </label>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </section>
            );
          })}
          {filtered.length === 0 && (
            <div className="shortcuts-empty">No shortcuts match “{query}”.</div>
          )}
        </div>

        <div className="export-config-footer">
          <span className="shortcuts-hint">
            Press <kbd>Esc</kbd> anytime to close dialogs or cancel key recording.
          </span>
          <div className="export-footer-btns">
            <Button type="button" variant="secondary" onClick={resetAll}>
              <RotateCcw size={14} /> Reset all
            </Button>
            <Button type="button" onClick={onClose}>
              Done
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
