import React, { useEffect, useState } from 'react';
import { Check, ImagePlus, RotateCcw, Trash2, UserCheck } from 'lucide-react';
import {
  TEACHER_AVATAR_EVENT,
  TEACHER_AVATAR_PRESETS,
  TeacherAvatarProfile,
  TeacherAvatarStyleId,
  defaultTeacherAvatar,
  deriveMonogram,
  loadTeacherAvatar,
  saveTeacherAvatar,
} from '../lib/teacherAvatar';
import { compressImageToDataUrl } from '../lib/storageUtils';
import { Button, Field } from './UI';

export function useTeacherAvatar(userId?: string | null, fallbackName?: string): TeacherAvatarProfile {
  const [avatar, setAvatar] = useState<TeacherAvatarProfile>(() =>
    loadTeacherAvatar(userId, fallbackName),
  );

  useEffect(() => {
    setAvatar(loadTeacherAvatar(userId, fallbackName));
  }, [userId, fallbackName]);

  useEffect(() => {
    const onChange = (ev: Event) => {
      const detail = (ev as CustomEvent<TeacherAvatarProfile>)?.detail;
      if (detail) setAvatar(detail);
      else setAvatar(loadTeacherAvatar(userId, fallbackName));
    };
    window.addEventListener(TEACHER_AVATAR_EVENT, onChange);
    return () => window.removeEventListener(TEACHER_AVATAR_EVENT, onChange);
  }, [userId, fallbackName]);

  return avatar;
}

export function TeacherAvatarGlyph({
  avatar,
  size = 36,
  className = '',
}: {
  avatar: TeacherAvatarProfile;
  size?: number;
  className?: string;
}) {
  if (avatar.styleId === 'custom-photo' && avatar.customImageUrl) {
    return (
      <span
        className={`teacher-avatar-glyph ${className}`}
        style={{
          width: size,
          height: size,
          borderColor: avatar.accentHex,
          background: avatar.bgHex,
        }}
        aria-hidden="true"
      >
        <img
          src={avatar.customImageUrl}
          alt={avatar.displayName}
          referrerPolicy="no-referrer"
          style={{ width: '100%', height: '100%', objectFit: 'cover', borderRadius: 'inherit' }}
        />
      </span>
    );
  }

  const fg = avatar.accentHex || '#1E3A5F';
  const bg = avatar.bgHex || '#EBF1F8';
  const mono = avatar.monogram || deriveMonogram(avatar.displayName);

  const renderEmblem = (styleId: TeacherAvatarStyleId) => {
    switch (styleId) {
      case 'oxford-crest':
        return (
          <svg viewBox="0 0 40 40" width={size} height={size} aria-hidden="true">
            <rect width="40" height="40" rx="10" fill={bg} />
            <path
              d="M20 6L31 10.5V20.5C31 27 26.2 31.8 20 34C13.8 31.8 9 27 9 20.5V10.5L20 6Z"
              fill={fg}
              fillOpacity="0.14"
              stroke={fg}
              strokeWidth="1.8"
            />
            <text
              x="20"
              y="23.5"
              textAnchor="middle"
              fill={fg}
              fontSize="11"
              fontWeight="700"
              fontFamily="Georgia, serif"
            >
              {mono}
            </text>
          </svg>
        );
      case 'scholar-botanical':
        return (
          <svg viewBox="0 0 40 40" width={size} height={size} aria-hidden="true">
            <rect width="40" height="40" rx="10" fill={bg} />
            <circle cx="20" cy="20" r="13" fill="none" stroke={fg} strokeWidth="1.5" strokeDasharray="2 2" />
            <path
              d="M12 27C14 19 20 13 28 12C27 20 21 26 12 27Z"
              fill={fg}
              fillOpacity="0.16"
              stroke={fg}
              strokeWidth="1.6"
            />
            <path d="M12 27L22 17" stroke={fg} strokeWidth="1.4" strokeLinecap="round" />
            <text
              x="26"
              y="30"
              textAnchor="middle"
              fill={fg}
              fontSize="8.5"
              fontWeight="800"
            >
              {mono}
            </text>
          </svg>
        );
      case 'atelier-compass':
        return (
          <svg viewBox="0 0 40 40" width={size} height={size} aria-hidden="true">
            <rect width="40" height="40" rx="10" fill={bg} />
            <circle cx="20" cy="20" r="12.5" stroke={fg} strokeWidth="1.5" fill="none" />
            <path d="M20 8L27 30M20 8L13 30M15.5 23.5H24.5" stroke={fg} strokeWidth="1.7" strokeLinecap="round" />
            <circle cx="20" cy="11.5" r="2.2" fill={fg} />
          </svg>
        );
      case 'archive-quill':
        return (
          <svg viewBox="0 0 40 40" width={size} height={size} aria-hidden="true">
            <rect width="40" height="40" rx="10" fill={bg} />
            <rect x="6" y="6" width="28" height="28" rx="6" fill="none" stroke={fg} strokeWidth="1.5" />
            <path d="M12 29H28" stroke={fg} strokeWidth="1.4" strokeLinecap="round" />
            <text
              x="20"
              y="23"
              textAnchor="middle"
              fill={fg}
              fontSize="13"
              fontWeight="700"
              fontStyle="italic"
              fontFamily="Georgia, serif"
            >
              {mono}
            </text>
          </svg>
        );
      case 'prism-lab':
        return (
          <svg viewBox="0 0 40 40" width={size} height={size} aria-hidden="true">
            <rect width="40" height="40" rx="10" fill={bg} />
            <polygon
              points="20,7 32,29 8,29"
              fill={fg}
              fillOpacity="0.14"
              stroke={fg}
              strokeWidth="1.7"
              strokeLinejoin="round"
            />
            <text
              x="20"
              y="25.5"
              textAnchor="middle"
              fill={fg}
              fontSize="9.5"
              fontWeight="800"
            >
              {mono}
            </text>
          </svg>
        );
      case 'meridian-globe':
        return (
          <svg viewBox="0 0 40 40" width={size} height={size} aria-hidden="true">
            <rect width="40" height="40" rx="10" fill={bg} />
            <circle cx="20" cy="20" r="12" fill="none" stroke={fg} strokeWidth="1.6" />
            <ellipse cx="20" cy="20" rx="6" ry="12" fill="none" stroke={fg} strokeWidth="1.2" strokeOpacity="0.65" />
            <line x1="8" y1="20" x2="32" y2="20" stroke={fg} strokeWidth="1.2" strokeOpacity="0.65" />
            <circle cx="20" cy="20" r="2.4" fill={fg} />
          </svg>
        );
      default:
        return (
          <svg viewBox="0 0 40 40" width={size} height={size} aria-hidden="true">
            <rect width="40" height="40" rx="10" fill={fg} />
            <text
              x="20"
              y="24.5"
              textAnchor="middle"
              fill="#FFFFFF"
              fontSize="13.5"
              fontWeight="700"
              fontFamily="Georgia, serif"
            >
              {mono}
            </text>
          </svg>
        );
    }
  };

  return (
    <span
      className={`teacher-avatar-glyph ${className}`}
      style={{ width: size, height: size, borderColor: 'transparent' }}
      aria-hidden="true"
    >
      {renderEmblem(avatar.styleId)}
    </span>
  );
}

