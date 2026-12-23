/**
 * Visual-viewport keyboard physics.
 *
 * On iOS Safari and Android Chrome the layout viewport does not shrink when the
 * software keyboard opens; the visual viewport does. The difference is the
 * inset that bottom-pinned exam controls must respect.
 */

export interface VisualViewportLike {
  height: number;
  offsetTop: number;
  addEventListener: (type: 'resize' | 'scroll', listener: () => void) => void;
  removeEventListener: (type: 'resize' | 'scroll', listener: () => void) => void;
}

export function computeKeyboardInset(input: {
  layoutHeight: number;
  viewportHeight: number;
  viewportOffsetTop: number;
}): number {
  const layout = Number.isFinite(input.layoutHeight) ? input.layoutHeight : 0;
  const viewport = Number.isFinite(input.viewportHeight) ? input.viewportHeight : layout;
  const offset = Number.isFinite(input.viewportOffsetTop) ? Math.max(0, input.viewportOffsetTop) : 0;
  return Math.max(0, Math.round(layout - viewport - offset));
}

export function subscribeVisualViewport(
  viewport: VisualViewportLike,
  onChange: (inset: number) => void,
  layoutHeight: () => number = () => (typeof window === 'undefined' ? viewport.height : window.innerHeight),
): () => void {
  const emit = () =>
    onChange(
      computeKeyboardInset({
        layoutHeight: layoutHeight(),
        viewportHeight: viewport.height,
        viewportOffsetTop: viewport.offsetTop,
      }),
    );
  emit();
  viewport.addEventListener('resize', emit);
  viewport.addEventListener('scroll', emit);
  return () => {
    viewport.removeEventListener('resize', emit);
    viewport.removeEventListener('scroll', emit);
  };
}
