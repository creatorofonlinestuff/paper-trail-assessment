/**
 * Structured scene stimuli for exam figures.
 *
 * Instead of shipping raw pixel rasters, the AI emits a small scene graph
 * (shapes, arrows, axes, labels, formulas) that is validated here and rendered
 * as crisp, scalable SVG. Every text field is escaped at render time, and
 * coordinates are clamped to the view box.
 */

export type SceneElement =
  | {
      type: 'shape';
      shape: 'rect' | 'circle' | 'ellipse' | 'line' | 'polygon' | 'path';
      points?: number[][];
      x?: number;
      y?: number;
      width?: number;
      height?: number;
      cx?: number;
      cy?: number;
      r?: number;
      rx?: number;
      ry?: number;
      x1?: number;
      y1?: number;
      x2?: number;
      y2?: number;
      d?: string;
      fill?: string;
      stroke?: string;
      strokeWidth?: number;
    }
  | { type: 'arrow'; from: [number, number]; to: [number, number]; label?: string }
  | {
      type: 'axis';
      x: number;
      y: number;
      length: number;
      orientation: 'horizontal' | 'vertical';
      label?: string;
      ticks?: Array<{ at: number; label?: string }>;
    }
  | { type: 'label'; x: number; y: number; text: string; anchor?: 'start' | 'middle' | 'end' }
  | { type: 'formula'; x: number; y: number; latex: string };

export interface SceneStimulus {
  version: 1;
  title?: string;
  width: number;
  height: number;
  background?: string;
  elements: SceneElement[];
}

export interface SceneValidation {
  ok: boolean;
  errors: string[];
  scene: SceneStimulus | null;
}

const MAX_ELEMENTS = 80;
const MAX_DIMENSION = 2000;
const MIN_DIMENSION = 120;
const DEFAULT_WIDTH = 640;
const DEFAULT_HEIGHT = 400;

function clamp(value: unknown, min: number, max: number, fallback: number): number {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return fallback;
  return Math.max(min, Math.min(max, numeric));
}

