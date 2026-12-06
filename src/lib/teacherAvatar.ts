export type TeacherAvatarStyleId =
  | 'oxford-crest'
  | 'scholar-botanical'
  | 'atelier-compass'
  | 'archive-quill'
  | 'prism-lab'
  | 'meridian-globe'
  | 'classic-monogram'
  | 'custom-photo';

export interface TeacherAvatarProfile {
  styleId: TeacherAvatarStyleId;
  displayName: string;
  roleTitle: string;
  department: string;
  institution: string;
  accentHex: string;
  bgHex: string;
  monogram: string;
  signatureNote: string;
  customImageUrl?: string;
}

export interface TeacherAvatarPreset {
  id: Exclude<TeacherAvatarStyleId, 'custom-photo'>;
  label: string;
  subtitle: string;
  defaultRole: string;
  accentHex: string;
  bgHex: string;
  inkHex: string;
}

export const TEACHER_AVATAR_PRESETS: TeacherAvatarPreset[] = [
  {
    id: 'oxford-crest',
    label: 'Oxford Scholar',
    subtitle: 'Formal academic emblem',
    defaultRole: 'Senior Examiner',
    accentHex: '#1E3A5F',
    bgHex: '#EBF1F8',
    inkHex: '#10243E',
  },
  {
    id: 'scholar-botanical',
    label: 'Botanical Mentor',
    subtitle: 'Calm studio sage',
    defaultRole: 'Lead Educator',
    accentHex: '#1F5E4B',
    bgHex: '#E6F3EE',
    inkHex: '#123A2E',
  },
  {
    id: 'atelier-compass',
    label: 'STEM Architect',
    subtitle: 'Precision geometry',
    defaultRole: 'Mathematics & Physics',
    accentHex: '#0369A1',
    bgHex: '#E5F3FB',
    inkHex: '#0B3E5E',
  },
  {
    id: 'archive-quill',
    label: 'Humanities Chair',
    subtitle: 'Editorial burgundy',
    defaultRole: 'Language & Literature',
    accentHex: '#881337',
    bgHex: '#FBE8EE',
    inkHex: '#4C0519',
  },
  {
    id: 'prism-lab',
    label: 'Science Fellow',
    subtitle: 'Warm amber laboratory',
    defaultRole: 'Sciences Department',
    accentHex: '#92400E',
    bgHex: '#FEF3DC',
    inkHex: '#5A2506',
  },
  {
    id: 'meridian-globe',
    label: 'Global Context',
    subtitle: 'Slate & indigo cartography',
    defaultRole: 'Individuals & Societies',
    accentHex: '#334155',
    bgHex: '#E9EEF5',
    inkHex: '#0F172A',
  },
  {
    id: 'classic-monogram',
    label: 'Typographic Seal',
    subtitle: 'Minimalist monogram',
    defaultRole: 'Faculty Assessor',
    accentHex: '#27272A',
    bgHex: '#F1F0EE',
    inkHex: '#18181B',
  },
];

export const TEACHER_AVATAR_STORAGE_PREFIX = 'papertrail:teacher-avatar:';
export const TEACHER_AVATAR_EVENT = 'papertrail:teacher-avatar-changed';

