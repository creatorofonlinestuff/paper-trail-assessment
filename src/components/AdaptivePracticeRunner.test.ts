import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { JSDOM } from 'jsdom';
import { AdaptivePracticeRunner } from './AdaptivePracticeRunner.tsx';
import type { StudentAdaptiveSession } from '../lib/adaptive/adaptivePractice.ts';

async function setupDom() {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' });
  const global = globalThis as any;
  global.window = dom.window;
  global.document = dom.window.document;
  Object.defineProperty(global, 'navigator', { value: dom.window.navigator, configurable: true });
  global.HTMLElement = dom.window.HTMLElement;
  global.HTMLButtonElement = dom.window.HTMLButtonElement;
  global.Node = dom.window.Node;
  global.Event = dom.window.Event;
  global.MouseEvent = dom.window.MouseEvent;
  global.KeyboardEvent = dom.window.KeyboardEvent;
  global.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  global.IS_REACT_ACT_ENVIRONMENT = true;
  const rtl = await import('@testing-library/react');
  return { dom, ...rtl };
}

function teardownDom(dom: JSDOM) {
  dom.window.close();
  const global = globalThis as any;
  for (const key of [
    'window', 'document', 'navigator', 'HTMLElement', 'HTMLButtonElement', 'Node',
    'Event', 'MouseEvent', 'KeyboardEvent', 'getComputedStyle', 'IS_REACT_ACT_ENVIRONMENT',
  ]) {
    try { delete global[key]; } catch {}
  }
}

async function settleDom(act: (callback: () => Promise<void>) => Promise<void>, cleanup: () => void, dom: JSDOM) {
  await act(async () => {
    cleanup();
    await Promise.resolve();
  });
  teardownDom(dom);
}

const activeSession: StudentAdaptiveSession = {
  sessionId: 'session_1',
  assessmentId: 'paper_1',
  status: 'in_progress',
  itemsAnswered: 2,
  maxItems: 8,
  masteryBands: { conceptualMasteryPct: 71, analyticalMasteryPct: 48, confidencePct: 63 },
  currentItem: {
    itemId: 'item_kinematics_07',
    topic: 'Kinematics',
    promptText: 'At the highest point of a vertical throw, what is the acceleration?',
    options: ['Zero', '9.8 m/s² downward', '9.8 m/s² upward', 'Depends on initial velocity'],
  },
};

test('adaptive runner: ARIA meters, keyboard radios, redaction and completion restart', async () => {
  const { dom, render, screen, fireEvent, act, cleanup } = await setupDom();
  try {
    const submitted: Array<[string, number]> = [];
    const view = render(
      React.createElement(AdaptivePracticeRunner, {
        session: activeSession,
        onSubmitOption: (itemId: string, index: number) => { submitted.push([itemId, index]); },
      }),
    );

    const progressbars = screen.getAllByRole('progressbar');
    assert.equal(progressbars.length, 3);
    for (const bar of progressbars) {
      assert.ok(bar.getAttribute('aria-valuemin') != null);
      assert.ok(bar.getAttribute('aria-valuemax') != null);
      assert.ok(bar.getAttribute('aria-valuenow') != null);
    }

    const text = (view.container.textContent || '').toLowerCase();
    for (const forbidden of ['sympson', 'fisher', 'theta', 'covariance', 'discrimination', 'moderation delta']) {
      assert.ok(!text.includes(forbidden), `runner leaked ${forbidden}`);
    }

    const submit = screen.getByRole('button', { name: /submit answer/i });
    assert.equal(submit.hasAttribute('disabled'), true);

    const first = screen.getByRole('radio', { name: /^Zero/i });
    fireEvent.keyDown(first, { key: 'ArrowDown' });
    const second = screen.getByRole('radio', { name: /^9\.8 m\/s² downward/i });
    assert.equal(second.getAttribute('aria-checked'), 'true');
    assert.equal(submit.hasAttribute('disabled'), false);

    fireEvent.click(submit);
    await act(async () => { await Promise.resolve(); });
    assert.deepEqual(submitted, [['item_kinematics_07', 1]]);

    cleanup();
    let restarted = 0;
    render(
      React.createElement(AdaptivePracticeRunner, {
        session: { ...activeSession, status: 'completed', itemsAnswered: 8, currentItem: null },
        onSubmitOption: () => undefined,
        onRestartPractice: () => { restarted += 1; },
      }),
    );
    assert.ok(screen.getByText(/practice summary ready/i));
    assert.equal(screen.queryByRole('radiogroup'), null);
    fireEvent.click(screen.getByRole('button', { name: /start another practice set/i }));
    assert.equal(restarted, 1);
  } finally {
    await settleDom(act, cleanup, dom);
  }
});