function safeColor(value: unknown, fallback: string): string {
  const text = String(value ?? '').trim();
  if (/^#[0-9a-f]{3,8}$/i.test(text)) return text;
  if (/^[a-z]{3,20}$/i.test(text)) return text;
  if (/^rgba?\([\d\s.,%]+\)$/i.test(text)) return text;
  return fallback;
}

function stringList(value: unknown): string[] {
  if (Array.isArray(value)) return value.map((item) => String(item));
  return [];
}

export function validateSceneStimulus(raw: unknown): SceneValidation {
  const errors: string[] = [];
  if (!raw || typeof raw !== 'object') {
    return { ok: false, errors: ['Scene must be an object.'], scene: null };
  }
  const source = raw as Record<string, any>;
  const width = clamp(source.width, MIN_DIMENSION, MAX_DIMENSION, DEFAULT_WIDTH);
  const height = clamp(source.height, MIN_DIMENSION, MAX_DIMENSION, DEFAULT_HEIGHT);
  const rawElements = Array.isArray(source.elements) ? source.elements : [];
  if (rawElements.length === 0) errors.push('Scene needs at least one element.');
  if (rawElements.length > MAX_ELEMENTS) {
    errors.push(`Scene exceeds the ${MAX_ELEMENTS}-element limit.`);
  }

  const elements: SceneElement[] = [];
  rawElements.slice(0, MAX_ELEMENTS).forEach((element: any, index: number) => {
    if (!element || typeof element !== 'object') {
      errors.push(`elements[${index}] is not an object.`);
      return;
    }
    const type = String(element.type || '').toLowerCase();
    if (type === 'label') {
      const text = String(element.text || '').slice(0, 300);
      if (!text) {
        errors.push(`elements[${index}] label has no text.`);
        return;
      }
      elements.push({
        type: 'label',
        x: clamp(element.x, 0, width, 0),
        y: clamp(element.y, 0, height, 0),
        text,
        anchor: ['start', 'middle', 'end'].includes(element.anchor) ? element.anchor : 'middle',
      });
      return;
    }
    if (type === 'formula') {
      const latex = String(element.latex || '').slice(0, 300);
      if (!latex) {
        errors.push(`elements[${index}] formula has no latex.`);
        return;
      }
      elements.push({
        type: 'formula',
        x: clamp(element.x, 0, width, 0),
        y: clamp(element.y, 0, height, 0),
        latex,
      });
      return;
    }
    if (type === 'arrow') {
      const from = Array.isArray(element.from) ? element.from : [];
      const to = Array.isArray(element.to) ? element.to : [];
      if (from.length !== 2 || to.length !== 2) {
        errors.push(`elements[${index}] arrow needs 2-point from/to.`);
        return;
      }
      elements.push({
        type: 'arrow',
        from: [clamp(from[0], 0, width, 0), clamp(from[1], 0, height, 0)],
        to: [clamp(to[0], 0, width, 0), clamp(to[1], 0, height, 0)],
        label: element.label ? String(element.label).slice(0, 120) : undefined,
      });
      return;
    }
    if (type === 'axis') {
      elements.push({
        type: 'axis',
        x: clamp(element.x, 0, width, 0),
        y: clamp(element.y, 0, height, 0),
        length: clamp(element.length, 10, Math.max(width, height), 200),
        orientation: element.orientation === 'vertical' ? 'vertical' : 'horizontal',
        label: element.label ? String(element.label).slice(0, 80) : undefined,
        ticks: Array.isArray(element.ticks)
          ? element.ticks.slice(0, 20).map((tick: any) => ({
              at: clamp(tick?.at, 0, 1, 0),
              label: tick?.label ? String(tick.label).slice(0, 40) : undefined,
            }))
          : [],
      });
      return;
    }
    if (type === 'shape') {
      const shape = String(element.shape || '').toLowerCase();
      if (!['rect', 'circle', 'ellipse', 'line', 'polygon', 'path'].includes(shape)) {
        errors.push(`elements[${index}] unsupported shape "${shape}".`);
        return;
      }
      const points = Array.isArray(element.points)
        ? element.points
            .slice(0, 100)
            .filter((point: any) => Array.isArray(point) && point.length === 2)
            .map((point: any) => [clamp(point[0], 0, width, 0), clamp(point[1], 0, height, 0)])
        : undefined;
      elements.push({
        type: 'shape',
        shape: shape as any,
        points,
        x: element.x != null ? clamp(element.x, 0, width, 0) : undefined,
        y: element.y != null ? clamp(element.y, 0, height, 0) : undefined,
        width: element.width != null ? clamp(element.width, 0, width, 0) : undefined,
        height: element.height != null ? clamp(element.height, 0, height, 0) : undefined,
        cx: element.cx != null ? clamp(element.cx, 0, width, 0) : undefined,
        cy: element.cy != null ? clamp(element.cy, 0, height, 0) : undefined,
        r: element.r != null ? clamp(element.r, 0, Math.max(width, height), 0) : undefined,
        rx: element.rx != null ? clamp(element.rx, 0, width, 0) : undefined,
        ry: element.ry != null ? clamp(element.ry, 0, height, 0) : undefined,
        x1: element.x1 != null ? clamp(element.x1, 0, width, 0) : undefined,
        y1: element.y1 != null ? clamp(element.y1, 0, height, 0) : undefined,
        x2: element.x2 != null ? clamp(element.x2, 0, width, 0) : undefined,
        y2: element.y2 != null ? clamp(element.y2, 0, height, 0) : undefined,
        d: typeof element.d === 'string' ? element.d.slice(0, 2000) : undefined,
        fill: safeColor(element.fill, 'none'),
        stroke: safeColor(element.stroke, 'currentColor'),
        strokeWidth: clamp(element.strokeWidth, 0, 20, 1.5),
      });
      return;
    }
    errors.push(`elements[${index}] has unknown type "${type}".`);
  });

  if (elements.length === 0) errors.push('No valid elements survived validation.');

  return {
    ok: errors.length === 0,
    errors,
    scene: {
      version: 1,
      title: source.title ? String(source.title).slice(0, 160) : undefined,
      width,
      height,
      background: source.background ? safeColor(source.background, 'transparent') : 'transparent',
      elements,
    },
  };
}

export function escapeSvgText(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Renders the scene to a standalone SVG string (all text escaped). */
export function renderSceneToSvg(scene: SceneStimulus): string {
  const parts: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${scene.width} ${scene.height}" width="${scene.width}" height="${scene.height}" role="img" aria-label="${escapeSvgText(scene.title || 'Exam stimulus diagram')}">`,
    `<rect x="0" y="0" width="${scene.width}" height="${scene.height}" fill="${escapeSvgText(scene.background || 'transparent')}"/>`,
  ];
  for (const element of scene.elements) {
    if (element.type === 'label') {
      parts.push(
        `<text x="${element.x}" y="${element.y}" text-anchor="${element.anchor || 'middle'}" font-family="system-ui, sans-serif" font-size="13" fill="currentColor">${escapeSvgText(element.text)}</text>`,
      );
    } else if (element.type === 'formula') {
      parts.push(
        `<text x="${element.x}" y="${element.y}" text-anchor="middle" font-family="ui-monospace, monospace" font-size="13" font-style="italic" fill="currentColor">${escapeSvgText(element.latex)}</text>`,
      );
    } else if (element.type === 'arrow') {
      const [x1, y1] = element.from;
      const [x2, y2] = element.to;
      parts.push(
        `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="currentColor" stroke-width="1.5" marker-end="url(#pt-arrow)"/>`,
      );
      if (element.label) {
        parts.push(
          `<text x="${(x1 + x2) / 2}" y="${(y1 + y2) / 2 - 6}" text-anchor="middle" font-family="system-ui, sans-serif" font-size="12" fill="currentColor">${escapeSvgText(element.label)}</text>`,
        );
      }
    } else if (element.type === 'axis') {
      const x2 = element.orientation === 'horizontal' ? element.x + element.length : element.x;
      const y2 = element.orientation === 'vertical' ? element.y + element.length : element.y;
      parts.push(
        `<line x1="${element.x}" y1="${element.y}" x2="${x2}" y2="${y2}" stroke="currentColor" stroke-width="1.5" marker-end="url(#pt-arrow)"/>`,
      );
      if (element.label) {
        parts.push(
          `<text x="${x2 + (element.orientation === 'horizontal' ? 8 : 6)}" y="${y2 - (element.orientation === 'vertical' ? 8 : 0)}" font-family="system-ui, sans-serif" font-size="12" fill="currentColor">${escapeSvgText(element.label)}</text>`,
        );
      }
      for (const tick of element.ticks || []) {
        const tx = element.orientation === 'horizontal' ? element.x + tick.at * element.length : element.x;
        const ty = element.orientation === 'vertical' ? element.y + tick.at * element.length : element.y;
        parts.push(`<circle cx="${tx}" cy="${ty}" r="2" fill="currentColor"/>`);
        if (tick.label) {
          parts.push(
            `<text x="${element.orientation === 'horizontal' ? tx : tx - 6}" y="${element.orientation === 'horizontal' ? ty + 14 : ty + 4}" text-anchor="${element.orientation === 'horizontal' ? 'middle' : 'end'}" font-family="system-ui, sans-serif" font-size="10" fill="currentColor">${escapeSvgText(tick.label)}</text>`,
          );
        }
      }
    } else if (element.type === 'shape') {
      const common = `fill="${escapeSvgText(element.fill || 'none')}" stroke="${escapeSvgText(element.stroke || 'currentColor')}" stroke-width="${element.strokeWidth ?? 1.5}"`;
      if (element.shape === 'rect') {
        parts.push(`<rect x="${element.x ?? 0}" y="${element.y ?? 0}" width="${element.width ?? 0}" height="${element.height ?? 0}" ${common}/>`);
      } else if (element.shape === 'circle') {
        parts.push(`<circle cx="${element.cx ?? 0}" cy="${element.cy ?? 0}" r="${element.r ?? 0}" ${common}/>`);
      } else if (element.shape === 'ellipse') {
        parts.push(`<ellipse cx="${element.cx ?? 0}" cy="${element.cy ?? 0}" rx="${element.rx ?? 0}" ry="${element.ry ?? 0}" ${common}/>`);
      } else if (element.shape === 'line') {
        parts.push(`<line x1="${element.x1 ?? 0}" y1="${element.y1 ?? 0}" x2="${element.x2 ?? 0}" y2="${element.y2 ?? 0}" ${common}/>`);
      } else if (element.shape === 'polygon') {
        const points = stringList(element.points?.map((point) => point.join(','))).join(' ');
        parts.push(`<polygon points="${escapeSvgText(points)}" ${common}/>`);
      } else if (element.shape === 'path') {
        parts.push(`<path d="${escapeSvgText(element.d || '')}" ${common}/>`);
      }
    }
  }
  parts.push(
    '<defs><marker id="pt-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z" fill="currentColor"/></marker></defs>',
    '</svg>',
  );
  return parts.join('');
}
