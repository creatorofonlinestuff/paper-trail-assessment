import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MarginCoPilot } from './MarginCoPilot.tsx';
import { createMarginComment } from '../lib/comments/marginComments.ts';

test('the margin co-pilot renders per-question notes and suggestions', () => {
  const note = createMarginComment({
    assessmentId: 'a1',
    questionId: 'q2',
    author: 'Rao',
    text: 'Clarify what happens if a student rounds early.',
    nowMs: 1000,
  });
  const html = renderToStaticMarkup(
    createElement(MarginCoPilot, {
      assessmentId: 'a1',
      questionId: 'q2',
      question: {
        id: 'q2',
        prompt: 'Explain  why the gradient changes',
        marks: 12,
        question_type: 'long',
        options: ['4 m', '4 m'],
      },
      comments: [note],
      onChangeComments: () => undefined,
      onApplySuggestion: () => undefined,
    }),
  );
  assert.match(html, /Margin co-pilot/);
  assert.match(html, /Clarify what happens if a student rounds early\./);
  assert.match(html, /Tidy the spacing/);
  assert.match(html, /Split this long mark step into checkpoints/);
  assert.match(html, /Remove duplicate choices/);
  assert.match(html, /Resolve/);
  assert.match(html, /New margin note/);
});
