/**
 * Deterministic SVG technical diagram engine.
 *
 * Academic figures are drawn from structured specs - never from a raster image
 * model. The output is a pure string: same spec, same SVG. Labels are escaped,
 * numbers are clamped, and unsupported input returns structured issues instead
 * of throwing.
 */

export type DiagramKind =
  | 'axes_chart'
  | 'free_body'
  | 'incline'
  | 'conical_pendulum'
  | 'circuit'
  | 'geometry';

export interface DiagramPoint {
  x: number;
  y: number;
}

export interface DiagramSeries {
  name: string;
  points: DiagramPoint[];
  kind?: 'line' | 'bar' | 'dashed';
}

export interface DiagramForce {
  label: string;
  angleDeg: number;
  magnitude: number;
}

export interface DiagramSpec {
  kind: DiagramKind;
  title?: string;
  caption?: string;
  /** Accessible long description rendered as <desc> and aria-describedby. */
  ariaDescription?: string;
  width?: number;
  height?: number;
  xLabel?: string;
  yLabel?: string;
  xUnit?: string;
  yUnit?: string;
  series?: DiagramSeries[];
  annotations?: Array<{ x: number; y: number; text: string }>;
  angleDeg?: number;
  forces?: DiagramForce[];
  bodyLabel?: string;
  circuit?: Array<{ kind: 'battery' | 'resistor' | 'bulb' | 'switch'; label: string }>;
  geometry?: Array<{ kind: 'triangle' | 'circle' | 'rectangle'; label?: string; x?: number; y?: number; w?: number; h?: number; r?: number }>;
}

export interface DiagramRenderResult {
  ok: boolean;
  svg: string;
  width: number;
  height: number;
  issues: string[];
}

const PAD = 54;
const DEFAULT_WIDTH = 640;
const DEFAULT_HEIGHT = 400;
const MAX_POINTS = 240;

function escapeXml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function num(value: unknown, fallback = 0): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function tickLabel(value: number): string {
  const rounded = Math.round(value * 100) / 100;
  return String(rounded);
}

function polar(origin: { x: number; y: number }, angleDeg: number, length: number) {
  const rad = (angleDeg * Math.PI) / 180;
  return { x: origin.x + Math.cos(rad) * length, y: origin.y - Math.sin(rad) * length };
}

function arrow(x1: number, y1: number, x2: number, y2: number, color: string, label?: string): string {
  const id = `ah_${Math.round(x1)}_${Math.round(y1)}_${Math.round(x2)}_${Math.round(y2)}`;
  const labelX = x2 + (x2 - x1) * 0.08;
  const labelY = y2 + (y2 - y1) * 0.08;
  return [
    `<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="${color}" stroke-width="2.2" marker-end="url(#${id})" />`,
    `<defs><marker id="${id}" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z" fill="${color}" /></marker></defs>`,
    label
      ? `<text x="${labelX.toFixed(1)}" y="${labelY.toFixed(1)}" font-size="12" font-weight="600" fill="currentColor">${escapeXml(label)}</text>`
      : '',
  ].join('');
}

