import { useEffect, useState } from 'react';

export type SebViewportTier = 'compact' | 'medium' | 'wide';

export interface SebViewportState {
  tier: SebViewportTier;
  width: number;
  height: number;
  isShortHeight: boolean;
  paddingX: number;
  paddingY: number;
  containerMaxWidth: number;
  containerMinWidth: number;
}

export function computeSebViewportState(width: number, height: number): SebViewportState {
  const safeW = Number.isFinite(width) && width > 0 ? Math.round(width) : 1280;
  const safeH = Number.isFinite(height) && height > 0 ? Math.round(height) : 800;
  const isShortHeight = safeH < 720;

  if (safeW < 820) {
    return {
      tier: 'compact',
      width: safeW,
      height: safeH,
      isShortHeight,
      paddingX: 12,
      paddingY: isShortHeight ? 12 : 18,
      containerMaxWidth: Math.max(320, safeW - 24),
      containerMinWidth: Math.min(320, safeW - 24),
    };
  }

  if (safeW < 1180) {
    return {
      tier: 'medium',
      width: safeW,
      height: safeH,
      isShortHeight,
      paddingX: 20,
      paddingY: isShortHeight ? 14 : 24,
      containerMaxWidth: 880,
      containerMinWidth: Math.min(680, safeW - 40),
    };
  }

  return {
    tier: 'wide',
    width: safeW,
    height: safeH,
    isShortHeight,
    paddingX: 28,
    paddingY: isShortHeight ? 16 : 32,
    containerMaxWidth: 980,
    containerMinWidth: 760,
  };
}

/**
 * Media-query & resize hook tailored for Safe Exam Browser windows, which
 * frequently open at lower resolutions or locked kiosk viewports.
 */
export function useSebViewport(): SebViewportState {
  const [state, setState] = useState<SebViewportState>(() => {
    if (typeof window === 'undefined') return computeSebViewportState(1280, 800);
    return computeSebViewportState(window.innerWidth, window.innerHeight);
  });

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const update = () => {
      setState(computeSebViewportState(window.innerWidth, window.innerHeight));
    };

    const mqCompact = window.matchMedia?.('(max-width: 819px)');
    const mqMedium = window.matchMedia?.('(max-width: 1179px)');
    const mqShort = window.matchMedia?.('(max-height: 719px)');

    mqCompact?.addEventListener?.('change', update);
    mqMedium?.addEventListener?.('change', update);
    mqShort?.addEventListener?.('change', update);
    window.addEventListener('resize', update, { passive: true });
    update();

    return () => {
      mqCompact?.removeEventListener?.('change', update);
      mqMedium?.removeEventListener?.('change', update);
      mqShort?.removeEventListener?.('change', update);
      window.removeEventListener('resize', update);
    };
  }, []);

  return state;
}
