export function messageOf(error: unknown): string {
  if (error && typeof error === 'object' && 'message' in error && typeof (error as any).message === 'string') {
    return (error as any).message;
  }
  return 'Something went wrong. Please try again.';
}

export async function withTimeout<T>(promise: Promise<T>, milliseconds: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(message)), milliseconds);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export function initials(name = ''): string {
  return (
    name
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase())
      .join('') || 'P'
  );
}

export function activeAttemptKey(userId: string, assessmentId?: string) {
  return 'papertrail:active-attempt:' + userId + (assessmentId ? ':' + assessmentId : '');
}

export function attemptDraftKey(attemptId: string) {
  return 'papertrail:attempt-draft:' + attemptId;
}

export function localCardsKey(userId: string) {
  return 'papertrail:study-cards:' + userId;
}

export function localChatKey(userId: string) {
  return 'papertrail:ai-chat:' + userId;
}

export function displayPreferencesKey(userId: string) {
  return 'papertrail:display:' + userId;
}

export function activeTabKey(userId: string) {
  return 'papertrail:active-tab:' + userId;
}

export function readLocalJson<T = any>(key: string): T | null {
  try {
    return JSON.parse(window.localStorage.getItem(key) || 'null');
  } catch {
    return null;
  }
}

export function writeLocalJson(key: string, value: unknown): boolean {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

export function removeLocalValue(key: string) {
  try {
    window.localStorage.removeItem(key);
  } catch {}
}

export interface DisplayPrefs {
  textSize: string;
  lineSpacing: string;
  contrast: string;
  typeface: string;
  palette: string;
  customPaletteId?: string | null;
  readingRuler?: boolean;
  ttsRate?: number;
  calmTimer?: boolean;
  paceHint?: boolean;
}

export const DISPLAY_DEFAULTS: DisplayPrefs = {
  textSize: 'regular',
  lineSpacing: 'comfortable',
  contrast: 'standard',
  typeface: 'sans',
  palette: 'espresso-gold',
  customPaletteId: null,
  readingRuler: false,
  ttsRate: 0.95,
  calmTimer: false,
  paceHint: false,
};

const LEGACY_PALETTE_MAP: Record<string, string> = {
  'roseberry-mint': 'espresso-gold',
  'sea-glass': 'coastal-copper-mix',
  'citron-mint': 'verdant-mulberry-mix',
  'terracotta-sage': 'terracotta-harbor-light',
  'iris-obsidian': 'prussian-jade-dark',
  sunrise: 'terracotta-harbor-light',
  lilac: 'velvet-moss-dark',
  night: 'espresso-gold',
};

const VALID_PALETTES = new Set([
  'espresso-gold',
  'oxford-ink',
  'botanical-archive',
  'burgundy-library',
  'nordic-midnight',
  'graphite-studio',
  'emerald-charcoal',
  'linen-navy',
  'terracotta-harbor-light',
  'slate-amber',
  'cobalt-chalk',
  'velvet-moss-dark',
  'petrol-copper-dark',
  'prussian-jade-dark',
  'botanical-plum-dark',
  'atelier-slate-mix',
  'coastal-copper-mix',
  'nordic-sage-mix',
  'verdant-mulberry-mix',
  'editorial-ink',
]);

export function normalizePalette(value?: string): string {
  if (!value) return 'espresso-gold';
  if (VALID_PALETTES.has(value)) return value;
  return LEGACY_PALETTE_MAP[value] || 'espresso-gold';
}

export function saveDisplayPreferences(userId: string, preferences: DisplayPrefs) {
  const normalizedPalette = normalizePalette(preferences.palette);
  const cleanPrefs = { ...preferences, palette: normalizedPalette };
  writeLocalJson(displayPreferencesKey(userId), cleanPrefs);
  try {
    window.localStorage.setItem('papertrail:last-palette', normalizedPalette);
  } catch {}
  const root = document.documentElement;
  root.dataset.appTextSize = cleanPrefs.textSize || 'regular';
  root.dataset.appSpacing = cleanPrefs.lineSpacing || 'comfortable';
  root.dataset.appContrast = cleanPrefs.contrast || 'standard';
  root.dataset.appTypeface = cleanPrefs.typeface || 'sans';
  root.dataset.appReadingRuler = cleanPrefs.readingRuler ? 'on' : 'off';
  root.dataset.appPalette = normalizedPalette;
  if (typeof window !== 'undefined') {
    const activeDirect =
      readLocalJson<any>('papertrail_active_theme_v1') ||
      readLocalJson<any>('app_custom_theme_v1') ||
      readLocalJson<any>('papertrail_active_theme');
    if (cleanPrefs.customPaletteId) {
      const saved = [
        ...(readLocalJson<any[]>(`papertrail:custom-palettes:${userId}`) || []),
        ...(readLocalJson<any[]>('papertrail_saved_palettes') || []),
      ];
      const found =
        (activeDirect?.id === cleanPrefs.customPaletteId ? activeDirect : null) ||
        saved.find((p) => p?.id === cleanPrefs.customPaletteId) ||
        activeDirect;
      if (found) {
        import('./customPaletteEngine.ts').then(({ applyCustomPaletteToDom }) => {
          applyCustomPaletteToDom(found);
        }).catch(() => {});
      }
    } else if (root.dataset.appCustomPalette || root.dataset.customPalette) {
      if (!activeDirect) {
        import('./customPaletteEngine.ts').then(({ applyCustomPaletteToDom }) => {
          applyCustomPaletteToDom(null);
        }).catch(() => {});
        import('./hybridPaletteEngine.ts').then(({ applySemanticPaletteToDom }) => {
          applySemanticPaletteToDom(null);
        }).catch(() => {});
      }
    }
    window.dispatchEvent(new CustomEvent('papertrail:display-prefs', { detail: cleanPrefs }));
  }
}

const MAX_IMAGE_UPLOAD_BYTES = 25 * 1024 * 1024;

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Could not read the selected file.'));
    reader.readAsDataURL(file);
  });
}

