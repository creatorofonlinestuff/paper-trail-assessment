/**
 * Deterministic SVG fallback for the embedded figure generator.
 *
 * Hosted image models are optional; this renderer always produces a legible,
 * printable figure for every supported kind (technical diagram, annotated
 * infographic, data chart, process flow, comparison matrix, map scene). Same
 * spec in, same SVG out - no DOM, no randomness beyond the seeded PCG64.
 */

import { createPcg64 } from '../math/pcg64.ts';
import { PDF_THEME_TOKENS } from '../pdf/pdfThemeTokens.ts';
import type { FigureKind } from './boardFigureDirector.ts';

export interface FallbackFigureSpec {
  kind: Exclude<FigureKind, 'none'>;
  title: string;
  subtitle?: string;
  steps?: string[];
  labels?: string[];
  values?: number[];
  rows?: Array<{ label: string; left: string; right: string }>;
  seed?: number;
  width?: number;
  height?: number;
}

const WIDTH = 640;
const HEIGHT = 400;
const PAD = 34;

const COLORS = {
  canvas: PDF_THEME_TOKENS.surface.canvas,
  panel: PDF_THEME_TOKENS.surface.elevated,
  ink: PDF_THEME_TOKENS.ink.primary,
  muted: PDF_THEME_TOKENS.ink.muted,
  hairline: PDF_THEME_TOKENS.hairline.strong,
  accent: PDF_THEME_TOKENS.accent.base,
  accentSoft: PDF_THEME_TOKENS.accent.soft,
  success: PDF_THEME_TOKENS.semantic.success,
  warning: PDF_THEME_TOKENS.semantic.warning,
  info: PDF_THEME_TOKENS.semantic.info,
};

function escapeXml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function truncate(value: unknown, max: number): string {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim();
  return text.length > max ? `${text.slice(0, Math.max(0, max - 1))}…` : text;
}

function wrap(text: unknown, maxChars: number, maxLines = 3): string[] {
  const words = truncate(text, maxChars * maxLines).split(' ').filter(Boolean);
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    if (!current) current = word;
    else if (`${current} ${word}`.length <= maxChars) current += ` ${word}`;
    else {
      lines.push(current);
      current = word;
    }
    if (lines.length === maxLines) break;
  }
  if (current && lines.length < maxLines) lines.push(current);
  return lines;
}

function header(spec: FallbackFigureSpec): string {
  const lines = wrap(spec.title, 68, 2);
  return [
    `<rect x="0" y="0" width="${WIDTH}" height="${HEIGHT}" fill="${COLORS.canvas}"/>`,
    `<text x="${PAD}" y="30" font-family="Helvetica, Arial, sans-serif" font-size="17" font-weight="700" fill="${COLORS.ink}">${escapeXml(lines[0] ?? '')}</text>`,
    lines[1]
      ? `<text x="${PAD}" y="50" font-family="Helvetica, Arial, sans-serif" font-size="17" font-weight="700" fill="${COLORS.ink}">${escapeXml(lines[1])}</text>`
      : '',
    spec.subtitle
      ? `<text x="${PAD}" y="70" font-family="Helvetica, Arial, sans-serif" font-size="11" fill="${COLORS.muted}">${escapeXml(truncate(spec.subtitle, 96))}</text>`
      : '',
    `<line x1="${PAD}" y1="82" x2="${WIDTH - PAD}" y2="82" stroke="${COLORS.hairline}" stroke-width="1"/>`,
  ].join('');
}

function box(x: number, y: number, w: number, h: number, fill: string = COLORS.panel): string {
  return `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="8" fill="${fill}" stroke="${COLORS.hairline}" stroke-width="1"/>`;
}

function label(x: number, y: number, text: string, size = 11, fill: string = COLORS.ink, weight = '400'): string {
  return `<text x="${x}" y="${y}" font-family="Helvetica, Arial, sans-serif" font-size="${size}" font-weight="${weight}" fill="${fill}">${escapeXml(truncate(text, 48))}</text>`;
}

function arrow(x1: number, y1: number, x2: number, y2: number): string {
  const angle = Math.atan2(y2 - y1, x2 - x1);
  const head = 7;
  const left = `${x2 - head * Math.cos(angle - Math.PI / 7)},${y2 - head * Math.sin(angle - Math.PI / 7)}`;
  const right = `${x2 - head * Math.cos(angle + Math.PI / 7)},${y2 - head * Math.sin(angle + Math.PI / 7)}`;
  return [
    `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${COLORS.accent}" stroke-width="2"/>`,
    `<polygon points="${x2},${y2} ${left} ${right}" fill="${COLORS.accent}"/>`,
  ].join('');
}