/**
 * Quiet editorial educator attribution block for assessment reports,
 * printed papers, grading sheets, and rubric exports.
 */
export function TeacherReportStamp({
  avatar,
  label = 'Assessor',
  compact = false,
}: {
  avatar: TeacherAvatarProfile;
  label?: string;
  compact?: boolean;
}) {
  return (
    <div className={`teacher-report-stamp ${compact ? 'is-compact' : ''}`}>
      <TeacherAvatarGlyph avatar={avatar} size={compact ? 28 : 38} />
      <div className="teacher-report-stamp-copy">
        <span className="teacher-report-stamp-label">{label}</span>
        <strong>{avatar.displayName}</strong>
        <small>
          {[avatar.roleTitle, avatar.department, avatar.institution].filter(Boolean).join(' · ')}
        </small>
      </div>
    </div>
  );
}

export function TeacherAvatarCustomizer({
  userId,
  fallbackName,
  onSaved,
}: {
  userId?: string | null;
  fallbackName?: string;
  onSaved?: (avatar: TeacherAvatarProfile) => void;
}) {
  const [draft, setDraft] = useState<TeacherAvatarProfile>(() =>
    loadTeacherAvatar(userId, fallbackName),
  );
  const [status, setStatus] = useState('');
  const [uploadError, setUploadError] = useState('');

  useEffect(() => {
    setDraft(loadTeacherAvatar(userId, fallbackName));
  }, [userId, fallbackName]);

  const applyPreset = (presetId: Exclude<TeacherAvatarStyleId, 'custom-photo'>) => {
    const preset = TEACHER_AVATAR_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    setDraft((prev) => ({
      ...prev,
      styleId: preset.id,
      accentHex: preset.accentHex,
      bgHex: preset.bgHex,
      roleTitle: prev.roleTitle || preset.defaultRole,
    }));
  };

  const handlePhotoUpload = async (file: File) => {
    setUploadError('');
    try {
      const dataUrl = await compressImageToDataUrl(file);
      setDraft((prev) => ({
        ...prev,
        styleId: 'custom-photo',
        customImageUrl: dataUrl,
      }));
    } catch (err: any) {
      setUploadError(err?.message || 'Could not load image file.');
    }
  };

  const handleSave = () => {
    const saved = saveTeacherAvatar(userId, draft);
    setDraft(saved);
    onSaved?.(saved);
    setStatus('Profile identity saved — reflected across assessment reports and PDF exports.');
    window.setTimeout(() => setStatus(''), 3200);
  };

  return (
    <section className="section-card teacher-avatar-card" aria-label="Teacher Avatar identity customizer">
      <div className="section-heading">
        <div>
          <h2>Educator identity &amp; avatar</h2>
          <p>
            Choose a personal emblem or portrait that replaces generic system icons across assessment reports, marking sheets, and exported papers.
          </p>
        </div>
        <TeacherAvatarGlyph avatar={draft} size={46} />
      </div>

      <div className="teacher-avatar-preset-grid" role="radiogroup" aria-label="Educator avatar style">
        {TEACHER_AVATAR_PRESETS.map((preset) => {
          const active = draft.styleId === preset.id;
          const previewAvatar: TeacherAvatarProfile = {
            ...draft,
            styleId: preset.id,
            accentHex: preset.accentHex,
            bgHex: preset.bgHex,
            customImageUrl: '',
          };
          return (
            <button
              key={preset.id}
              type="button"
              role="radio"
              aria-checked={active}
              className={`teacher-avatar-preset-btn ${active ? 'is-selected' : ''}`}
              onClick={() => applyPreset(preset.id)}
            >
              <TeacherAvatarGlyph avatar={previewAvatar} size={34} />
              <div className="teacher-avatar-preset-copy">
                <strong>{preset.label}</strong>
                <small>{preset.subtitle}</small>
              </div>
              {active && <Check size={14} className="palette-check" />}
            </button>
          );
        })}
      </div>

      <div className="teacher-avatar-photo-row">
        <label className="button secondary">
          <ImagePlus size={14} /> Upload custom portrait
          <input
            type="file"
            accept="image/*"
            className="sr-only"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) void handlePhotoUpload(file);
            }}
          />
        </label>
        {draft.customImageUrl && (
          <Button
            type="button"
            variant="quiet"
            onClick={() =>
              setDraft((prev) => ({
                ...prev,
                styleId: 'oxford-crest',
                customImageUrl: '',
              }))
            }
          >
            <Trash2 size={14} /> Remove photo
          </Button>
        )}
        {uploadError && <small style={{ color: 'var(--danger)' }}>{uploadError}</small>}
      </div>

      <div className="display-preferences-grid" style={{ marginTop: 14 }}>
        <Field label="Display name on reports">
          <input
            value={draft.displayName}
            maxLength={80}
            onChange={(e) => {
              const val = e.target.value;
              setDraft((prev) => ({
                ...prev,
                displayName: val,
                monogram: prev.monogram === deriveMonogram(prev.displayName) ? deriveMonogram(val) : prev.monogram,
              }));
            }}
            placeholder="e.g. Dr. Elena Vance"
          />
        </Field>
        <Field label="Monogram / Seal initials">
          <input
            value={draft.monogram}
            maxLength={3}
            onChange={(e) =>
              setDraft((prev) => ({
                ...prev,
                monogram: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 3),
              }))
            }
            placeholder="EV"
          />
        </Field>
        <Field label="Academic role / title">
          <input
            value={draft.roleTitle}
            maxLength={60}
            onChange={(e) => setDraft((prev) => ({ ...prev, roleTitle: e.target.value }))}
            placeholder="e.g. Senior Examiner"
          />
        </Field>
        <Field label="Department">
          <input
            value={draft.department}
            maxLength={60}
            onChange={(e) => setDraft((prev) => ({ ...prev, department: e.target.value }))}
            placeholder="e.g. Sciences · IB MYP"
          />
        </Field>
        <Field label="School / Institution">
          <input
            value={draft.institution}
            maxLength={80}
            onChange={(e) => setDraft((prev) => ({ ...prev, institution: e.target.value }))}
            placeholder="e.g. Northbridge Academy"
          />
        </Field>
        <Field label="Report footer note">
          <input
            value={draft.signatureNote}
            maxLength={160}
            onChange={(e) => setDraft((prev) => ({ ...prev, signatureNote: e.target.value }))}
            placeholder="Reviewed against current board standards."
          />
        </Field>
      </div>

      <div className="teacher-avatar-preview-box">
        <span className="teacher-avatar-preview-kicker">Report header preview</span>
        <TeacherReportStamp avatar={draft} label="Prepared & marked by" />
      </div>

      <div className="teacher-avatar-actions">
        <Button
          type="button"
          variant="quiet"
          onClick={() => setDraft(defaultTeacherAvatar(fallbackName))}
        >
          <RotateCcw size={14} /> Reset identity
        </Button>
        <Button type="button" onClick={handleSave}>
          <UserCheck size={14} /> Save identity
        </Button>
      </div>
      {status && (
        <div className="notice success" role="status" style={{ marginTop: 12, marginBottom: 0 }}>
          <span>{status}</span>
        </div>
      )}
    </section>
  );
}
