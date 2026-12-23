import test from 'node:test';
import assert from 'node:assert/strict';
import { computeKeyboardInset, subscribeVisualViewport, type VisualViewportLike } from './visualViewport';

test('the keyboard inset is the hidden slice of the layout viewport', () => {
  assert.equal(computeKeyboardInset({ layoutHeight: 800, viewportHeight: 500, viewportOffsetTop: 0 }), 300);
  assert.equal(computeKeyboardInset({ layoutHeight: 800, viewportHeight: 500, viewportOffsetTop: 120 }), 180);
});

test('the inset never goes negative or non-finite', () => {
  assert.equal(computeKeyboardInset({ layoutHeight: 500, viewportHeight: 800, viewportOffsetTop: 0 }), 0);
  assert.equal(computeKeyboardInset({ layoutHeight: Number.NaN, viewportHeight: 400, viewportOffsetTop: 0 }), 0);
  assert.equal(computeKeyboardInset({ layoutHeight: 800, viewportHeight: Number.NaN, viewportOffsetTop: 0 }), 0);
  assert.equal(computeKeyboardInset({ layoutHeight: 800, viewportHeight: 700, viewportOffsetTop: -50 }), 100);
});

test('subscription emits immediately, on resize and scroll, and cleans up', () => {
  const listeners = new Map<string, Set<() => void>>();
  const viewport: VisualViewportLike = {
    height: 600,
    offsetTop: 0,
    addEventListener(type, listener) {
      const set = listeners.get(type) ?? new Set();
      set.add(listener);
      listeners.set(type, set);
    },
    removeEventListener(type, listener) {
      listeners.get(type)?.delete(listener);
    },
  };
  const seen: number[] = [];
  const unsubscribe = subscribeVisualViewport(viewport, (inset) => seen.push(inset), () => 800);
  assert.deepEqual(seen, [200]);

  viewport.height = 400;
  for (const listener of listeners.get('resize') ?? []) listener();
  viewport.offsetTop = 50;
  for (const listener of listeners.get('scroll') ?? []) listener();
  assert.deepEqual(seen, [200, 400, 350]);

  unsubscribe();
  assert.equal(listeners.get('resize')?.size, 0);
  assert.equal(listeners.get('scroll')?.size, 0);
});
