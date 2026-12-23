import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { PacingStrip } from './PacingStrip.tsx';

test('the pacing strip summarises a paper without any network access', () => {
  const html = renderToStaticMarkup(
    createElement(PacingStrip, {
      board: 'IB',
      programme: 'MYP 4–5',
      declaredDurationMinutes: 60,
      questions: [
        { questionId: 'q1', label: '1', prompt: 'Explain the mechanism.', marks: 6 },
        { questionId: 'q2', label: '2', prompt: 'State one value.', marks: 1 },
      ],
    }),
  );
  assert.match(html, /Est\. \d/);
  assert.match(html, /\/ 60 min/);
  assert.match(html, /Difficulty \d/);
  assert.match(html, /min\/mark/);
  assert.match(html, /IB MYP/);
});

test('an empty paper renders no pacing strip', () => {
  const html = renderToStaticMarkup(createElement(PacingStrip, { questions: [], board: 'IB' }));
  assert.equal(html, '');
});
