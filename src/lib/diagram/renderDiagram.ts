/**
 * Deterministic SVG rendering for diagram specs.
 *
 * Pure and synchronous: the same spec always produces byte-identical SVG, so
 * results can be content-addressed and cached safely. All text is escaped.
 */

import { escapeSvgText } from '../sceneStimulus.ts';
import { DEFAULT_DIAGRAM_PALETTE, type DiagramSpec } from './diagramSpec.ts';

const FONT = 'font-family="Segoe UI, Arial, sans-serif"';
const INK = '#1B2430';
const MUTED = '#5D6B64';
const GRID = '#DDE3DF';

function palette(spec: DiagramSpec): string[] {
  return spec.palette && spec.palette.length ? spec.palette : DEFAULT_DIAGRAM_PALETTE;
}

function round(value: number): number {
  return Math.round(value * 100) / 100;
}

function frame(spec: DiagramSpec, body: string): string {
  const title = escapeSvgText(spec.title || defaultTitle(spec));
  const description = escapeSvgText(spec.description || 'Assessment diagram');
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${spec.width}" height="${spec.height}" viewBox="0 0 ${spec.width} ${spec.height}" role="img">`,
    `<title>${title}</title>`,
    `<desc>${description}</desc>`,
    `<rect width="100%" height="100%" fill="#FFFFFF"/>`,
    `<text x="${spec.width / 2}" y="26" text-anchor="middle" ${FONT} font-size="15" font-weight="700" fill="${INK}">${title}</text>`,
    body,
    '</svg>',
  ].join('');
}

function defaultTitle(spec: DiagramSpec): string {
  switch (spec.kind) {
    case 'bar_chart':
      return 'Bar chart';
    case 'line_chart':
      return 'Line chart';
    case 'flowchart':
      return 'Process flowchart';
    case 'geometry':
      return 'Geometry figure';
    case 'venn':
      return 'Venn diagram';
    default:
      return 'Concept map';
  }
}

function emptyNote(spec: DiagramSpec, message: string): string {
  return frame(spec, `<text x="${spec.width / 2}" y="${spec.height / 2}" text-anchor="middle" ${FONT} font-size="13" fill="${MUTED}">${escapeSvgText(message)}</text>`);
}

function renderBarChart(spec: DiagramSpec): string {
  const values = (spec.values || []).slice(0, 12);
  if (!values.length) return emptyNote(spec, 'Add values to draw a bar chart.');
  const labels = (spec.labels || []).slice(0, values.length);
  const width = spec.width;
  const height = spec.height;
  const padL = 56;
  const padR = 20;
  const padT = 48;
  const padB = 44;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;
  const max = Math.max(...values, 0);
  const min = Math.min(...values, 0);
  const span = max - min || 1;
  const colors = palette(spec);
  const parts: string[] = [];

  for (let step = 0; step <= 4; step += 1) {
    const y = padT + (plotH / 4) * step;
    const value = max - (span / 4) * step;
    parts.push(`<line x1="${padL}" y1="${round(y)}" x2="${width - padR}" y2="${round(y)}" stroke="${GRID}" stroke-width="1"/>`);
    parts.push(`<text x="${padL - 8}" y="${round(y + 4)}" text-anchor="end" ${FONT} font-size="10" fill="${MUTED}">${escapeSvgText(value.toFixed(0))}</text>`);
  }

  const slot = plotW / values.length;
  values.forEach((value, index) => {
    const x = padL + slot * index + slot * 0.2;
    const barW = slot * 0.6;
    const zeroY = padT + plotH * (1 - (0 - min) / span);
    const valueY = padT + plotH * (1 - (value - min) / span);
    const y = Math.min(zeroY, valueY);
    const h = Math.max(1, Math.abs(zeroY - valueY));
    parts.push(`<rect x="${round(x)}" y="${round(y)}" width="${round(barW)}" height="${round(h)}" rx="4" fill="${colors[index % colors.length]}"/>`);
    parts.push(`<text x="${round(x + barW / 2)}" y="${height - padB + 16}" text-anchor="middle" ${FONT} font-size="10" fill="${MUTED}">${escapeSvgText(labels[index] || `Item ${index + 1}`)}</text>`);
    parts.push(`<text x="${round(x + barW / 2)}" y="${round(y - 5)}" text-anchor="middle" ${FONT} font-size="10" fill="${INK}">${escapeSvgText(String(value))}</text>`);
  });

  parts.push(`<line x1="${padL}" y1="${round(padT + plotH * (1 - (0 - min) / span))}" x2="${width - padR}" y2="${round(padT + plotH * (1 - (0 - min) / span))}" stroke="${INK}" stroke-width="1.5"/>`);
  return frame(spec, parts.join(''));
}