function processFlow(spec: FallbackFigureSpec): string {
  const steps = (spec.steps?.length ? spec.steps : ['Observe', 'Measure', 'Analyse', 'Decide']).slice(0, 5);
  const cardW = (WIDTH - PAD * 2 - (steps.length - 1) * 26) / steps.length;
  const parts: string[] = [];
  steps.forEach((step, index) => {
    const x = PAD + index * (cardW + 26);
    const y = 150;
    parts.push(box(x, y, cardW, 118, index % 2 === 0 ? COLORS.panel : COLORS.accentSoft));
    parts.push(`<circle cx="${x + 20}" cy="${y + 22}" r="11" fill="${COLORS.accent}"/>`);
    parts.push(label(x + 16, y + 26, String(index + 1), 11, '#FFFFFF', '700'));
    wrap(step, 18, 3).forEach((line, lineIndex) => {
      parts.push(label(x + 12, y + 52 + lineIndex * 16, line, 11));
    });
    parts.push(label(x + 12, y + 104, index === steps.length - 1 ? 'Output' : 'next', 9, COLORS.muted));
    if (index < steps.length - 1) parts.push(arrow(x + cardW + 4, y + 59, x + cardW + 22, y + 59));
  });
  parts.push(label(PAD, 320, 'Read the flow left to right. Each stage keeps its own evidence.', 10, COLORS.muted));
  return parts.join('');
}

function comparisonMatrix(spec: FallbackFigureSpec): string {
  const rows = (spec.rows?.length
    ? spec.rows
    : [
        { label: 'Input', left: 'high', right: 'low' },
        { label: 'Cost', left: 'moderate', right: 'higher' },
        { label: 'Output', left: 'steady', right: 'variable' },
        { label: 'Risk', left: 'contained', right: 'diffuse' },
      ]
  ).slice(0, 5);
  const top = 120;
  const rowH = 46;
  const colX = [PAD + 170, PAD + 360];
  const colW = 250;
  const parts = [
    box(PAD, top, WIDTH - PAD * 2, 44 + rows.length * rowH),
    label(PAD + 16, top + 27, 'Feature', 12, COLORS.ink, '700'),
    label(colX[0] + 12, top + 27, spec.labels?.[0] || 'Model A', 12, COLORS.accent, '700'),
    label(colX[1] + 12, top + 27, spec.labels?.[1] || 'Model B', 12, COLORS.success, '700'),
    `<line x1="${PAD}" y1="${top + 42}" x2="${WIDTH - PAD}" y2="${top + 42}" stroke="${COLORS.hairline}"/>`,
    `<line x1="${colX[0] - 14}" y1="${top}" x2="${colX[0] - 14}" y2="${top + 44 + rows.length * rowH}" stroke="${COLORS.hairline}"/>`,
    `<line x1="${colX[1] - 14}" y1="${top}" x2="${colX[1] - 14}" y2="${top + 44 + rows.length * rowH}" stroke="${COLORS.hairline}"/>`,
  ];
  rows.forEach((row, index) => {
    const y = top + 44 + index * rowH;
    parts.push(label(PAD + 16, y + 27, row.label, 11, COLORS.ink, '600'));
    parts.push(label(colX[0] + 12, y + 27, row.left, 11));
    parts.push(label(colX[1] + 12, y + 27, row.right, 11));
    if (index < rows.length - 1) {
      parts.push(`<line x1="${PAD}" y1="${y + rowH}" x2="${WIDTH - PAD}" y2="${y + rowH}" stroke="${COLORS.hairline}" stroke-dasharray="2 3"/>`);
    }
  });
  parts.push(label(PAD, top + 44 + rows.length * rowH + 28, 'No column is declared better: use the evidence in the question.', 10, COLORS.muted));
  return parts.join('');
}

