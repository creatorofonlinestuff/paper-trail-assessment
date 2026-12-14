import { sanitizePdfText } from './rubricExport.ts';
import { hexToRgbTuple } from './teacherAvatar.ts';

export type AcademicEmblemId =
  | 'shield_crest'
  | 'laurel_book'
  | 'compass_seal'
  | 'classical_column'
  | 'monogram'
  | 'none';

export interface SchoolBrandingProfile {
  schoolName: string;
  departmentLine: string;
  emblemId: AcademicEmblemId;
  logoDataUrl: string;
  accentHex: string;
  showGovernanceFooter: boolean;
}

export const SCHOOL_BRANDING_STORAGE_KEY = 'papertrail:school-branding:v1';
export const SCHOOL_BRANDING_EVENT = 'papertrail:school-branding-changed';

export const ACADEMIC_EMBLEM_OPTIONS: Array<{
  id: AcademicEmblemId;
  label: string;
  description: string;
}> = [
  { id: 'shield_crest', label: 'Academy Shield', description: 'Classic quartered academic crest' },
  { id: 'laurel_book', label: 'Scholars Book', description: 'Open folio emblem for exams' },
  { id: 'compass_seal', label: 'University Seal', description: 'Circular charter & compass seal' },
  { id: 'classical_column', label: 'Civic Pillars', description: 'Classical portico column mark' },
  { id: 'monogram', label: 'School Monogram', description: 'Clean initials badge' },
  { id: 'none', label: 'Text Only', description: 'Minimal typographic letterhead' },
];

export const DEFAULT_SCHOOL_BRANDING: SchoolBrandingProfile = {
  schoolName: 'Papertrail Academic Studio',
  departmentLine: 'Department of Assessment & Curriculum · TEA Practice',
  emblemId: 'shield_crest',
  logoDataUrl: '',
  accentHex: '#1C2E4A',
  showGovernanceFooter: true,
};

const VALID_EMBLEMS = new Set<AcademicEmblemId>([
  'shield_crest',
  'laurel_book',
  'compass_seal',
  'classical_column',
  'monogram',
  'none',
]);

export function sanitizeSchoolLogoDataUrl(raw?: string | null): string {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (/^data:image\/(png|jpeg|jpg);base64,[A-Za-z0-9+/=\s]+$/i.test(s) && s.length <= 650_000) {
    return s.replace(/\s+/g, '');
  }
  return '';
}

export function schoolMonogram(schoolName: string): string {
  const clean = String(schoolName || '').replace(/[^a-zA-Z0-9\s]/g, ' ').trim();
  if (!clean) return 'PA';
  const words = clean.split(/\s+/).filter((w) => !/^(of|the|and|for|at)$/i.test(w));
  const picks = (words.length ? words : clean.split(/\s+/)).slice(0, 2);
  if (picks.length >= 2) {
    return `${picks[0][0]}${picks[1][0]}`.toUpperCase();
  }
  return picks[0].slice(0, 2).toUpperCase();
}

export function normalizeSchoolBranding(
  input?: Partial<SchoolBrandingProfile> | null,
  fallbackName?: string,
): SchoolBrandingProfile {
  const nameRaw = String(input?.schoolName ?? '').trim();
  const schoolName = (nameRaw || fallbackName || DEFAULT_SCHOOL_BRANDING.schoolName).slice(0, 90);
  const departmentLine = String(
    input?.departmentLine ?? DEFAULT_SCHOOL_BRANDING.departmentLine,
  )
    .trim()
    .slice(0, 110);
  const emblemId = VALID_EMBLEMS.has(input?.emblemId as AcademicEmblemId)
    ? (input!.emblemId as AcademicEmblemId)
    : DEFAULT_SCHOOL_BRANDING.emblemId;
  const accentRaw = String(input?.accentHex ?? '').trim().toUpperCase();
  const accentHex = /^#[0-9A-F]{6}$/.test(accentRaw) ? accentRaw : DEFAULT_SCHOOL_BRANDING.accentHex;
  const logoDataUrl = sanitizeSchoolLogoDataUrl(input?.logoDataUrl);
  const showGovernanceFooter =
    typeof input?.showGovernanceFooter === 'boolean'
      ? input.showGovernanceFooter
      : DEFAULT_SCHOOL_BRANDING.showGovernanceFooter;

  return {
    schoolName,
    departmentLine,
    emblemId,
    logoDataUrl,
    accentHex,
    showGovernanceFooter,
  };
}

