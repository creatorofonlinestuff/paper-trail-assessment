import React, { useEffect, useState } from 'react';
import {
  type AcademicEmblemId,
  SCHOOL_BRANDING_EVENT,
  type SchoolBrandingProfile,
  loadSavedSchoolBranding,
  schoolMonogram,
} from '../lib/schoolBranding';

export function useSchoolBranding(fallbackName?: string): SchoolBrandingProfile {
  const [branding, setBranding] = useState<SchoolBrandingProfile>(() =>
    loadSavedSchoolBranding(fallbackName),
  );

  useEffect(() => {
    setBranding(loadSavedSchoolBranding(fallbackName));
  }, [fallbackName]);

  useEffect(() => {
    const onChange = (ev: Event) => {
      const detail = (ev as CustomEvent<SchoolBrandingProfile>)?.detail;
      setBranding(detail || loadSavedSchoolBranding(fallbackName));
    };
    window.addEventListener(SCHOOL_BRANDING_EVENT, onChange);
    return () => window.removeEventListener(SCHOOL_BRANDING_EVENT, onChange);
  }, [fallbackName]);

  return branding;
}

export function SchoolLetterheadBanner({
  branding,
  subjectLabel,
  paperCode,
}: {
  branding: SchoolBrandingProfile;
  subjectLabel?: string;
  paperCode?: string;
}) {
  const accent = /^#[0-9a-fA-F]{6}$/.test(branding.accentHex) ? branding.accentHex : '#1C2E4A';
  return (
    <div className="pdf-letterhead-preview pt-sheet-letterhead" style={{ borderTopColor: accent }}>
      <div className="pdf-letterhead-left">
        <AcademicLogoMark
          emblemId={branding.emblemId}
          schoolName={branding.schoolName}
          accentHex={accent}
          logoDataUrl={branding.logoDataUrl}
          size={36}
        />
        <div className="pdf-letterhead-titles">
          <strong style={{ color: accent }}>{branding.schoolName.toUpperCase()}</strong>
          {branding.departmentLine && <span>{branding.departmentLine}</span>}
        </div>
      </div>
      {(subjectLabel || paperCode) && (
        <div className="pdf-letterhead-right">
          {subjectLabel && <strong style={{ color: accent }}>{subjectLabel.toUpperCase()}</strong>}
          {paperCode && <span>Test code: {paperCode}</span>}
        </div>
      )}
    </div>
  );
}

export function AcademicLogoMark({
  emblemId = 'shield_crest',
  schoolName = 'Papertrail Academic Studio',
  accentHex = '#1C2E4A',
  logoDataUrl = '',
  size = 36,
}: {
  emblemId?: AcademicEmblemId;
  schoolName?: string;
  accentHex?: string;
  logoDataUrl?: string;
  size?: number;
}) {
  if (logoDataUrl) {
    return (
      <span
        className="pt-school-logo-frame"
        style={{ width: size, height: size }}
        aria-hidden="true"
      >
        <img src={logoDataUrl} alt="" style={{ width: '100%', height: '100%', objectFit: 'contain' }} />
      </span>
    );
  }
  if (emblemId === 'none') return null;

  const monogram = schoolMonogram(schoolName);

  if (emblemId === 'shield_crest') {
    return (
      <svg width={size} height={size} viewBox="0 0 36 36" fill="none" aria-hidden="true">
        <path
          d="M5 4.5C5 3.67 5.67 3 6.5 3H29.5C30.33 3 31 3.67 31 4.5V17.5C31 24.4 25.1 29.8 18 33C10.9 29.8 5 24.4 5 17.5V4.5Z"
          fill={accentHex}
        />
        <path d="M8.5 13H27.5" stroke="#ffffff" strokeWidth="1.6" strokeLinecap="round" opacity="0.88" />
        <text
          x="18"
          y="23.5"
          textAnchor="middle"
          fill="#ffffff"
          fontSize="10.5"
          fontWeight="800"
          fontFamily="sans-serif"
        >
          {monogram}
        </text>
      </svg>
    );
  }

  if (emblemId === 'laurel_book') {
    return (
      <svg width={size} height={size} viewBox="0 0 36 36" fill="none" aria-hidden="true">
        <rect x="2.5" y="2.5" width="31" height="31" rx="7" fill="#F8FAFC" stroke={accentHex} strokeWidth="2" />
        <rect x="7" y="9" width="9.5" height="17.5" rx="1.5" fill={accentHex} />
        <rect x="19.5" y="9" width="9.5" height="17.5" rx="1.5" fill={accentHex} />
        <path d="M9.5 14H14M9.5 18.5H14M22 14H26.5M22 18.5H26.5" stroke="#ffffff" strokeWidth="1.5" strokeLinecap="round" />
      </svg>
    );
  }

  if (emblemId === 'compass_seal') {
    return (
      <svg width={size} height={size} viewBox="0 0 36 36" fill="none" aria-hidden="true">
        <circle cx="18" cy="18" r="15" fill="#ffffff" stroke={accentHex} strokeWidth="2.4" />
        <circle cx="18" cy="18" r="11" stroke={accentHex} strokeWidth="1.1" />
        <polygon points="18,8 21,18 15,18" fill={accentHex} />
        <polygon points="18,28 21,18 15,18" fill={accentHex} opacity="0.72" />
      </svg>
    );
  }

  if (emblemId === 'classical_column') {
    return (
      <svg width={size} height={size} viewBox="0 0 36 36" fill="none" aria-hidden="true">
        <rect x="2.5" y="2.5" width="31" height="31" rx="6" fill="#F8FAFC" stroke={accentHex} strokeWidth="2" />
        <polygon points="18,6 7.5,12.5 28.5,12.5" fill={accentHex} />
        <rect x="9.5" y="14.5" width="3.4" height="11.5" fill={accentHex} />
        <rect x="16.3" y="14.5" width="3.4" height="11.5" fill={accentHex} />
        <rect x="23.1" y="14.5" width="3.4" height="11.5" fill={accentHex} />
        <rect x="7.5" y="27.2" width="21" height="2.8" rx="1" fill={accentHex} />
      </svg>
    );
  }

  return (
    <svg width={size} height={size} viewBox="0 0 36 36" fill="none" aria-hidden="true">
      <rect x="2.5" y="2.5" width="31" height="31" rx="8" fill={accentHex} />
      <text
        x="18"
        y="22.5"
        textAnchor="middle"
        fill="#ffffff"
        fontSize="13.5"
        fontWeight="800"
        fontFamily="sans-serif"
      >
        {monogram}
      </text>
    </svg>
  );
}
