/**
 * Unified figure pipeline for PDF exports.
 *
 * Inline SVG, SVG data URLs and raster data URLs are normalised into one
 * canonical asset, sanitised for print, aspect-fit into a bounding box, and
 * planned in keep-together blocks so a figure can never be split from its
 * question stem or caption. Student/teacher copy isolation is enforced here:
 * teacher-only figure layers are stripped before a student PDF sees them.
 */

import type { PdfContentPolicy } from './pdfThemeTokens.ts';

export type FigureSourceKind = 'inline_svg' | 'svg_data_url' | 'raster_data_url' | 'remote_url' | 'unsupported';

export interface FigureAssetInput {
  id?: string;
  source: string;
  caption?: string;
  altText?: string;
  width?: number;
  height?: number;
  role?: 'stimulus' | 'diagram' | 'chart' | 'infographic' | 'markscheme' | 'table';
  teacherOnly?: boolean;
}

export interface NormalizedFigureAsset {
  id: string;
  kind: FigureSourceKind;
  mime: string;
  dataUrl: string;
  width: number;
  height: number;
  aspectRatio: number;
  caption: string;
  altText: string;
  role: string;
  teacherOnly: boolean;
  printable: boolean;
  issues: string[];
}

export interface FigureBox {
  x: number;
  y: number;
  width: number;
  height: number;
  scaledWidth: number;
  scaledHeight: number;
}

const MAX_FIGURE_BYTES = 8 * 1024 * 1024;
const RASTER_MIMES = new Set(['image/png', 'image/jpeg', 'image/jpg', 'image/webp']);

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function parseDataUrl(source: string): { mime: string; payload: string; base64: boolean } | null {
  const match = String(source ?? '').match(/^data:([^;,]+)(;[^,]*)?,(.*)$/s);
  if (!match) return null;
  return { mime: match[1].toLowerCase(), payload: match[3], base64: /;base64/i.test(match[2] ?? '') };
}

/**
 * Removes active content from SVG before it can reach a PDF renderer.
 * `data-teacher-only` groups are stripped when the copy is student-facing.
 */
export function sanitizeSvgForPrint(
  svg: string,
  options: { stripTeacherOnly?: boolean } = {},
): { svg: string; removed: string[] } {
  const removed: string[] = [];
  let out = String(svg ?? '');
  out = out.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, () => {
    removed.push('script');
    return '';
  });
  out = out.replace(/<foreignObject\b[^>]*>[\s\S]*?<\/foreignObject>/gi, () => {
    removed.push('foreignObject');
    return '';
  });
  out = out.replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*')/gi, () => {
    removed.push('event handler');
    return '';
  });
  out = out.replace(/(href|xlink:href)\s*=\s*("|')javascript:[^"']*\2/gi, () => {
    removed.push('javascript href');
    return '';
  });
  if (options.stripTeacherOnly) {
    out = out.replace(/<g\b[^>]*data-teacher-only[^>]*>[\s\S]*?<\/g>/gi, () => {
      removed.push('teacher-only group');
      return '';
    });
  }
  return { svg: out, removed: [...new Set(removed)] };
}

