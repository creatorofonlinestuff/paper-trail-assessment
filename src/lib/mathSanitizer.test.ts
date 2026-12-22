import test from 'node:test';
import assert from 'node:assert/strict';
import { sanitizeMathAndCurrency } from './mathSanitizer';

test('currency dollars are rewritten so they never open math', () => {
  assert.equal(
    sanitizeMathAndCurrency('The grant is $50,000 and the fee is $ 12.50.'),
    'The grant is USD 50,000 and the fee is USD 12.50.',
  );
  assert.equal(sanitizeMathAndCurrency('Tickets cost $50 to $60 each.'), 'Tickets cost USD 50 to USD 60 each.');
  assert.equal(sanitizeMathAndCurrency('Already escaped: \\$75.'), 'Already escaped: \\$75.');
});

test('real math that starts with a number is not mistaken for currency', () => {
  assert.equal(sanitizeMathAndCurrency('$10^{-2}$'), '$10^{-2}$');
  assert.equal(sanitizeMathAndCurrency('$2x + 1$'), '$2x + 1$');
  assert.equal(sanitizeMathAndCurrency('$5$'), '$5$');
  assert.equal(sanitizeMathAndCurrency('$x = 50$'), '$x = 50$');
});

test('bare frac and sqrt commands are repaired and wrapped once', () => {
  const output = sanitizeMathAndCurrency('Simplify frac{5}{3 - sqrt(7)}.');
  assert.match(output, /\$\\frac\{5\}\{3 - \\sqrt\{7\}\}\$/);
  assert.doesNotMatch(output, /(^|[^\\])frac\{/);
  assert.doesNotMatch(output, /\bsqrt\(/);
});

test('case blocks become display math', () => {
  const output = sanitizeMathAndCurrency('Solve \\begin{cases} x + y = 3 \\\\ x - y = 1 \\end{cases} for x.');
  assert.match(output, /^\s*Solve \$\$\\begin\{cases\}[\s\S]*\\end\{cases\}\$\$ for x\.$/);
});

test('already-delimited math is preserved, including bare commands inside it', () => {
  assert.equal(sanitizeMathAndCurrency('$\\frac{5}{3 - \\sqrt{7}}$'), '$\\frac{5}{3 - \\sqrt{7}}$');
  assert.equal(sanitizeMathAndCurrency('$frac{1}{2}$'), '$\\frac{1}{2}$');
  assert.equal(sanitizeMathAndCurrency('$$\\int_0^1 x^2 dx$$'), '$$\\int_0^1 x^2 dx$$');
});

test('fenced code is never rewritten', () => {
  const code = '```ts\nconst ratio = frac{1}{2};\nconst price = $50;\n```';
  assert.equal(sanitizeMathAndCurrency(code), code);
});

test('the sanitizer is idempotent and leaves no raw command leaks', () => {
  const input = 'Given $x = 10^{-2}$ and price $50,000, find sqrt(16) + frac{1}{2}.';
  const once = sanitizeMathAndCurrency(input);
  const twice = sanitizeMathAndCurrency(once);
  assert.equal(twice, once);
  assert.doesNotMatch(once, /(^|[^\\])frac\{/);
  assert.doesNotMatch(once, /\bsqrt\(/);
  assert.match(once, /USD 50,000/);
});

test('empty input is safe', () => {
  assert.equal(sanitizeMathAndCurrency(''), '');
  assert.equal(sanitizeMathAndCurrency(null), '');
  assert.equal(sanitizeMathAndCurrency(undefined), '');
});

test('unclosed braces are repaired instead of leaking raw LaTeX', () => {
  const output = sanitizeMathAndCurrency('Evaluate \\frac{1}{2');
  assert.equal(output, 'Evaluate $\\frac{1}{2}$');
  assert.doesNotMatch(output, /\\frac\{1\}\{2(?!\})/);
});

test('multi-line align blocks become display math', () => {
  const input = '\\begin{align}\na &= b + c \\\\\nd &= e\n\\end{align}';
  const output = sanitizeMathAndCurrency(input);
  assert.ok(output.startsWith('$$\\begin{align}'), output);
  assert.ok(output.endsWith('\\end{align}$$'), output);
});

test('mixed currency and inline math stay independent', () => {
  const output = sanitizeMathAndCurrency(
    'A ticket costs $50 and $x^2 + 5$ is the area, while the grant is $1,200.50.',
  );
  assert.match(output, /USD 50/);
  assert.match(output, /\$x\^2 \+ 5\$/);
  assert.match(output, /USD 1,200.50/);
});