function renderLineChart(spec: DiagramSpec): string {
  const values = (spec.values || []).slice(0, 24);
  if (values.length < 2) return emptyNote(spec, 'Add at least two values to draw a line chart.');
  const labels = (spec.labels || []).slice(0, values.length);
  const width = spec.width;
  const height = spec.height;
  const padL = 56;
  const padR = 24;
  const padT = 48;
  const padB = 44;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;
  const max = Math.max(...values);
  const min = Math.min(...values);
  const span = max - min || 1;
  const color = palette(spec)[0];

  const coords = values.map((value, index) => ({
    x: padL + (plotW / Math.max(1, values.length - 1)) * index,
    y: padT + plotH * (1 - (value - min) / span),
  }));

  const parts: string[] = [];
  for (let step = 0; step <= 4; step += 1) {
    const y = padT + (plotH / 4) * step;
    const value = max - (span / 4) * step;
    parts.push(`<line x1="${padL}" y1="${round(y)}" x2="${width - padR}" y2="${round(y)}" stroke="${GRID}" stroke-width="1"/>`);
    parts.push(`<text x="${padL - 8}" y="${round(y + 4)}" text-anchor="end" ${FONT} font-size="10" fill="${MUTED}">${escapeSvgText(value.toFixed(1))}</text>`);
  }
  parts.push(`<polyline fill="none" stroke="${color}" stroke-width="3" stroke-linejoin="round" points="${coords.map((point) => `${round(point.x)},${round(point.y)}`).join(' ')}"/>`);
  coords.forEach((point, index) => {
    parts.push(`<circle cx="${round(point.x)}" cy="${round(point.y)}" r="4" fill="${color}"/>`);
    if (labels[index]) {
      parts.push(`<text x="${round(point.x)}" y="${height - padB + 16}" text-anchor="middle" ${FONT} font-size="10" fill="${MUTED}">${escapeSvgText(labels[index])}</text>`);
    }
  });
  parts.push(`<line x1="${padL}" y1="${padT + plotH}" x2="${width - padR}" y2="${padT + plotH}" stroke="${INK}" stroke-width="1.5"/>`);
  return frame(spec, parts.join(''));
}

