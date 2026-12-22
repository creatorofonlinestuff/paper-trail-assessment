/**
 * Printable PT-XXXX-XXXX invite slips and CSV roster export.
 *
 * Every colour, type size and page metric comes from `pdfThemeTokens.ts`, so
 * a slip reads like the rest of the Editorial Ink documents. Codes are only
 * ever rendered from the in-memory mint response - the server stores hashes.
 */

import { sanitizePdfText } from '../rubricExport.ts';
import {
  PDF_THEME_TOKENS,
  hexToPdfRgb,
  pdfTokenColor,
  type PdfRgbTuple,
} from './pdfThemeTokens.ts';

export interface RosterSlipEntry {
  classId: string;
  code: string;
  identityMode: string;
  expiresAtMs: number;
  emailDomains?: string[];
}

const MODE_LABELS: Record<string, string> = {
  anonymous_code: 'Anonymous code',
  institutional_email: 'Institutional email',
  adaptive_hybrid: 'Hybrid claim + email',
};

function pdfDate(ms: number): string {
  const date = new Date(ms);
  if (Number.isNaN(date.getTime())) return 'No expiry';
  return date.toISOString().slice(0, 10);
}

function csvCell(value: unknown): string {
  const text = String(value ?? '');
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** CSV of the minted codes; the caller must treat it as a secret. */
export function rosterSlipsToCsv(entries: RosterSlipEntry[]): string {
  const rows = [
    ['class_id', 'join_code', 'identity_mode', 'expires_at', 'email_domains'],
    ...entries.map((entry) => [
      entry.classId,
      entry.code,
      entry.identityMode,
      new Date(entry.expiresAtMs).toISOString(),
      (entry.emailDomains ?? []).join(' '),
    ]),
  ];
  return rows.map((row) => row.map(csvCell).join(',')).join('\r\n');
}

interface SlipPalette {
  ink: PdfRgbTuple;
  muted: PdfRgbTuple;
  hairline: PdfRgbTuple;
  accent: PdfRgbTuple;
  surface: PdfRgbTuple;
  canvas: PdfRgbTuple;
}

function slipPalette(): SlipPalette {
  return {
    ink: pdfTokenColor('ink.primary'),
    muted: pdfTokenColor('ink.muted'),
    hairline: pdfTokenColor('hairline.strong'),
    accent: pdfTokenColor('accent.strong'),
    surface: pdfTokenColor('surface.elevated'),
    canvas: pdfTokenColor('surface.canvas'),
  };
}

export async function generateClassRosterSlipsPdf(
  entries: RosterSlipEntry[],
  options: { institutionName?: string; joinUrl?: string } = {},
): Promise<{ bytes: Uint8Array; filename: string }> {
  const { jsPDF } = await import('jspdf');
  const doc = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'a4' });
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const margin = PDF_THEME_TOKENS.page.margin;
  const palette = slipPalette();
  const FONT = PDF_THEME_TOKENS.typography.family.ui;
  const SIZE = PDF_THEME_TOKENS.typography.size;
  const contentW = pageW - margin * 2;
  const columns = 2;
  const gap = PDF_THEME_TOKENS.spacing.lg;
  const slipW = (contentW - gap * (columns - 1)) / columns;
  const slipH = 150;
  const rowsPerPage = Math.max(1, Math.floor((pageH - margin * 2 - 40) / (slipH + gap)));
  const perPage = columns * rowsPerPage;
  const joinUrl = options.joinUrl || 'papertrail';

  const safeEntries = (Array.isArray(entries) ? entries : []).filter((entry) => entry && entry.code);
  if (safeEntries.length === 0) throw new Error('No invite codes to export.');

  safeEntries.forEach((entry, index) => {
    const slot = index % perPage;
    if (index > 0 && slot === 0) doc.addPage();
    const row = Math.floor(slot / columns);
    const column = slot % columns;
    const x = margin + column * (slipW + gap);
    const y = margin + 22 + row * (slipH + gap);

    doc.setFillColor(...palette.surface);
    doc.setDrawColor(...palette.hairline);
    doc.setLineWidth(0.75);
    doc.roundedRect(x, y, slipW, slipH, 5, 5, 'FD');
    doc.setLineDashPattern([2, 2], 0);
    doc.line(x + 8, y + slipH - 18, x + slipW - 8, y + slipH - 18);
    doc.setLineDashPattern([], 0);

    doc.setTextColor(...palette.accent);
    doc.setFont(FONT, 'bold');
    doc.setFontSize(SIZE.label);
    doc.text(sanitizePdfText('PAPERTRAIL EXAM ADMISSION'), x + 12, y + 18);

    doc.setTextColor(...palette.ink);
    doc.setFont(FONT, 'bold');
    doc.setFontSize(SIZE.heading);
    doc.text(sanitizePdfText(entry.classId || 'Class'), x + 12, y + 34);

    doc.setTextColor(...palette.muted);
    doc.setFont(FONT, 'normal');
    doc.setFontSize(SIZE.caption);
    doc.text(
      sanitizePdfText(`${MODE_LABELS[entry.identityMode] || entry.identityMode}  ·  expires ${pdfDate(entry.expiresAtMs)}`),
      x + 12,
      y + 46,
    );

    doc.setFillColor(...palette.canvas);
    doc.setDrawColor(...palette.hairline);
    doc.roundedRect(x + 12, y + 56, slipW - 24, 34, 4, 4, 'FD');
    doc.setTextColor(...palette.ink);
    doc.setFont(FONT, 'bold');
    doc.setFontSize(15);
    doc.text(sanitizePdfText(entry.code), x + 20, y + 78);

    doc.setTextColor(...palette.muted);
    doc.setFont(FONT, 'normal');
    doc.setFontSize(SIZE.caption);
    doc.text(sanitizePdfText(`Join at ${joinUrl}`), x + 12, y + 104);
    doc.text(sanitizePdfText('Enter this code once. Do not share it.'), x + 12, y + 114);
    if (entry.emailDomains && entry.emailDomains.length > 0) {
      doc.text(sanitizePdfText(`Allowed domain: ${entry.emailDomains.join(', ')}`), x + 12, y + 124);
    }
    doc.setTextColor(...palette.ink);
    doc.setFont(FONT, 'bold');
    doc.setFontSize(SIZE.label);
    doc.text(sanitizePdfText(options.institutionName || 'Papertrail'), x + 12, y + slipH - 6);
  });

  doc.setProperties({ title: 'Papertrail class invite slips', creator: 'Papertrail' });
  const bytes = new Uint8Array(doc.output('arraybuffer') as ArrayBuffer);
  return { bytes, filename: `papertrail-invite-slips-${safeEntries.length}.pdf` };
}