function axesChart(spec: DiagramSpec, width: number, height: number, issues: string[]): string {
  const series = (spec.series || []).slice(0, 8).map((item) => ({
    ...item,
    points: (item.points || []).filter((point) => Number.isFinite(Number(point.x)) && Number.isFinite(Number(point.y))).slice(0, MAX_POINTS),
  }));
  const all = series.flatMap((item) => item.points);
  if (!all.length) {
    issues.push('axes_chart needs at least one finite data point.');
    return '';
  }
  const xs = all.map((point) => num(point.x));
  const ys = all.map((point) => num(point.y));
  const xMin = Math.min(...xs);
  const xMax = Math.max(...xs);
  const yMin = Math.min(0, ...ys);
  const yMax = Math.max(...ys);
  const xSpan = xMax - xMin || 1;
  const ySpan = yMax - yMin || 1;
  const plotW = width - PAD * 2;
  const plotH = height - PAD * 2;
  const sx = (x: number) => PAD + ((x - xMin) / xSpan) * plotW;
  const sy = (y: number) => height - PAD - ((y - yMin) / ySpan) * plotH;

  const grid = Array.from({ length: 5 }, (_, i) => {
    const fx = i / 4;
    const x = PAD + fx * plotW;
    const y = height - PAD - fx * plotH;
    return [
      `<line x1="${x.toFixed(1)}" y1="${PAD}" x2="${x.toFixed(1)}" y2="${height - PAD}" stroke="currentColor" stroke-opacity="0.12" />`,
      `<text x="${x.toFixed(1)}" y="${height - PAD + 16}" text-anchor="middle" font-size="10" fill="currentColor" opacity="0.7">${tickLabel(xMin + fx * xSpan)}</text>`,
      `<line x1="${PAD}" y1="${y.toFixed(1)}" x2="${width - PAD}" y2="${y.toFixed(1)}" stroke="currentColor" stroke-opacity="0.12" />`,
      `<text x="${PAD - 8}" y="${(y + 3).toFixed(1)}" text-anchor="end" font-size="10" fill="currentColor" opacity="0.7">${tickLabel(yMin + fx * ySpan)}</text>`,
    ].join('');
  }).join('');

  const colors = ['var(--action, #b88635)', 'var(--green, #2f7d5b)', 'var(--danger, #a12d35)', 'var(--muted, #6b5d52)'];
  const paths = series.map((item, index) => {
    const color = colors[index % colors.length];
    if (item.kind === 'bar') {
      const barWidth = Math.max(3, plotW / Math.max(8, item.points.length * 3));
      return item.points
        .map((point) => `<rect x="${(sx(num(point.x)) - barWidth / 2).toFixed(1)}" y="${sy(num(point.y)).toFixed(1)}" width="${barWidth.toFixed(1)}" height="${(height - PAD - sy(num(point.y))).toFixed(1)}" fill="${color}" opacity="0.75" />`)
        .join('');
    }
    const d = item.points.map((point, i) => `${i === 0 ? 'M' : 'L'} ${sx(num(point.x)).toFixed(1)} ${sy(num(point.y)).toFixed(1)}`).join(' ');
    return `<path d="${d}" fill="none" stroke="${color}" stroke-width="2.4" ${item.kind === 'dashed' ? 'stroke-dasharray="6 4"' : ''} stroke-linejoin="round" stroke-linecap="round" />`;
  }).join('');

  const legend = series.map((item, index) =>
    `<g transform="translate(${width - PAD - 120},${PAD + index * 16})"><rect width="10" height="10" rx="2" fill="${colors[index % colors.length]}" /><text x="15" y="9" font-size="11" fill="currentColor">${escapeXml(item.name)}</text></g>`,
  ).join('');

  const annotations = (spec.annotations || []).slice(0, 10).map((note) =>
    `<text x="${sx(num(note.x)).toFixed(1)}" y="${sy(num(note.y)).toFixed(1)}" font-size="10.5" font-style="italic" fill="currentColor" opacity="0.85">${escapeXml(note.text)}</text>`,
  ).join('');

  return [
    `<line x1="${PAD}" y1="${height - PAD}" x2="${width - PAD}" y2="${height - PAD}" stroke="currentColor" stroke-width="1.6" />`,
    `<line x1="${PAD}" y1="${PAD}" x2="${PAD}" y2="${height - PAD}" stroke="currentColor" stroke-width="1.6" />`,
    grid,
    paths,
    annotations,
    legend,
    `<text x="${width / 2}" y="${height - 14}" text-anchor="middle" font-size="11.5" fill="currentColor">${escapeXml(spec.xLabel || 'x')}${spec.xUnit ? ` (${escapeXml(spec.xUnit)})` : ''}</text>`,
    `<text transform="translate(14 ${height / 2}) rotate(-90)" text-anchor="middle" font-size="11.5" fill="currentColor">${escapeXml(spec.yLabel || 'y')}${spec.yUnit ? ` (${escapeXml(spec.yUnit)})` : ''}</text>`,
  ].join('');
}

function freeBody(spec: DiagramSpec, width: number, height: number): string {
  const cx = width / 2;
  const cy = height / 2;
  const angle = clamp(num(spec.angleDeg, 0), 0, 80);
  const incline = spec.kind === 'incline';
  const rad = (angle * Math.PI) / 180;
  const base = incline
    ? `<line x1="80" y1="${height - 90}" x2="${width - 60}" y2="${height - 90}" stroke="currentColor" stroke-width="1.8" />` +
      `<line x1="${cx - 160}" y1="${height - 90}" x2="${cx + 80}" y2="${height - 90 - Math.tan(rad) * 240}" stroke="currentColor" stroke-width="1.8" />` +
      `<path d="M ${cx - 120} ${height - 90} A 60 60 0 0 0 ${cx - 120 + Math.cos(rad) * 60} ${height - 90 - Math.sin(rad) * 60}" fill="none" stroke="currentColor" stroke-width="1.2" />` +
      `<text x="${cx - 108}" y="${height - 100}" font-size="11" fill="currentColor">${angle}°</text>`
    : '';
  const body = incline
    ? `<g transform="translate(${cx} ${cy}) rotate(${-angle})"><rect x="-38" y="-24" width="76" height="48" rx="6" fill="none" stroke="currentColor" stroke-width="2" /><text x="0" y="4" text-anchor="middle" font-size="12" fill="currentColor">${escapeXml(spec.bodyLabel || 'm')}</text></g>`
    : `<rect x="${cx - 42}" y="${cy - 26}" width="84" height="52" rx="8" fill="none" stroke="currentColor" stroke-width="2" /><text x="${cx}" y="${cy + 4}" text-anchor="middle" font-size="12" fill="currentColor">${escapeXml(spec.bodyLabel || 'm')}</text>`;
  const forces = (spec.forces || []).slice(0, 8).map((force, index) => {
    const length = clamp(num(force.magnitude, 1) * 26, 26, 120);
    const end = polar({ x: cx, y: cy }, num(force.angleDeg), length);
    const color = ['var(--action, #b88635)', 'var(--green, #2f7d5b)', 'var(--danger, #a12d35)', 'var(--muted, #6b5d52)'][index % 4];
    return arrow(cx, cy, end.x, end.y, color, force.label);
  }).join('');
  return base + body + forces;
}