export function loadSavedSchoolBranding(fallbackName?: string): SchoolBrandingProfile {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return normalizeSchoolBranding(null, fallbackName);
    }
    const raw = window.localStorage.getItem(SCHOOL_BRANDING_STORAGE_KEY);
    if (!raw) return normalizeSchoolBranding(null, fallbackName);
    const parsed = JSON.parse(raw);
    return normalizeSchoolBranding(parsed, fallbackName);
  } catch {
    return normalizeSchoolBranding(null, fallbackName);
  }
}

export function persistSchoolBranding(profile: SchoolBrandingProfile): SchoolBrandingProfile {
  const clean = normalizeSchoolBranding(profile);
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(SCHOOL_BRANDING_STORAGE_KEY, JSON.stringify(clean));
      window.dispatchEvent(new CustomEvent(SCHOOL_BRANDING_EVENT, { detail: clean }));
    }
  } catch {
    // Ignore storage quota issues safely
  }
  return clean;
}

/**
 * Resizes an uploaded PNG/JPEG/SVG/WebP logo file in-browser onto an offscreen canvas
 * and outputs a compact PNG data URL suitable for fast crisp embedding in jsPDF.
 */
export function convertLogoFileToPngDataUrl(file: File, maxDim = 220): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read the selected image file.'));
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      if (!dataUrl.startsWith('data:image/')) {
        reject(new Error('Unsupported logo file format. Please choose PNG, JPEG, WebP, or SVG.'));
        return;
      }
      const img = new Image();
      img.onerror = () => reject(new Error('Could not decode the selected logo image.'));
      img.onload = () => {
        const w = Math.max(1, img.naturalWidth || img.width || maxDim);
        const h = Math.max(1, img.naturalHeight || img.height || maxDim);
        const scale = Math.min(1, maxDim / Math.max(w, h));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(48, Math.round(w * scale));
        canvas.height = Math.max(48, Math.round(h * scale));
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Canvas context unavailable for logo resize.'));
          return;
        }
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const png = canvas.toDataURL('image/png');
        const safe = sanitizeSchoolLogoDataUrl(png);
        if (!safe) {
          reject(new Error('Processed logo image is too large. Choose a smaller image file.'));
          return;
        }
        resolve(safe);
      };
      img.src = dataUrl;
    };
    reader.readAsDataURL(file);
  });
}

/**
 * Draws either the uploaded raster school logo or a crisp built-in vector academic crest
 * directly into a jsPDF document at (x, y) within a square box of `size` points.
 */
