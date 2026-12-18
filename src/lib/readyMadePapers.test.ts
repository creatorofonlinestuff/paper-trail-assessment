import test from 'node:test';
import assert from 'node:assert/strict';
import { READY_MADE_PAPERS, buildReadyPaperBrief, findReadyPaper } from './readyMadePapers';
import { CURRICULUM_BOARDS } from './paperUtils';

test('ready-made presets are unique and board-valid', () => {
  const ids = new Set(READY_MADE_PAPERS.map((preset) => preset.id));
  assert.equal(ids.size, READY_MADE_PAPERS.length);
  for (const preset of READY_MADE_PAPERS) {
    assert.ok(CURRICULUM_BOARDS.includes(preset.board), `${preset.id} board`);
    assert.ok(preset.sectionCount >= 1);
    assert.ok(preset.count >= 1);
    assert.ok(preset.title && preset.subtitle && preset.topic && preset.subjectName);
  }
});

test('presets can be looked up by id', () => {
  assert.equal(findReadyPaper(READY_MADE_PAPERS[0].id)?.id, READY_MADE_PAPERS[0].id);
  assert.equal(findReadyPaper('missing'), null);
});

test('the generated brief carries the level, subject, marks guidance and stimulus rule', () => {
  const brief = buildReadyPaperBrief(READY_MADE_PAPERS[0]);
  assert.match(brief, /Cambridge IGCSE/);
  assert.match(brief, /Biology/);
  assert.match(brief, /own passage, table, graph or case study/);
  assert.match(brief, /bare recall/i);
  assert.match(brief, /2 sections/);
});