function conicalPendulum(spec: DiagramSpec, width: number, height: number): string {
  const pivot = { x: width / 2, y: 70 };
  const angle = clamp(num(spec.angleDeg, 30), 5, 75);
  const length = 170;
  const bob = polar(pivot, -90 + angle, length);
  const bobX = pivot.x + Math.sin((angle * Math.PI) / 180) * length;
  const bobY = pivot.y + Math.cos((angle * Math.PI) / 180) * length;
  return [
    `<line x1="${pivot.x - 60}" y1="${pivot.y}" x2="${pivot.x + 60}" y2="${pivot.y}" stroke="currentColor" stroke-width="2" />`,
    `<line x1="${pivot.x}" y1="${pivot.y}" x2="${bobX.toFixed(1)}" y2="${bobY.toFixed(1)}" stroke="currentColor" stroke-width="1.8" />`,
    `<line x1="${pivot.x}" y1="${pivot.y}" x2="${pivot.x}" y2="${bobY.toFixed(1)}" stroke="currentColor" stroke-opacity="0.35" stroke-dasharray="4 4" />`,
    `<path d="M ${pivot.x} ${pivot.y + 42} A 42 42 0 0 1 ${(pivot.x + Math.sin((angle * Math.PI) / 180) * 42).toFixed(1)} ${(pivot.y + Math.cos((angle * Math.PI) / 180) * 42).toFixed(1)}" fill="none" stroke="currentColor" stroke-width="1.1" />`,
    `<text x="${pivot.x + 8}" y="${pivot.y + 54}" font-size="10.5" fill="currentColor">${angle}°</text>`,
    `<circle cx="${bobX.toFixed(1)}" cy="${bobY.toFixed(1)}" r="13" fill="none" stroke="currentColor" stroke-width="2" />`,
    arrow(bobX, bobY, bobX, bobY + 70, 'var(--danger, #a12d35)', 'mg'),
    arrow(bobX, bobY, bobX + 60, bobY - 20, 'var(--green, #2f7d5b)', 'T'),
    arrow(bobX, bobY, bobX - 55, bobY - 20, 'var(--action, #b88635)', 'Fc'),
    `<text x="${width / 2}" y="${height - 18}" text-anchor="middle" font-size="11" fill="currentColor" opacity="0.8">${escapeXml(spec.caption || 'Conical pendulum force diagram')}</text>`,
  ].join('');
}

function circuit(spec: DiagramSpec, width: number, height: number): string {
  const left = 120;
  const right = width - 120;
  const top = 110;
  const bottom = height - 110;
  const components = (spec.circuit || []).slice(0, 6);
  const loop = `<rect x="${left}" y="${top}" width="${right - left}" height="${bottom - top}" rx="8" fill="none" stroke="currentColor" stroke-width="2" />`;
  const placed = components.map((component, index) => {
    const y = top + ((index + 1) * (bottom - top)) / (components.length + 1);
    const x = left;
    if (component.kind === 'battery') {
      return `<g transform="translate(${x} ${y})"><line x1="-9" y1="-14" x2="-9" y2="14" stroke="currentColor" stroke-width="2.4" /><line x1="9" y1="-8" x2="9" y2="8" stroke="currentColor" stroke-width="2.4" /><text x="18" y="4" font-size="11" fill="currentColor">${escapeXml(component.label)}</text></g>`;
    }
    if (component.kind === 'resistor') {
      return `<g transform="translate(${x} ${y})"><rect x="-18" y="-9" width="36" height="18" fill="var(--surface, #fff)" stroke="currentColor" stroke-width="2" /><text x="24" y="4" font-size="11" fill="currentColor">${escapeXml(component.label)}</text></g>`;
    }
    if (component.kind === 'bulb') {
      return `<g transform="translate(${x} ${y})"><circle r="12" fill="var(--surface, #fff)" stroke="currentColor" stroke-width="2" /><line x1="-8" y1="-8" x2="8" y2="8" stroke="currentColor" /><line x1="-8" y1="8" x2="8" y2="-8" stroke="currentColor" /><text x="20" y="4" font-size="11" fill="currentColor">${escapeXml(component.label)}</text></g>`;
    }
    return `<g transform="translate(${x} ${y})"><line x1="-16" y1="0" x2="8" y2="-10" stroke="currentColor" stroke-width="2" /><circle cx="-18" cy="0" r="2.5" fill="currentColor" /><circle cx="10" cy="-10" r="2.5" fill="currentColor" /><text x="20" y="4" font-size="11" fill="currentColor">${escapeXml(component.label)}</text></g>`;
  }).join('');
  return loop + placed;
}

