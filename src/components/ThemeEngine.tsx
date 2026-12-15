import React, { useEffect, useState } from 'react';
import { Palette, Check, SlidersHorizontal, Sun, Moon, Shield } from 'lucide-react';
import { Button } from './UI';

export type PersonalPaletteId = 'nordic-paper' | 'slate-studio' | 'warm-charcoal' | 'midnight-ink';
export type UniversalPaletteId = 'standard-daylight' | 'standard-neutral-dark' | 'sepia-mode';

export interface ThemeConfig {
  layer: 'personal' | 'universal';
  personalId: PersonalPaletteId;
  universalId: UniversalPaletteId;
}

const THEME_STORAGE_KEY = 'papertrail_dual_theme_config_v2';

const PERSONAL_PALETTES: Record<PersonalPaletteId, { name: string; tag: string; bg: string; surface: string; text: string; accent: string }> = {
  'nordic-paper': {
    name: 'Nordic Paper',
    tag: 'Warm Light · High Legibility',
    bg: '#FAF8F5',
    surface: '#FFFFFF',
    text: '#1E293B',
    accent: '#0F766E',
  },
  'slate-studio': {
    name: 'Slate Studio',
    tag: 'Balanced Soft Dark · Anti-Halation',
    bg: '#16191D',
    surface: '#1E2228',
    text: '#E2E8F0',
    accent: '#38BDF8',
  },
  'warm-charcoal': {
    name: 'Warm Charcoal',
    tag: 'Low-Glare Dark · Terracotta & Sage',
    bg: '#1A1817',
    surface: '#24211F',
    text: '#EDEAE6',
    accent: '#E07A5F',
  },
  'midnight-ink': {
    name: 'Midnight Ink',
    tag: 'Deep Contrast Dark · Oceanic',
    bg: '#0D1117',
    surface: '#161B22',
    text: '#F0F6FC',
    accent: '#10B981',
  },
};

const UNIVERSAL_PALETTES: Record<UniversalPaletteId, { name: string; tag: string; bg: string; surface: string; text: string; accent: string }> = {
  'standard-daylight': {
    name: 'Standard Daylight',
    tag: 'WCAG AAA High-Contrast Light',
    bg: '#FFFFFF',
    surface: '#F8FAFC',
    text: '#0F172A',
    accent: '#2563EB',
  },
  'standard-neutral-dark': {
    name: 'Standard Neutral Dark',
    tag: 'Uniform 12:1 Contrast Dark',
    bg: '#121212',
    surface: '#1E1E1E',
    text: '#F5F5F5',
    accent: '#BB86FC',
  },
  'sepia-mode': {
    name: 'Sepia Reading Mode',
    tag: 'Low Blue-Light Study Standard',
    bg: '#F4ECD8',
    surface: '#FCF8EE',
    text: '#5C4033',
    accent: '#8B4513',
  },
};

export function applyThemeVariables(config: ThemeConfig) {
  const root = document.documentElement;
  const isPersonal = config.layer === 'personal';
  const palette = isPersonal ? PERSONAL_PALETTES[config.personalId] : UNIVERSAL_PALETTES[config.universalId];
  if (!palette) return;

  root.style.setProperty('--bg-canvas', palette.bg);
  root.style.setProperty('--bg-surface', palette.surface);
  root.style.setProperty('--text-primary', palette.text);
  root.style.setProperty('--accent-primary', palette.accent);
  root.style.setProperty('--bg', palette.bg);
  root.style.setProperty('--surface', palette.surface);
  root.style.setProperty('--ink', palette.text);
  root.style.setProperty('--action', palette.accent);

  root.setAttribute('data-papertrail-theme-layer', config.layer);
  root.setAttribute('data-papertrail-theme-id', isPersonal ? config.personalId : config.universalId);
}

export function ThemeEngineStudioPicker({
  currentConfig,
  onChangeConfig,
}: {
  currentConfig: ThemeConfig;
  onChangeConfig: (next: ThemeConfig) => void;
}) {
  return (
    <div className="theme-engine-panel pt-animate-in" style={{ padding: 20, maxWidth: 640, background: 'var(--surface)', borderRadius: 12, border: '1px solid var(--line)' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 16 }}>
        <Palette size={18} style={{ color: 'var(--accent-primary)' }} />
        <h3 style={{ margin: 0, fontSize: 16 }}>Dual-Layer Adaptive Theme Engine</h3>
      </div>
      <p className="muted" style={{ fontSize: 13, marginBottom: 20 }}>
        Tune your personal eye comfort shades or switch to standardized equal-range accessibility palettes.
      </p>

      {/* TIER 1 */}
      <div style={{ marginBottom: 24 }}>
        <div style={{ fontSize: 12, fontWeight: 700, letterSpacing: '0.05em', color: 'var(--muted)', marginBottom: 10 }}>
          TIER 1: PERSONALIZED ERGONOMIC SHADES (PRIMARY)
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 10 }}>
          {Object.entries(PERSONAL_PALETTES).map(([id, p]) => {
            const active = currentConfig.layer === 'personal' && currentConfig.personalId === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => onChangeConfig({ layer: 'personal', personalId: id as PersonalPaletteId, universalId: currentConfig.universalId })}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '12px 14px',
                  borderRadius: 10,
                  background: active ? p.accent : p.surface,
                  color: active ? '#FFFFFF' : p.text,
                  border: `1px solid ${active ? p.accent : 'var(--line)'}`,
                  cursor: 'pointer',
                  textAlign: 'left',
                  transition: 'all 150ms ease',
                }}
              >
                <div>
                  <div style={{ fontWeight: 600, fontSize: 14 }}>{p.name}</div>
                  <div style={{ fontSize: 11, opacity: 0.85 }}>{p.tag}</div>
                </div>
                {active && <Check size={16} />}
              </button>
            );
          })}
        </div>
      </div>

      {/* TIER 2 */}
      <div>
        <div style={{ fontSize: 12, fontWeight: 700, letterSpacing: '0.05em', color: 'var(--muted)', marginBottom: 10 }}>
          TIER 2: STANDARDIZED EQUAL-RANGE PALETTES (ACCESSIBILITY & EXAM STANDARD)
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 10 }}>
          {Object.entries(UNIVERSAL_PALETTES).map(([id, p]) => {
            const active = currentConfig.layer === 'universal' && currentConfig.universalId === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => onChangeConfig({ layer: 'universal', personalId: currentConfig.personalId, universalId: id as UniversalPaletteId })}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '12px 14px',
                  borderRadius: 10,
                  background: active ? p.accent : p.surface,
                  color: active ? '#FFFFFF' : p.text,
                  border: `1px solid ${active ? p.accent : 'var(--line)'}`,
                  cursor: 'pointer',
                  textAlign: 'left',
                  transition: 'all 150ms ease',
                }}
              >
                <div>
                  <div style={{ fontWeight: 600, fontSize: 13 }}>{p.name}</div>
                  <div style={{ fontSize: 10, opacity: 0.85 }}>{p.tag}</div>
                </div>
                {active && <Check size={15} />}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