interface LaidOutNode {
  id: string;
  label: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

function layoutNodes(spec: DiagramSpec): LaidOutNode[] {
  const nodes = spec.nodes?.length
    ? spec.nodes
    : (spec.labels || []).map((label, index) => ({ id: `n${index + 1}`, label }));
  const columns = nodes.length > 6 ? 3 : nodes.length > 3 ? 2 : 1;
  const rows = Math.ceil(nodes.length / columns);
  const top = 52;
  const usableW = spec.width - 60;
  const usableH = spec.height - top - 24;
  const cellW = usableW / columns;
  const cellH = usableH / Math.max(1, rows);
  const boxW = Math.min(180, cellW - 16);
  const boxH = Math.min(52, cellH - 14);
  return nodes.map((node, index) => {
    const column = index % columns;
    const row = Math.floor(index / columns);
    return {
      id: node.id,
      label: node.label || node.id,
      x: 30 + cellW * column + (cellW - boxW) / 2,
      y: top + cellH * row + (cellH - boxH) / 2,
      w: boxW,
      h: boxH,
    };
  });
}

function arrow(from: LaidOutNode, to: LaidOutNode, color: string): string {
  const x1 = from.x + from.w / 2;
  const y1 = from.y + from.h / 2;
  const x2 = to.x + to.w / 2;
  const y2 = to.y + to.h / 2;
  const angle = Math.atan2(y2 - y1, x2 - x1);
  const head = 7;
  const hx = x2 - Math.cos(angle) * (to.w / 2 + 6);
  const hy = y2 - Math.sin(angle) * (to.h / 2 + 6);
  const left = `${hx - Math.cos(angle - Math.PI / 6) * head},${hy - Math.sin(angle - Math.PI / 6) * head}`;
  const right = `${hx - Math.cos(angle + Math.PI / 6) * head},${hy - Math.sin(angle + Math.PI / 6) * head}`;
  return [
    `<line x1="${round(x1)}" y1="${round(y1)}" x2="${round(hx)}" y2="${round(hy)}" stroke="${color}" stroke-width="1.6"/>`,
    `<polygon points="${round(hx)},${round(hy)} ${left} ${right}" fill="${color}"/>`,
  ].join('');
}

function renderFlowchart(spec: DiagramSpec): string {
  const laid = layoutNodes(spec);
  if (!laid.length) return emptyNote(spec, 'Add nodes to draw a flowchart.');
  const colors = palette(spec);
  const byId = new Map(laid.map((node) => [node.id, node]));
  const parts: string[] = [];
  for (const edge of spec.edges || []) {
    const from = byId.get(edge.from);
    const to = byId.get(edge.to);
    if (from && to) parts.push(arrow(from, to, MUTED));
  }
  laid.forEach((node, index) => {
    parts.push(
      `<rect x="${round(node.x)}" y="${round(node.y)}" width="${round(node.w)}" height="${round(node.h)}" rx="9" fill="${colors[index % colors.length]}" opacity="0.14" stroke="${colors[index % colors.length]}" stroke-width="1.5"/>`,
    );
    parts.push(
      `<text x="${round(node.x + node.w / 2)}" y="${round(node.y + node.h / 2 + 4)}" text-anchor="middle" ${FONT} font-size="11.5" font-weight="600" fill="${INK}">${escapeSvgText(node.label.slice(0, 28))}</text>`,
    );
  });
  return frame(spec, parts.join(''));
}

function renderGeometry(spec: DiagramSpec): string {
  const color = palette(spec)[0];
  const cx = spec.width / 2;
  const top = 70;
  const baseY = spec.height - 46;
  const half = Math.min(spec.width / 2 - 60, 150);
  const labels = (spec.labels || ['A', 'B', 'C']).slice(0, 3);
  const radius = Math.max(8, Math.min(half / 2, Number(spec.values?.[0]) || half / 2));
  const parts = [
    `<polygon points="${round(cx)},${top} ${round(cx - half)},${baseY} ${round(cx + half)},${baseY}" fill="none" stroke="${color}" stroke-width="2.5"/>`,
    `<circle cx="${round(cx)}" cy="${round((top + baseY * 2) / 3)}" r="${round(radius)}" fill="none" stroke="${palette(spec)[1] || color}" stroke-width="1.8" stroke-dasharray="5 4"/>`,
    `<text x="${round(cx)}" y="${top - 10}" text-anchor="middle" ${FONT} font-size="12" fill="${INK}">${escapeSvgText(labels[0])}</text>`,
    `<text x="${round(cx - half - 14)}" y="${baseY + 6}" text-anchor="middle" ${FONT} font-size="12" fill="${INK}">${escapeSvgText(labels[1])}</text>`,
    `<text x="${round(cx + half + 14)}" y="${baseY + 6}" text-anchor="middle" ${FONT} font-size="12" fill="${INK}">${escapeSvgText(labels[2])}</text>`,
  ];
  return frame(spec, parts.join(''));
}

function renderVenn(spec: DiagramSpec): string {
  const colors = palette(spec);
  const labels = (spec.labels || ['Set A', 'Set B']).slice(0, 2);
  const counts = (spec.values || []).slice(0, 3);
  const cy = spec.height / 2 + 10;
  const cx = spec.width / 2;
  const r = Math.min(spec.width / 4 - 20, spec.height / 3);
  const offset = r * 0.55;
  const parts = [
    `<circle cx="${round(cx - offset)}" cy="${round(cy)}" r="${round(r)}" fill="${colors[0]}" opacity="0.22" stroke="${colors[0]}" stroke-width="2"/>`,
    `<circle cx="${round(cx + offset)}" cy="${round(cy)}" r="${round(r)}" fill="${colors[1] || colors[0]}" opacity="0.22" stroke="${colors[1] || colors[0]}" stroke-width="2"/>`,
    `<text x="${round(cx - offset)}" y="${round(cy - r - 10)}" text-anchor="middle" ${FONT} font-size="12" font-weight="600" fill="${INK}">${escapeSvgText(labels[0])}</text>`,
    `<text x="${round(cx + offset)}" y="${round(cy - r - 10)}" text-anchor="middle" ${FONT} font-size="12" font-weight="600" fill="${INK}">${escapeSvgText(labels[1])}</text>`,
    counts[0] != null ? `<text x="${round(cx - offset - r / 2)}" y="${round(cy + 4)}" text-anchor="middle" ${FONT} font-size="12" fill="${INK}">${escapeSvgText(String(counts[0]))}</text>` : '',
    counts[1] != null ? `<text x="${round(cx)}" y="${round(cy + 4)}" text-anchor="middle" ${FONT} font-size="12" fill="${INK}">${escapeSvgText(String(counts[1]))}</text>` : '',
    counts[2] != null ? `<text x="${round(cx + offset + r / 2)}" y="${round(cy + 4)}" text-anchor="middle" ${FONT} font-size="12" fill="${INK}">${escapeSvgText(String(counts[2]))}</text>` : '',
  ];
  return frame(spec, parts.join(''));
}

function renderConceptMap(spec: DiagramSpec): string {
  const nodes = spec.nodes?.length
    ? spec.nodes
    : (spec.labels || []).map((label, index) => ({ id: `n${index + 1}`, label }));
  if (!nodes.length) return emptyNote(spec, 'Add concepts to draw a concept map.');
  const colors = palette(spec);
  const cx = spec.width / 2;
  const cy = spec.height / 2 + 12;
  const radius = Math.max(60, Math.min(spec.width, spec.height) / 2 - 70);
  const placed = nodes.slice(0, 10).map((node, index, list) => {
    const angle = (Math.PI * 2 * index) / Math.max(1, list.length) - Math.PI / 2;
    return { id: node.id, label: node.label || node.id, x: cx + Math.cos(angle) * radius, y: cy + Math.sin(angle) * radius };
  });
  const byId = new Map(placed.map((node) => [node.id, node]));
  const parts: string[] = [];
  for (const edge of spec.edges || []) {
    const from = byId.get(edge.from);
    const to = byId.get(edge.to);
    if (!from || !to) continue;
    parts.push(`<line x1="${round(from.x)}" y1="${round(from.y)}" x2="${round(to.x)}" y2="${round(to.y)}" stroke="${GRID}" stroke-width="2"/>`);
    if (edge.label) {
      parts.push(`<text x="${round((from.x + to.x) / 2)}" y="${round((from.y + to.y) / 2 - 4)}" text-anchor="middle" ${FONT} font-size="9.5" fill="${MUTED}">${escapeSvgText(edge.label)}</text>`);
    }
  }
  placed.forEach((node, index) => {
    parts.push(`<circle cx="${round(node.x)}" cy="${round(node.y)}" r="34" fill="${colors[index % colors.length]}" opacity="0.16" stroke="${colors[index % colors.length]}" stroke-width="1.8"/>`);
    parts.push(`<text x="${round(node.x)}" y="${round(node.y + 4)}" text-anchor="middle" ${FONT} font-size="10.5" font-weight="600" fill="${INK}">${escapeSvgText(node.label.slice(0, 22))}</text>`);
  });
  return frame(spec, parts.join(''));
}

export function renderDiagram(spec: DiagramSpec): { svg: string; bytes: number } {
  let svg = '';
  switch (spec.kind) {
    case 'bar_chart':
      svg = renderBarChart(spec);
      break;
    case 'line_chart':
      svg = renderLineChart(spec);
      break;
    case 'flowchart':
      svg = renderFlowchart(spec);
      break;
    case 'geometry':
      svg = renderGeometry(spec);
      break;
    case 'venn':
      svg = renderVenn(spec);
      break;
    case 'concept_map':
      svg = renderConceptMap(spec);
      break;
    default:
      svg = emptyNote(spec, 'Unknown diagram kind.');
  }
  return { svg, bytes: new TextEncoder().encode(svg).length };
}