export function deriveMonogram(name = ''): string {
  const parts = String(name || '')
    .trim()
    .replace(/^(dr\.?|prof\.?|mr\.?|ms\.?|mrs\.?|mx\.?)\s+/i, '')
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return 'ED';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function defaultTeacherAvatar(displayName = 'Faculty Educator'): TeacherAvatarProfile {
  const preset = TEACHER_AVATAR_PRESETS[0];
  return {
    styleId: preset.id,
    displayName: displayName.trim() || 'Faculty Educator',
    roleTitle: preset.defaultRole,
    department: 'Academic Assessment',
    institution: 'Papertrail Academy',
    accentHex: preset.accentHex,
    bgHex: preset.bgHex,
    monogram: deriveMonogram(displayName),
    signatureNote: 'Reviewed against current TEA & board rubric standards.',
    customImageUrl: '',
  };
}

export function normalizeTeacherAvatar(
  raw: Partial<TeacherAvatarProfile> | null | undefined,
  fallbackName = 'Faculty Educator',
): TeacherAvatarProfile {
  const base = defaultTeacherAvatar(fallbackName);
  if (!raw || typeof raw !== 'object') return base;

  const validPreset = TEACHER_AVATAR_PRESETS.find((p) => p.id === raw.styleId);
  const styleId: TeacherAvatarStyleId =
    raw.styleId === 'custom-photo' && raw.customImageUrl
      ? 'custom-photo'
      : validPreset
        ? validPreset.id
        : base.styleId;

  const displayName = String(raw.displayName || fallbackName || base.displayName).trim().slice(0, 80);
  const accentHex = /^#[0-9a-fA-F]{6}$/.test(String(raw.accentHex || ''))
    ? String(raw.accentHex)
    : validPreset?.accentHex || base.accentHex;
  const bgHex = /^#[0-9a-fA-F]{6}$/.test(String(raw.bgHex || ''))
    ? String(raw.bgHex)
    : validPreset?.bgHex || base.bgHex;
  const rawMono = String(raw.monogram || '').trim().toUpperCase().slice(0, 3);

  return {
    styleId,
    displayName,
    roleTitle: String(raw.roleTitle || validPreset?.defaultRole || base.roleTitle).trim().slice(0, 60),
    department: String(raw.department || base.department).trim().slice(0, 60),
    institution: String(raw.institution || base.institution).trim().slice(0, 80),
    accentHex,
    bgHex,
    monogram: rawMono || deriveMonogram(displayName),
    signatureNote: String(raw.signatureNote ?? base.signatureNote).trim().slice(0, 160),
    customImageUrl:
      typeof raw.customImageUrl === 'string' && raw.customImageUrl.startsWith('data:image/')
        ? raw.customImageUrl
        : '',
  };
}

export function loadTeacherAvatar(userId?: string | null, fallbackName?: string): TeacherAvatarProfile {
  const fallback = defaultTeacherAvatar(fallbackName);
  if (typeof window === 'undefined' || !window.localStorage) return fallback;
  try {
    const key = userId ? `${TEACHER_AVATAR_STORAGE_PREFIX}${userId}` : `${TEACHER_AVATAR_STORAGE_PREFIX}default`;
    const stored =
      window.localStorage.getItem(key) ||
      window.localStorage.getItem(`${TEACHER_AVATAR_STORAGE_PREFIX}active`);
    if (!stored) return fallback;
    return normalizeTeacherAvatar(JSON.parse(stored), fallbackName);
  } catch {
    return fallback;
  }
}

export function saveTeacherAvatar(userId: string | null | undefined, avatar: TeacherAvatarProfile): TeacherAvatarProfile {
  const normalized = normalizeTeacherAvatar(avatar, avatar.displayName);
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      const serialized = JSON.stringify(normalized);
      if (userId) {
        window.localStorage.setItem(`${TEACHER_AVATAR_STORAGE_PREFIX}${userId}`, serialized);
      }
      window.localStorage.setItem(`${TEACHER_AVATAR_STORAGE_PREFIX}active`, serialized);
      window.dispatchEvent(new CustomEvent(TEACHER_AVATAR_EVENT, { detail: normalized }));
    } catch {
      // Ignore storage quota restrictions
    }
  }
  return normalized;
}

export function formatTeacherByline(avatar: TeacherAvatarProfile): string {
  const parts = [avatar.displayName, avatar.roleTitle, avatar.department].filter(Boolean);
  return parts.join(' · ');
}

export function hexToRgbTuple(hex: string): [number, number, number] {
  const clean = String(hex || '').replace('#', '');
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return [30, 58, 95];
  return [
    Number.parseInt(clean.slice(0, 2), 16),
    Number.parseInt(clean.slice(2, 4), 16),
    Number.parseInt(clean.slice(4, 6), 16),
  ];
}
