import { useEffect, useState } from 'react';
import { subscribeVisualViewport } from './visualViewport';

/** Height in px hidden by the software keyboard (0 on desktop and unsupported browsers). */
export function useVisualViewportInset(): number {
  const [inset, setInset] = useState(0);
  useEffect(() => {
    const viewport = typeof window === 'undefined' ? null : window.visualViewport;
    if (!viewport) return;
    return subscribeVisualViewport(viewport as any, (next) => setInset(next));
  }, []);
  return inset;
}