export async function compressImageToDataUrl(file: File): Promise<string> {
  if (!file.type.startsWith('image/')) {
    throw new Error('Select a PNG, JPG, GIF, WebP, or SVG image.');
  }
  if (file.size > MAX_IMAGE_UPLOAD_BYTES) {
    throw new Error('Choose an image smaller than 25 MB.');
  }

  if (file.type === 'image/svg+xml') {
    const svgText = await file.text();
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgText)}`;
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () =>
        reject(
          new Error(
            'Could not decode this image. If it is a HEIC/HEIF photo, export it as JPG or PNG first.',
          ),
        );
      el.src = objectUrl;
    });

    // Small images keep their original format (and GIF animation).
    if (file.size <= 1.2 * 1024 * 1024 && (img.width <= 1400 || file.type === 'image/gif')) {
      return await readFileAsDataUrl(file);
    }

    const maxWidth = 1600;
    const scale = img.width > maxWidth ? maxWidth / img.width : 1;
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.width * scale));
    canvas.height = Math.max(1, Math.round(img.height * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas image processing is unavailable.');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const quality = file.type === 'image/png' ? undefined : 0.82;
    const outType = file.type === 'image/png' ? 'image/png' : 'image/jpeg';
    return canvas.toDataURL(outType, quality);
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export async function extractStudyFileText(file: File | null | undefined): Promise<string> {
  if (!file) throw new Error('Choose a file first.');
  const filename = file.name.toLowerCase();
  let text = '';
  if (/\.(txt|md|csv)$/.test(filename)) {
    text = await file.text();
  } else if (filename.endsWith('.docx')) {
    const mammoth = await import('mammoth/mammoth.browser');
    const extracted = await mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() });
    text = extracted.value;
  } else if (filename.endsWith('.pdf')) {
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const worker = await import('pdfjs-dist/legacy/build/pdf.worker.mjs?url');
    pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
    const document = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
    if (document.numPages > 60) {
      throw new Error('This file has more than 60 pages. Split it into a smaller set of notes first.');
    }
    const pages: string[] = [];
    for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber += 1) {
      const page = await document.getPage(pageNumber);
      const content = await page.getTextContent();
      pages.push(content.items.map((item: any) => item.str || '').join(' '));
    }
    text = pages.join('\n\n');
  } else {
    throw new Error('Use a text, Markdown, CSV, PDF, or DOCX file.');
  }
  const cleaned = text.replace(/\u0000/g, '').replace(/\s+/g, ' ').trim();
  if (cleaned.length < 80) {
    throw new Error('There is not enough selectable text in this file. Scanned images need OCR before they can be used.');
  }
  return cleaned.slice(0, 18000);
}