function dataChart(spec: FallbackFigureSpec): string {
  const rng = createPcg64(spec.seed ?? 7);
  const labels = (spec.labels?.length ? spec.labels : ['Trial 1', 'Trial 2', 'Trial 3', 'Trial 4', 'Trial 5']).slice(0, 6);
  const values = (
    spec.values?.length ? spec.values : labels.map(() => 20 + rng.nextInt(80))
  ).slice(0, labels.length);
  const max = Math.max(1, ...values.map((value) => Math.abs(Number(value) || 0)));
  const plot = { x: PAD + 54, y: 120, w: WIDTH - PAD * 2 - 70, h: 200 };
  const barW = plot.w / values.length / 1.6;
  const parts = [
    `<line x1="${plot.x}" y1="${plot.y + plot.h}" x2="${plot.x + plot.w}" y2="${plot.y + plot.h}" stroke="${COLORS.ink}" stroke-width="1.5"/>`,
    `<line x1="${plot.x}" y1="${plot.y}" x2="${plot.x}" y2="${plot.y + plot.h}" stroke="${COLORS.ink}" stroke-width="1.5"/>`,
    label(plot.x - 8, plot.y + 4, 'value', 9, COLORS.muted),
  ];
  for (let tick = 0; tick <= 4; tick++) {
    const y = plot.y + plot.h - (tick / 4) * plot.h;
    parts.push(`<line x1="${plot.x - 4}" y1="${y}" x2="${plot.x + plot.w}" y2="${y}" stroke="${COLORS.hairline}" stroke-dasharray="2 4"/>`);
    parts.push(label(plot.x - 40, y + 3, String(Math.round((max / 4) * tick)), 9, COLORS.muted));
  }
  values.forEach((value, index) => {
    const h = (Math.abs(Number(value) || 0) / max) * plot.h;
    const x = plot.x + (index + 0.35) * (plot.w / values.length);
    parts.push(`<rect x="${x}" y="${plot.y + plot.h - h}" width="${barW}" height="${h}" rx="3" fill="${index % 2 ? COLORS.accent : COLORS.success}"/>`);
    parts.push(label(x, plot.y + plot.h + 16, labels[index], 9, COLORS.muted));
    parts.push(label(x, plot.y + plot.h - h - 6, String(Math.round(Number(value) || 0)), 9, COLORS.ink, '600'));
  });
  parts.push(label(plot.x, plot.y + plot.h + 40, 'Same scale for every series. Units are stated in the question.', 10, COLORS.muted));
  return parts.join('');
}

function infographic(spec: FallbackFigureSpec): string {
  const callouts = (spec.labels?.length ? spec.labels : ['Input', 'Constraint', 'Trade-off', 'Outcome']).slice(0, 6);
  const cx = WIDTH / 2;
  const cy = 228;
  const parts = [
    `<circle cx="${cx}" cy="${cy}" r="62" fill="${COLORS.accentSoft}" stroke="${COLORS.accent}" stroke-width="2"/>`,
    label(cx - 34, cy - 2, 'SYSTEM', 11, COLORS.accent, '700'),
    label(cx - 34, cy + 14, spec.labels?.[0] ? truncate(spec.labels[0], 12) : 'focus', 10, COLORS.ink),
  ];
  callouts.forEach((callout, index) => {
    const angle = (index / callouts.length) * Math.PI * 2 - Math.PI / 2;
    const anchorX = cx + Math.cos(angle) * 62;
    const anchorY = cy + Math.sin(angle) * 62;
    const boxW = 172;
    const boxH = 44;
    const boxX = Math.cos(angle) >= 0 ? cx + 120 : cx - 120 - boxW;
    const boxY = Math.max(112, Math.min(HEIGHT - 92, cy + Math.sin(angle) * 112 - boxH / 2));
    parts.push(`<line x1="${anchorX}" y1="${anchorY}" x2="${Math.cos(angle) >= 0 ? boxX : boxX + boxW}" y2="${boxY + boxH / 2}" stroke="${COLORS.hairline}" stroke-width="1.2"/>`);
    parts.push(`<circle cx="${anchorX}" cy="${anchorY}" r="3" fill="${COLORS.accent}"/>`);
    parts.push(box(boxX, boxY, boxW, boxH));
    wrap(callout, 26, 2).forEach((line, lineIndex) => {
      parts.push(label(boxX + 10, boxY + 18 + lineIndex * 14, line, 10, COLORS.ink, lineIndex === 0 ? '600' : '400'));
    });
    parts.push(label(boxX + 10, boxY + 38, index % 2 ? 'quantified' : 'qualitative', 8, COLORS.muted));
  });
  return parts.join('');
}

