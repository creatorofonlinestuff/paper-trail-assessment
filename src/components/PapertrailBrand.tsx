import React from 'react';

/**
 * Bespoke geometric brand emblem for Papertrail.
 * Depicts an architectural open folio paired with a precision ink crease.
 */
export function PapertrailLogo({
  size = 24,
  className = '',
}: {
  size?: number;
  className?: string;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      {/* Back sheet register */}
      <rect
        x="7"
        y="4"
        width="19"
        height="22"
        rx="2.5"
        stroke="currentColor"
        strokeWidth="1.6"
        opacity="0.4"
      />
      {/* Front primary folio */}
      <rect
        x="4.5"
        y="6.5"
        width="19"
        height="21.5"
        rx="2.5"
        fill="currentColor"
        fillOpacity="0.1"
        stroke="currentColor"
        strokeWidth="1.8"
      />
      {/* Precision ruling lines */}
      <path
        d="M9 12.5H19M9 16.75H16.5M9 21H14"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
      />
      {/* Ink checkmark / nib accent at bottom-right */}
      <path
        d="M16.5 21.25L18.75 23.5L23.5 18.25"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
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
          <PapertrailLogo size={30} />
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
