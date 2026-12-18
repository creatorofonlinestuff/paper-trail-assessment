import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { JSDOM } from 'jsdom';

/**
 * Minimal DOM harness for node:test (no Jest/Vitest).
 * Globals are installed before @testing-library/react is imported.
 */
async function setupDom() {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' });
  const g = globalThis as any;
  g.window = dom.window;
  g.document = dom.window.document;
  Object.defineProperty(g, 'navigator', { value: dom.window.navigator, configurable: true });
  g.HTMLElement = dom.window.HTMLElement;
  g.HTMLInputElement = dom.window.HTMLInputElement;
  g.Node = dom.window.Node;
  g.Event = dom.window.Event;
  g.MouseEvent = dom.window.MouseEvent;
  g.KeyboardEvent = dom.window.KeyboardEvent;
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  g.IS_REACT_ACT_ENVIRONMENT = true;
  const rtl = await import('@testing-library/react');
  return { dom, ...rtl };
}

function teardownDom(dom: JSDOM) {
  dom.window.close();
  const g = globalThis as any;
  for (const key of ['window', 'document', 'navigator', 'HTMLElement', 'HTMLInputElement', 'Node', 'Event', 'MouseEvent', 'KeyboardEvent', 'getComputedStyle', 'IS_REACT_ACT_ENVIRONMENT']) {
    try {
      delete g[key];
    } catch {}
  }
}

test('PasswordStrengthMeter renders a live weak/fair/strong meter', async () => {
  const { dom, render, cleanup } = await setupDom();
  const { PasswordStrengthMeter } = await import('./PasswordStrengthMeter');
  try {
    const weak = render(React.createElement(PasswordStrengthMeter, { password: 'abc' }));
    assert.match(weak.container.textContent || '', /weak/i);
    cleanup();

    const strong = render(
      React.createElement(PasswordStrengthMeter, { password: 'vN7$kQ2m!xR9pL4z' }),
    );
    const text = strong.container.textContent || '';
    assert.match(text, /strong|excellent/i);
    assert.match(text, /bits/i);
    cleanup();

    const empty = render(React.createElement(PasswordStrengthMeter, { password: '' }));
    assert.match(empty.container.textContent || '', /waiting/i);
    cleanup();
  } finally {
    teardownDom(dom);
  }
});

test('ErrorBoundary renders a recovery screen instead of a white screen', async () => {
  const { dom, render, cleanup } = await setupDom();
  const { ErrorBoundary } = await import('./ErrorBoundary');
  const originalConsoleError = console.error;
  console.error = () => {};
  try {
    const Bomb = () => {
      throw new Error('malformed criterion payload');
    };
    const view = render(
      React.createElement(ErrorBoundary, { scope: 'test', children: React.createElement(Bomb) }),
    );
    const text = view.container.textContent || '';
    assert.match(text, /something stalled/i);
    assert.match(text, /malformed criterion payload/i);
    cleanup();
  } finally {
    console.error = originalConsoleError;
    teardownDom(dom);
  }
});

test('malformed publish/results fields never render blank', async () => {
  const { dom, render, cleanup } = await setupDom();
  const { ErrorBoundary } = await import('./ErrorBoundary');
  const originalConsoleError = console.error;
  console.error = () => {};
  try {
    // Simulates a results view reading partial attempt data (no criteria array).
    const MalformedResults = ({ attempt }: { attempt: any }) =>
      React.createElement(
        'div',
        null,
        attempt.criteria.map((criterion: any) => React.createElement('span', { key: criterion.id }, criterion.name)),
      );
    const view = render(
      React.createElement(ErrorBoundary, {
        scope: 'published-results',
        children: React.createElement(MalformedResults, {
          attempt: { id: 'attempt-1', criteria: undefined },
        }),
      }),
    );
    const text = view.container.textContent || '';
    assert.ok(text.trim().length > 0, 'boundary must render fallback content');
    assert.match(text, /something stalled/i);
    cleanup();
  } finally {
    console.error = originalConsoleError;
    teardownDom(dom);
  }
});
