import React from 'react';

export type AnimatedBadgeVariant = 'completion' | 'verified' | 'confirmed' | 'revisit';

/**
 * GPU-composited animated completion checkmark & answer verification badge.
 * Combines spring-like pop-in scaling (`transform` + `opacity`) with progressive
 * SVG `stroke-dashoffset` path drawing, honoring `prefers-reduced-motion: reduce`.
 */
export function AnimatedCheckBadge({
  variant = 'completion',
  label,
  size = 15,
  className = '',
  title,
  'data-testid': testId,
}: {
  variant?: AnimatedBadgeVariant;
  label?: string;
  size?: number;
  className?: string;
  title?: string;
  'data-testid'?: string;
}) {
  const isRevisit = variant === 'revisit';
  const showRing = variant === 'verified' || variant === 'confirmed';

  return (
    <span
      className={`pt-anim-badge variant-${variant} ${label ? 'has-label' : 'icon-only'} ${className}`.trim()}
      title={title}
      data-testid={testId}
    >
      <span
        className="pt-anim-badge-icon"
        aria-hidden="true"
        style={{ width: size, height: size }}
      >
        <svg viewBox="0 0 20 20" fill="none" width={size} height={size}>
          {showRing && (
            <circle
              className="pt-anim-ring-path"
              cx="10"
              cy="10"
              r="8.25"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
            />
          )}
          {isRevisit ? (
            <>
              <path
                className="pt-anim-mark-path"
                d="M10 5.5V10.8"
                stroke="currentColor"
                strokeWidth="2.1"
                strokeLinecap="round"
              />
              <circle cx="10" cy="14" r="1.15" fill="currentColor" />
            </>
          ) : (
            <path
              className="pt-anim-mark-path"
              d={showRing ? 'M6.2 10.3L8.9 13L14.1 7.3' : 'M4.5 10.6L8.2 14.2L15.8 6.2'}
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          )}
        </svg>
      </span>
      {label ? <span className="pt-anim-badge-label">{label}</span> : null}
    </span>
  );
}
