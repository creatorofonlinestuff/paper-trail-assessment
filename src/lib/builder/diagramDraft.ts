/**
 * Deterministic diagram draft from a teacher's one-line description.
 *
 * Used when the AI planner is unavailable or returns an unusable payload: the
 * studio still draws a real, editable figure instead of a dead end. It never
 * pretends to be AI output and never invents numeric data for charts.
 */

import type { DiagramForce, DiagramKind, DiagramSpec } from '../diagrams/technicalDiagram.ts';

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function readNumber(text: string, pattern: RegExp, fallback: number): number {
  const match = text.match(pattern);
  const value = match ? Number(match[1]) : Number.NaN;
  return Number.isFinite(value) ? value : fallback;
}

export function detectDiagramKind(text: string): DiagramKind | null {
  const value = String(text || '');
  if (/pendulum|swing/i.test(value)) return 'conical_pendulum';
  if (/circuit|resistor|battery|voltage|bulb|ohms?/i.test(value)) return 'circuit';
  if (/incline|ramp|slope|wedge/i.test(value)) return 'incline';
  if (/triangle|circle|rectangle|angle bisector|geometry/i.test(value)) return 'geometry';
  if (/graph|chart|plot|series|data/i.test(value)) return 'axes_chart';
  if (/free[- ]?body|forces?|block|friction|normal reaction/i.test(value)) return 'free_body';
  return null;
}

export function parseChartPoints(text: string): Array<{ x: number; y: number }> {
  const points: Array<{ x: number; y: number }> = [];
  const pattern = /\(\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*\)/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(String(text || ''))) && points.length < 60) {
    points.push({ x: Number(match[1]), y: Number(match[2]) });
  }
  return points;
}

/**
 * Draws a sensible first draft. Existing fields on `base` are kept unless the
 * description clearly asks for something else, so a teacher's edits survive.
 */
export function draftDiagramFromDescription(description: string, base: DiagramSpec, _seed: string): DiagramSpec {
  const text = String(description || '').trim();
  const kind = detectDiagramKind(text) || base.kind;
  const angle = clamp(readNumber(text, /(\d+(?:\.\d+)?)\s*(?:°|deg(?:rees)?)/i, Number(base.angleDeg) || 30), 5, 80);
  const force = clamp(readNumber(text, /(\d+(?:\.\d+)?)\s*N\b/i, 10), 1, 500);
  const mass = readNumber(text, /(\d+(?:\.\d+)?)\s*kg\b/i, Number.NaN);
  const weight = Number.isFinite(mass) ? Math.round(mass * 9.8 * 10) / 10 : force;
  const volts = clamp(readNumber(text, /(\d+(?:\.\d+)?)\s*V\b/i, 12), 1, 240);
  const ohms = clamp(readNumber(text, /(\d+(?:\.\d+)?)\s*(?:Ω|ohms?)/i, 6), 1, 1000);
  const title = text.slice(0, 80) || base.title || 'Technical diagram';
  const caption = text.slice(0, 160);
  const common: DiagramSpec = {
    ...base,
    kind,
    title,
    caption,
    ariaDescription: caption,
  };

  if (kind === 'incline') {
    const forces: DiagramForce[] = [
      { label: `Weight ${weight} N`, angleDeg: 270, magnitude: weight },
      { label: 'Normal reaction', angleDeg: 90 + angle, magnitude: weight },
      { label: 'Friction', angleDeg: 180 + angle, magnitude: Math.round(force * 0.4 * 10) / 10 },
    ];
    return { ...common, angleDeg: angle, bodyLabel: /crate|box|block/i.test(text) ? 'Block' : 'Object', forces };
  }

  if (kind === 'free_body') {
    return {
      ...common,
      bodyLabel: /car|cart|trolley/i.test(text) ? 'Trolley' : 'Block',
      forces: [
        { label: `Weight ${weight} N`, angleDeg: 270, magnitude: weight },
        { label: 'Normal reaction', angleDeg: 90, magnitude: weight },
        { label: 'Friction', angleDeg: 180, magnitude: Math.round(force * 0.4 * 10) / 10 },
      ],
    };
  }

  if (kind === 'conical_pendulum') {
    return { ...common, angleDeg: angle, bodyLabel: 'Bob' };
  }

  if (kind === 'circuit') {
    return {
      ...common,
      circuit: [
        { kind: 'battery', label: `${volts} V` },
        { kind: 'resistor', label: `${ohms} Ω` },
        { kind: 'bulb', label: 'Lamp' },
      ],
    };
  }

  if (kind === 'geometry') {
    return {
      ...common,
      geometry:
        base.kind === 'geometry' && Array.isArray(base.geometry) && base.geometry.length
          ? base.geometry
          : [
              { kind: 'triangle', label: 'A' },
              { kind: 'circle', label: 'B' },
            ],
    };
  }

  const points = parseChartPoints(text);
  const series = points.length
    ? [{ name: 'From description', points, kind: 'line' as const }]
    : base.kind === 'axes_chart' && base.series?.length
      ? base.series
      : [{ name: 'Placeholder', points: [0, 1, 2, 3].map((x) => ({ x, y: x })), kind: 'line' as const }];
  return {
    ...common,
    xLabel: base.xLabel || 'x',
    yLabel: base.yLabel || 'y',
    series,
    caption: points.length ? caption : `${caption}${caption ? ' · ' : ''}Placeholder data - replace before use.`,
  };
}