export function drawAcademicLogoToPdf(
  doc: any,
  opts: {
    x: number;
    y: number;
    size: number;
    emblemId?: AcademicEmblemId;
    schoolName?: string;
    accentHex?: string;
    accentRgb?: [number, number, number];
    logoDataUrl?: string;
  },
): boolean {
  const { x, y, size } = opts;
  const safeLogo = sanitizeSchoolLogoDataUrl(opts.logoDataUrl);
  const rgb: [number, number, number] =
    opts.accentRgb || hexToRgbTuple(opts.accentHex || '#1C2E4A');
  const emblemId = opts.emblemId || 'shield_crest';

  if (safeLogo) {
    try {
      const format = safeLogo.startsWith('data:image/jpeg') || safeLogo.startsWith('data:image/jpg')
        ? 'JPEG'
        : 'PNG';
      doc.setFillColor(255, 255, 255);
      doc.setDrawColor(216, 222, 232);
      doc.setLineWidth(0.6);
      doc.roundedRect(x, y, size, size, 4, 4, 'FD');
      const pad = 2.5;
      doc.addImage(safeLogo, format, x + pad, y + pad, size - pad * 2, size - pad * 2, undefined, 'FAST');
      return true;
    } catch {
      // Fallback to vector crest if image decode fails
    }
  }

  if (emblemId === 'none') return false;

  const cx = x + size / 2;
  const cy = y + size / 2;

  if (emblemId === 'shield_crest') {
    // Crisp pointed heraldic shield with horizontal crest bar & chevron
    doc.setFillColor(rgb[0], rgb[1], rgb[2]);
    doc.roundedRect(x + 2, y + 1.5, size - 4, size * 0.62, 3, 3, 'F');
    doc.triangle(
      x + 2,
      y + size * 0.56,
      x + size - 2,
      y + size * 0.56,
      cx,
      y + size - 1.5,
      'F',
    );
    // Inner light border rule
    doc.setDrawColor(255, 255, 255);
    doc.setLineWidth(1.1);
    doc.line(x + 5, y + size * 0.36, x + size - 5, y + size * 0.36);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(Math.max(7.5, size * 0.28));
    doc.setTextColor(255, 255, 255);
    doc.text(sanitizePdfText(schoolMonogram(opts.schoolName || 'PA')), cx, y + size * 0.65, {
      align: 'center',
    });
    return true;
  }

  if (emblemId === 'laurel_book') {
    doc.setFillColor(246, 248, 251);
    doc.setDrawColor(rgb[0], rgb[1], rgb[2]);
    doc.setLineWidth(1.1);
    doc.roundedRect(x + 1, y + 1, size - 2, size - 2, 5, 5, 'FD');
    // Open folio pages
    doc.setFillColor(rgb[0], rgb[1], rgb[2]);
    doc.rect(x + size * 0.18, y + size * 0.28, size * 0.29, size * 0.44, 'F');
    doc.rect(x + size * 0.53, y + size * 0.28, size * 0.29, size * 0.44, 'F');
    doc.setDrawColor(255, 255, 255);
    doc.setLineWidth(0.8);
    doc.line(x + size * 0.23, y + size * 0.42, x + size * 0.41, y + size * 0.42);
    doc.line(x + size * 0.23, y + size * 0.54, x + size * 0.41, y + size * 0.54);
    doc.line(x + size * 0.58, y + size * 0.42, x + size * 0.76, y + size * 0.42);
    doc.line(x + size * 0.58, y + size * 0.54, x + size * 0.76, y + size * 0.54);
    return true;
  }

  if (emblemId === 'compass_seal') {
    const r = size * 0.45;
    doc.setFillColor(255, 255, 255);
    doc.setDrawColor(rgb[0], rgb[1], rgb[2]);
    doc.setLineWidth(1.4);
    doc.circle(cx, cy, r, 'FD');
    doc.setLineWidth(0.7);
    doc.circle(cx, cy, r * 0.74, 'S');
    // Compass star / diamond
    doc.setFillColor(rgb[0], rgb[1], rgb[2]);
    doc.triangle(cx, cy - r * 0.52, cx - r * 0.18, cy, cx + r * 0.18, cy, 'F');
    doc.triangle(cx, cy + r * 0.52, cx - r * 0.18, cy, cx + r * 0.18, cy, 'F');
    return true;
  }

  if (emblemId === 'classical_column') {
    doc.setFillColor(247, 249, 252);
    doc.setDrawColor(rgb[0], rgb[1], rgb[2]);
    doc.setLineWidth(1);
    doc.roundedRect(x + 1, y + 1, size - 2, size - 2, 4, 4, 'FD');
    doc.setFillColor(rgb[0], rgb[1], rgb[2]);
    // Pediment + 3 columns + base plinth
    doc.triangle(cx, y + size * 0.16, x + size * 0.18, y + size * 0.34, x + size * 0.82, y + size * 0.34, 'F');
    doc.rect(x + size * 0.24, y + size * 0.38, size * 0.1, size * 0.36, 'F');
    doc.rect(x + size * 0.45, y + size * 0.38, size * 0.1, size * 0.36, 'F');
    doc.rect(x + size * 0.66, y + size * 0.38, size * 0.1, size * 0.36, 'F');
    doc.rect(x + size * 0.18, y + size * 0.77, size * 0.64, size * 0.09, 'F');
    return true;
  }

  // monogram badge
  doc.setFillColor(rgb[0], rgb[1], rgb[2]);
  doc.roundedRect(x + 1, y + 1, size - 2, size - 2, 5, 5, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(Math.max(8, size * 0.36));
  doc.setTextColor(255, 255, 255);
  doc.text(sanitizePdfText(schoolMonogram(opts.schoolName || 'PA')), cx, cy + size * 0.12, {
    align: 'center',
  });
  return true;
}