function mapScene(spec: FallbackFigureSpec): string {
  const rng = createPcg64(spec.seed ?? 11);
  const places = (spec.labels?.length ? spec.labels : ['Origin', 'Midpoint', 'Destination']).slice(0, 4);
  const points = places.map((_, index) => ({
    x: 120 + index * ((WIDTH - 240) / Math.max(1, places.length - 1)) + rng.nextInt(24) - 12,
    y: 210 + rng.nextInt(90) - 45,
  }));
  const parts = [
    box(PAD, 104, WIDTH - PAD * 2, 220, '#F8FAFC'),
    `<path d="M ${PAD} 190 C 180 140, 260 280, 420 210 S 560 170, ${WIDTH - PAD} 230" fill="none" stroke="${COLORS.hairline}" stroke-width="1.4"/>`,
    `<path d="M ${PAD} 250 C 170 300, 300 180, 450 260 S 580 220, ${WIDTH - PAD} 280" fill="none" stroke="${COLORS.hairline}" stroke-width="1.4"/>`,
  ];
  for (let index = 0; index < points.length - 1; index++) {
    parts.push(arrow(points[index].x, points[index].y, points[index + 1].x, points[index + 1].y));
  }
  points.forEach((point, index) => {
    parts.push(`<circle cx="${point.x}" cy="${point.y}" r="8" fill="${index === 0 ? COLORS.success : index === points.length - 1 ? COLORS.warning : COLORS.accent}"/>`);
    parts.push(label(point.x - 26, point.y - 16, places[index], 10, COLORS.ink, '600'));
  });
  parts.push(`<line x1="${WIDTH - PAD - 90}" y1="300" x2="${WIDTH - PAD - 10}" y2="300" stroke="${COLORS.ink}" stroke-width="2"/>`);
  parts.push(label(WIDTH - PAD - 90, 294, 'scale', 8, COLORS.muted));
  parts.push(`<polygon points="${WIDTH - PAD - 30},118 ${WIDTH - PAD - 36},132 ${WIDTH - PAD - 24},132" fill="${COLORS.ink}"/>`);
  parts.push(label(WIDTH - PAD - 36, 144, 'N', 9, COLORS.muted));
  return parts.join('');
}

function technicalDiagram(spec: FallbackFigureSpec): string {
  const labels = (spec.labels?.length ? spec.labels : ['component', 'input', 'output']).slice(0, 5);
  const parts = [
    box(240, 150, 160, 120, COLORS.panel),
    `<rect x="270" y="178" width="100" height="34" rx="4" fill="${COLORS.accentSoft}" stroke="${COLORS.accent}"/>`,
    label(286, 199, 'apparatus', 10, COLORS.accent, '600'),
    `<circle cx="260" cy="250" r="10" fill="${COLORS.success}"/>`,
    `<circle cx="380" cy="250" r="10" fill="${COLORS.warning}"/>`,
  ];
  labels.forEach((entry, index) => {
    const right = index % 2 === 0;
    const y = 140 + index * 46;
    const x = right ? 424 : 120;
    parts.push(`<line x1="${right ? 400 : 240}" y1="${Math.min(260, y + 10)}" x2="${x}" y2="${y}" stroke="${COLORS.hairline}" stroke-width="1.2"/>`);
    parts.push(`<circle cx="${right ? 400 : 240}" cy="${Math.min(260, y + 10)}" r="3" fill="${COLORS.ink}"/>`);
    parts.push(label(right ? x : x - 4, y - 6, entry, 10, COLORS.ink, '600'));
  });
  parts.push(arrow(150, 320, 240, 320));
  parts.push(arrow(400, 320, 490, 320));
  parts.push(label(150, 340, 'input', 9, COLORS.muted));
  parts.push(label(470, 340, 'output', 9, COLORS.muted));
  return parts.join('');
}

export function renderFallbackFigureSvg(spec: FallbackFigureSpec): string {
  const parts = [header(spec)];
  switch (spec.kind) {
    case 'process_flow':
      parts.push(processFlow(spec));
      break;
    case 'comparison_matrix':
      parts.push(comparisonMatrix(spec));
      break;
    case 'data_chart':
      parts.push(dataChart(spec));
      break;
    case 'annotated_infographic':
      parts.push(infographic(spec));
      break;
    case 'map_scene':
      parts.push(mapScene(spec));
      break;
    case 'technical_diagram':
    default:
      parts.push(technicalDiagram(spec));
      break;
  }
  parts.push(
    `<text x="${PAD}" y="${HEIGHT - 14}" font-family="Helvetica, Arial, sans-serif" font-size="8" fill="${COLORS.muted}">Papertrail deterministic figure · ${escapeXml(truncate(spec.title, 70))}</text>`,
  );
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}" role="img" aria-label="${escapeXml(truncate(spec.title, 120))}">${parts.join('')}</svg>`;
}

/** Data URL the browser and PDF exporters can consume directly. */
export function renderFallbackFigureDataUrl(spec: FallbackFigureSpec): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(renderFallbackFigureSvg(spec))}`;
}