function svgDimensions(svg: string): { width: number; height: number } | null {
  const viewBox = svg.match(/viewBox\s*=\s*["']([^"']+)["']/i)?.[1];
  if (viewBox) {
    const parts = viewBox.trim().split(/[\s,]+/).map(Number);
    if (parts.length === 4 && parts[2] > 0 && parts[3] > 0) return { width: parts[2], height: parts[3] };
  }
  const width = Number(svg.match(/\bwidth\s*=\s*["']([\d.]+)/i)?.[1]);
  const height = Number(svg.match(/\bheight\s*=\s*["']([\d.]+)/i)?.[1]);
  if (width > 0 && height > 0) return { width, height };
  return null;
}

export function normalizeFigureAsset(input: FigureAssetInput): NormalizedFigureAsset {
  const source = String(input?.source ?? '').trim();
  const id = String(input?.id ?? 'figure').slice(0, 120) || 'figure';
  const issues: string[] = [];
  let kind: FigureSourceKind = 'unsupported';
  let mime = '';
  let dataUrl = '';
  let width = Math.max(0, Number(input?.width) || 0);
  let height = Math.max(0, Number(input?.height) || 0);

  if (/^<svg[\s>]/i.test(source)) {
    const { svg, removed } = sanitizeSvgForPrint(source);
    if (removed.length) issues.push(`Removed active SVG content: ${removed.join(', ')}.`);
    kind = 'inline_svg';
    mime = 'image/svg+xml';
    dataUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
    const dimensions = svgDimensions(svg);
    if (dimensions) {
      width = width || dimensions.width;
      height = height || dimensions.height;
    }
  } else {
    const parsed = parseDataUrl(source);
    if (parsed && parsed.mime === 'image/svg+xml') {
      let svg = '';
      try {
        svg = parsed.base64
          ? new TextDecoder().decode(Uint8Array.from(atob(parsed.payload), (char) => char.charCodeAt(0)))
          : decodeURIComponent(parsed.payload);
      } catch {
        issues.push('The SVG data URL could not be decoded.');
      }
      const { svg: clean, removed } = sanitizeSvgForPrint(svg);
      if (removed.length) issues.push(`Removed active SVG content: ${removed.join(', ')}.`);
      kind = 'svg_data_url';
      mime = 'image/svg+xml';
      dataUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(clean)}`;
      const dimensions = svgDimensions(clean);
      if (dimensions) {
        width = width || dimensions.width;
        height = height || dimensions.height;
      }
    } else if (parsed && RASTER_MIMES.has(parsed.mime)) {
      kind = 'raster_data_url';
      mime = parsed.mime === 'image/jpg' ? 'image/jpeg' : parsed.mime;
      dataUrl = source;
    } else if (/^https?:\/\//i.test(source)) {
      kind = 'remote_url';
      issues.push('Remote figures must be inlined as data URLs before PDF export.');
    } else if (source) {
      issues.push('Unsupported figure source (expected inline SVG, an image data URL or an https URL).');
    }
  }

  if (dataUrl.length > MAX_FIGURE_BYTES) {
    issues.push(`Figure exceeds the ${Math.round(MAX_FIGURE_BYTES / 1024 / 1024)} MiB print budget.`);
    dataUrl = '';
  }
  if (!width || !height) {
    width = 640;
    height = 400;
    if (kind !== 'unsupported') issues.push('Figure dimensions were unknown; assumed 640x400.');
  }
  const aspectRatio = Math.round((width / height) * 10_000) / 10_000;
  const caption = String(input?.caption ?? '').trim().slice(0, 300);
  const altText = String(input?.altText ?? '').trim().slice(0, 300) || caption;

  return {
    id,
    kind,
    mime,
    dataUrl,
    width,
    height,
    aspectRatio,
    caption,
    altText,
    role: String(input?.role ?? 'stimulus'),
    teacherOnly: Boolean(input?.teacherOnly),
    printable: Boolean(dataUrl) && kind !== 'remote_url' && kind !== 'unsupported',
    issues,
  };
}

export function normalizeFigureAssets(inputs: FigureAssetInput[]): {
  assets: NormalizedFigureAsset[];
  issues: string[];
} {
  const assets = (inputs ?? []).map(normalizeFigureAsset);
  return { assets, issues: assets.flatMap((asset) => asset.issues.map((issue) => `${asset.id}: ${issue}`)) };
}

/** Student copies never receive teacher-only or markscheme figures. */
export function figureVisibleForPolicy(asset: NormalizedFigureAsset, policy: PdfContentPolicy): boolean {
  if (!asset.printable) return false;
  if (asset.teacherOnly && !policy.markscheme) return false;
  if (asset.role === 'markscheme' && !policy.markscheme) return false;
  return true;
}

/** Aspect-ratio-preserving, centered fit inside a print bounding box. */
export function fitFigureBox(
  asset: Pick<NormalizedFigureAsset, 'aspectRatio'>,
  container: { x?: number; y?: number; width: number; height: number },
  padding = 0,
): FigureBox {
  const pad = Math.max(0, padding);
  const x = Number(container.x) || 0;
  const y = Number(container.y) || 0;
  const maxWidth = Math.max(1, container.width - pad * 2);
  const maxHeight = Math.max(1, container.height - pad * 2);
  const ratio = asset.aspectRatio > 0 ? asset.aspectRatio : 1.6;
  let scaledWidth = maxWidth;
  let scaledHeight = scaledWidth / ratio;
  if (scaledHeight > maxHeight) {
    scaledHeight = maxHeight;
    scaledWidth = scaledHeight * ratio;
  }
  return {
    x: round2(x + pad + (maxWidth - scaledWidth) / 2),
    y: round2(y + pad + (maxHeight - scaledHeight) / 2),
    width: round2(container.width),
    height: round2(container.height),
    scaledWidth: round2(Math.max(1, scaledWidth)),
    scaledHeight: round2(Math.max(1, scaledHeight)),
  };
}

export interface KeepTogetherQuestion {
  questionId: string;
  label?: string;
  stemHeight: number;
  captionHeight?: number;
  figureHeights: number[];
}

export interface PlacedKeepTogetherBlock {
  questionId: string;
  label: string;
  yStart: number;
  height: number;
  pageBreakBefore: boolean;
  figureHeights: number[];
  overflow: boolean;
}

/**
 * Plans page breaks so a figure always stays with its stem and caption.
 * A block taller than a page is placed anyway and flagged, never split.
 */
export function planKeepTogetherBlocks(input: {
  questions: KeepTogetherQuestion[];
  pageContentHeight: number;
  gap?: number;
}): { blocks: PlacedKeepTogetherBlock[]; pages: number; issues: string[] } {
  const pageHeight = Math.max(1, Number(input.pageContentHeight) || 1);
  const gap = Math.max(0, Number(input.gap) || 6);
  const blocks: PlacedKeepTogetherBlock[] = [];
  const issues: string[] = [];
  let y = 0;
  let pages = 1;
  for (const question of input.questions ?? []) {
    const figureHeights = (question.figureHeights ?? []).map((height) => Math.max(0, Number(height) || 0));
    const height =
      Math.max(0, Number(question.stemHeight) || 0) +
      figureHeights.reduce((sum, entry) => sum + entry, 0) +
      Math.max(0, Number(question.captionHeight) || 0) +
      gap * figureHeights.length;
    const overflow = height > pageHeight;
    const pageBreakBefore = !overflow && y > 0 && y + height > pageHeight;
    if (pageBreakBefore) {
      pages += 1;
      y = 0;
    }
    if (overflow) {
      issues.push(`${question.questionId}: figure block is ${height}pt, taller than the ${pageHeight}pt page.`);
    }
    blocks.push({
      questionId: question.questionId,
      label: String(question.label ?? question.questionId),
      yStart: round2(y),
      height: round2(height),
      pageBreakBefore,
      figureHeights,
      overflow,
    });
    y += height + gap;
    if (y > pageHeight) {
      pages += 1;
      y = 0;
    }
  }
  return { blocks, pages, issues };
}

export interface PreparedFigure {
  ok: boolean;
  format?: 'PNG' | 'JPEG' | 'SVG';
  dataUrl?: string;
  widthPt: number;
  heightPt: number;
  caption: string;
  altText: string;
  issues: string[];
}

/**
 * Turns a normalised asset into something jsPDF can embed. SVG needs a canvas
 * rasterizer, which is injected: the browser passes `rasterizeSvgDataUrl`,
 * Node tests pass a fake or nothing.
 */
export async function prepareFigureForPdf(
  asset: NormalizedFigureAsset,
  options: {
    targetWidthPt: number;
    policy: PdfContentPolicy;
    rasterizer?: (svgDataUrl: string, widthPx: number) => Promise<string | null>;
  },
): Promise<PreparedFigure> {
  const widthPt = Math.max(1, Number(options.targetWidthPt) || 1);
  const heightPt = round2(widthPt / (asset.aspectRatio > 0 ? asset.aspectRatio : 1.6));
  const base = { widthPt, heightPt, caption: asset.caption, altText: asset.altText };
  if (!figureVisibleForPolicy(asset, options.policy)) {
    return { ...base, ok: false, issues: ['Excluded by the document content policy.'] };
  }
  if (asset.kind === 'raster_data_url') {
    return {
      ...base,
      ok: true,
      format: asset.mime === 'image/jpeg' ? 'JPEG' : 'PNG',
      dataUrl: asset.dataUrl,
      issues: asset.issues,
    };
  }
  if (asset.kind === 'inline_svg' || asset.kind === 'svg_data_url') {
    if (!options.rasterizer) {
      return { ...base, ok: false, issues: [...asset.issues, 'No SVG rasterizer is available in this environment.'] };
    }
    const png = await options.rasterizer(asset.dataUrl, Math.ceil(widthPt * 2));
    if (!png) return { ...base, ok: false, issues: [...asset.issues, 'SVG rasterization failed.'] };
    return { ...base, ok: true, format: 'PNG', dataUrl: png, issues: asset.issues };
  }
  return { ...base, ok: false, issues: asset.issues };
}

/**
 * Browser-only SVG -> PNG at 2x DPI. Returns null outside a DOM so the PDF
 * exporter keeps working in Node tests.
 */
export async function rasterizeSvgDataUrl(svgDataUrl: string, targetWidthPx: number): Promise<string | null> {
  if (typeof document === 'undefined' || typeof Image === 'undefined') return null;
  try {
    const image = new Image();
    const loaded = await new Promise<boolean>((resolve) => {
      image.onload = () => resolve(true);
      image.onerror = () => resolve(false);
      image.src = svgDataUrl;
    });
    if (!loaded) return null;
    const width = Math.max(32, Math.round(targetWidthPx) || 640);
    const ratio = image.naturalHeight > 0 ? image.naturalHeight / image.naturalWidth : 0.625;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = Math.max(1, Math.round(width * ratio));
    const context = canvas.getContext('2d');
    if (!context) return null;
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/png');
  } catch {
    return null;
  }
}