function geometry(spec: DiagramSpec, width: number, height: number): string {
  const shapes = (spec.geometry || []).slice(0, 10).map((shape) => {
    if (shape.kind === 'circle') {
      return `<circle cx="${num(shape.x, width / 2)}" cy="${num(shape.y, height / 2)}" r="${clamp(num(shape.r, 60), 4, 200)}" fill="none" stroke="currentColor" stroke-width="2" /><text x="${num(shape.x, width / 2)}" y="${num(shape.y, height / 2) + 4}" text-anchor="middle" font-size="11" fill="currentColor">${escapeXml(shape.label || '')}</text>`;
    }
    if (shape.kind === 'triangle') {
      const x = num(shape.x, 120);
      const y = num(shape.y, height - 100);
      return `<path d="M ${x} ${y} L ${x + 180} ${y} L ${x} ${y - 140} Z" fill="none" stroke="currentColor" stroke-width="2" /><text x="${x + 60}" y="${y - 8}" font-size="11" fill="currentColor">${escapeXml(shape.label || '')}</text>`;
    }
    return `<rect x="${num(shape.x, 140)}" y="${num(shape.y, 120)}" width="${clamp(num(shape.w, 160), 20, 300)}" height="${clamp(num(shape.h, 100), 20, 240)}" fill="none" stroke="currentColor" stroke-width="2" /><text x="${num(shape.x, 140) + 8}" y="${num(shape.y, 120) + 18}" font-size="11" fill="currentColor">${escapeXml(shape.label || '')}</text>`;
  }).join('');
  return shapes;
}

/** Renders a spec into a self-contained, sanitized inline SVG. */
export function renderDiagramSvg(spec: DiagramSpec): DiagramRenderResult {
  const issues: string[] = [];
  const width = clamp(Math.round(num(spec.width, DEFAULT_WIDTH)), 280, 1200);
  const height = clamp(Math.round(num(spec.height, DEFAULT_HEIGHT)), 220, 800);
  const supported: DiagramKind[] = ['axes_chart', 'free_body', 'incline', 'conical_pendulum', 'circuit', 'geometry'];
  if (!supported.includes(spec.kind)) {
    return { ok: false, svg: '', width, height, issues: [`Unsupported diagram kind: ${String(spec.kind)}`] };
  }

  let body = '';
  if (spec.kind === 'axes_chart') body = axesChart(spec, width, height, issues);
  else if (spec.kind === 'incline') body = freeBody({ ...spec, kind: 'incline' }, width, height);
  else if (spec.kind === 'free_body') body = freeBody(spec, width, height);
  else if (spec.kind === 'conical_pendulum') body = conicalPendulum(spec, width, height);
  else if (spec.kind === 'circuit') body = circuit(spec, width, height);
  else body = geometry(spec, width, height);

  if (!body) {
    issues.push('The diagram has nothing to draw.');
    return { ok: false, svg: '', width, height, issues };
  }

  const ariaDescription = String(spec.ariaDescription || '').trim();
  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="100%" role="img" aria-label="${escapeXml(spec.title || spec.caption || spec.kind.replace(/_/g, ' '))}"${ariaDescription ? ' aria-describedby="diagram-desc"' : ''} style="color: var(--ink, #1f1a16); background: var(--surface, transparent); font-family: var(--ui-font, system-ui); height: auto; max-width: 100%">`,
    `<title>${escapeXml(spec.title || spec.caption || spec.kind)}</title>`,
    ariaDescription ? `<desc id="diagram-desc">${escapeXml(ariaDescription)}</desc>` : '',
    spec.title ? `<text x="${width / 2}" y="26" text-anchor="middle" font-size="14" font-weight="700" fill="currentColor">${escapeXml(spec.title)}</text>` : '',
    body,
    spec.caption && spec.kind !== 'conical_pendulum'
      ? `<text x="${width / 2}" y="${height - 10}" text-anchor="middle" font-size="10.5" fill="currentColor" opacity="0.75">${escapeXml(spec.caption)}</text>`
      : '',
    `</svg>`,
  ].join('');
  return { ok: issues.length === 0, svg, width, height, issues };
}
