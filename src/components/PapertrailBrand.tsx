import React from 'react';
import papertrailLogoImg from '../assets/images/papertrail_brand_logo_1796658565968.jpg';

export const PAPERTRAIL_BRAND_EMBLEM_URL = papertrailLogoImg;

export const PAPERTRAIL_IDENTITY_TOKENS = [
  { role: 'Primary', name: 'Deep Ink Navy', hex: '#16283C', usage: 'Brand & primary buttons' },
  { role: 'Secondary', name: 'Slate Blue', hex: '#3E5C78', usage: 'Supporting UI & charts' },
  { role: 'Accent', name: 'Burnished Gold', hex: '#C08A3E', usage: 'Highlights & trail node' },
  { role: 'Surface', name: 'Warm Ivory', hex: '#F7F5F0', usage: 'Calm paper canvas' },
  { role: 'Text', name: 'Charcoal Ink', hex: '#17202A', usage: 'High-contrast copy' },
  { role: 'Success', name: 'Forest Green', hex: '#16794C', usage: 'Mastery & verified AA' },
  { role: 'Warning', name: 'Amber Ochre', hex: '#A15C07', usage: 'Drafts & cautions' },
  { role: 'Error', name: 'Archival Crimson', hex: '#A32020', usage: 'Critical alerts' },
] as const;

/**
 * Bespoke flat geometric brand emblem for Papertrail.
 * Rounded rectangular sheet of paper + diagonal ascending trail + circular progress node.
 * Works cleanly at 16px (favicon), in sidebars, dark mode, and monochrome PDF exports.
 */
export function PapertrailLogo({
  size = 24,
  variant = 'symbol',
  className = '',
}: {
  size?: number;
  variant?: 'symbol' | 'monochrome' | 'emblem' | 'lockup';
  className?: string;
}) {
  if (variant === 'emblem') {
    return (
      <img
        src={papertrailLogoImg}
        alt="Papertrail emblem"
        width={size}
        height={size}
        className={`pt-brand-emblem-img ${className}`.trim()}
        style={{ width: size, height: size, borderRadius: Math.max(4, Math.round(size * 0.22)), objectFit: 'cover' }}
      />
    );
  }

  const svgMark = (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      {/* Rounded page sheet */}
      <rect
        x="6.5"
        y="3.5"
        width="19"
        height="25"
        rx="2.6"
        fill={variant === 'monochrome' ? 'none' : 'currentColor'}
        fillOpacity={variant === 'monochrome' ? 0 : 0.1}
        stroke="currentColor"
        strokeWidth="1.9"
      />
      {/* Editorial text ruling lines */}
      <path
        d="M10.2 8.8H21.8M10.2 12.1H21.8M10.2 15.4H16.8"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        opacity="0.82"
      />
      {/* Ascending diagonal trail */}
      <path
        d="M7.2 25.2L13.2 20.6H16.3L20.3 16.9"
        stroke="currentColor"
        strokeWidth="2.05"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {/* Circular progress / evidence node */}
      <circle
        cx="21.9"
        cy="15.4"
        r="2.25"
        stroke="currentColor"
        strokeWidth="1.9"
      />
    </svg>
  );

  if (variant === 'lockup') {
    return (
      <span className={`pt-brand-lockup ${className}`.trim()} style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
        {svgMark}
        <span style={{ fontWeight: 700, letterSpacing: '-0.02em', fontSize: Math.round(size * 0.68) }}>
          Papertrail
        </span>
      </span>
    );
  }

  return svgMark;
}

/**
 * Calm, refined architectural loading screen displayed while authentication
 * or workspace session state initializes.
 */
export function WorkspaceLoadingScreen({
  message = 'Preparing your workspace',
  detail = 'Syncing assessments, display preferences, and academic records…',
}: {
  message?: string;
  detail?: string;
}) {
  return (
    <div className="pt-loading-screen" role="status" aria-live="polite">
      <div className="pt-loading-card">
        <div className="pt-loading-mark">
          <PapertrailLogo size={44} variant="emblem" />
        </div>
        <div className="pt-loading-wordmark">papertrail</div>
        <div className="pt-loading-bar" aria-hidden="true">
          <div className="pt-loading-bar-fill" />
        </div>
        <p className="pt-loading-msg">{message}</p>
        <small className="pt-loading-detail">{detail}</small>
      </div>
    </div>
  );
}
