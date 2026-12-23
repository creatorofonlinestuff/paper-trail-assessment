import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  BANNED_UI_JARGON,
  extractUserFacingStrings,
  findNewJargonLeaks,
  scanUiJargon,
  summarizeJargonHits,
} from './uiJargonGuard.ts';

const COMPONENTS_DIR = path.resolve(process.cwd(), 'src/components');
const BASELINE_PATH = path.resolve(process.cwd(), 'src/lib/uiJargonBaseline.json');

function componentFiles(): Array<{ path: string; source: string }> {
  const files: Array<{ path: string; source: string }> = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.(tsx|ts)$/.test(entry.name) && !entry.name.endsWith('.test.ts')) {
        files.push({
          path: path.relative(process.cwd(), full).replace(/\\/g, '/'),
          source: fs.readFileSync(full, 'utf8'),
        });
      }
    }
  };
  walk(COMPONENTS_DIR);
  return files;
}

test('the jargon policy covers the required internal terms', () => {
  for (const required of [
    'EMA',
    'two-pass',
    '1.5 SD',
    'standard deviation',
    'drift guard',
    'integer hundredths',
    'reconciled',
    'allowlist',
    'DTO',
    'schema',
    'quorum',
    'deterministic',
    'tariff',
    'heuristic',
    'idempotent',
  ]) {
    assert.ok((BANNED_UI_JARGON as readonly string[]).includes(required), required);
  }
});

test('the scanner reads visible copy, not code identifiers', () => {
  const source = [
    '<div title="Reviewer agreement">',
    '  <p>Scores differ - needs teacher review.</p>',
    '  <button aria-label="Open the next paper">Next</button>',
    '  <span>{deterministicAnchorCount}</span>',
    '</div>',
  ].join('\n');
  const strings = extractUserFacingStrings(source);
  assert.deepEqual(strings, [
    'Scores differ - needs teacher review.',
    'Next',
    'Reviewer agreement',
    'Open the next paper',
  ]);
  const hits = scanUiJargon([{ path: 'Example.tsx', source }]);
  assert.deepEqual(hits, [], 'plain language must never be flagged');

  const jargon = scanUiJargon([
    { path: 'Bad.tsx', source: '<p>Two-pass calibrated grading with a 1.5 SD drift guard</p>' },
  ]);
  assert.deepEqual(jargon.map((hit) => hit.term).sort(), ['1.5 SD', 'drift guard', 'two-pass']);
  assert.equal(summarizeJargonHits(jargon)['Bad.tsx::two-pass'], 1);
  assert.equal(findNewJargonLeaks(jargon, {})[0].key.startsWith('Bad.tsx::'), true);
  assert.deepEqual(findNewJargonLeaks(jargon, { 'Bad.tsx::two-pass': 1, 'Bad.tsx::1.5 SD': 1, 'Bad.tsx::drift guard': 1 }), []);
});

test('no new internal jargon leaks into src/components', () => {
  const hits = scanUiJargon(componentFiles());
  const summary = summarizeJargonHits(hits);
  if (process.env.UPDATE_UI_JARGON_BASELINE === '1') {
    fs.writeFileSync(BASELINE_PATH, `${JSON.stringify(summary, null, 2)}\n`);
    return;
  }
  const baseline = fs.existsSync(BASELINE_PATH)
    ? (JSON.parse(fs.readFileSync(BASELINE_PATH, 'utf8')) as Record<string, number>)
    : {};
  const leaks = findNewJargonLeaks(hits, baseline);
  assert.deepEqual(
    leaks,
    [],
    `New internal jargon reached the UI:\n${leaks
      .map((leak) => `${leak.key} (${leak.count} > ${leak.allowed}): "${leak.example}"`)
      .join('\n')}\nUse plain language or update the baseline only for pre-existing copy.`,
  );
});
