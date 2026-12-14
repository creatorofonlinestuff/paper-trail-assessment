import test from 'node:test';
import assert from 'node:assert/strict';
import {
  RUBRIC_TEMPLATES,
  filterRubricTemplates,
  formatRubricAsMarkdownTable,
  formatRubricForAnswerKey,
  getRubricFrameworks,
  getRubricSubjects,
} from './rubricTemplates.ts';
import { parseRichContentBlocks } from './richTableBlocks.ts';

test('RUBRIC_TEMPLATES covers TEA STAAR, TELPAS, IB MYP TEA, and Cross-Curricular frameworks', () => {
  const frameworks = getRubricFrameworks();
  for (const fw of frameworks) {
    const matches = filterRubricTemplates(RUBRIC_TEMPLATES, { framework: fw });
    assert.ok(matches.length >= 1, `Expected at least 1 template for framework ${fw}`);
  }
  assert.ok(getRubricSubjects().includes('English / RLA'));
  assert.ok(getRubricSubjects().includes('Sciences'));
  assert.ok(getRubricSubjects().includes('Mathematics'));
});

test('filterRubricTemplates supports multi-token search across standard codes, descriptors, and scoring rules', () => {
  const zeroRuleMatches = filterRubricTemplates(RUBRIC_TEMPLATES, { query: 'zero rule ecr' });
  assert.equal(zeroRuleMatches.length, 2);
  assert.ok(zeroRuleMatches.every((t) => t.id.includes('ecr')));

  const telpas = filterRubricTemplates(RUBRIC_TEMPLATES, { query: 'emergent bilingual vocabulary' });
  assert.equal(telpas.length, 1);
  assert.equal(telpas[0].framework, 'TEA TELPAS');

  const mathStaar = filterRubricTemplates(RUBRIC_TEMPLATES, {
    framework: 'TEA STAAR',
    subject: 'Mathematics',
  });
  assert.equal(mathStaar.length, 1);
  assert.equal(mathStaar[0].totalPoints, 4);
});

test('every rubric template formats into a valid inline WYSIWYG Markdown table', () => {
  for (const tpl of RUBRIC_TEMPLATES) {
    const md = formatRubricAsMarkdownTable(tpl);
    const blocks = parseRichContentBlocks(md);
    const tables = blocks.filter((b) => b.type === 'table');
    assert.equal(tables.length, 1, `Expected 1 parsed table for ${tpl.id}`);
    const expectedRows = tpl.traits.reduce((sum, tr) => sum + tr.bands.length, 0);
    assert.equal(tables[0].headers.length, 4);
    assert.equal(tables[0].rows.length, expectedRows);
  }
});

test('formatRubricForAnswerKey outputs standard code, total points, rule, and all bands', () => {
  const ecr = RUBRIC_TEMPLATES.find((t) => t.id === 'tea-staar-rla-ecr-info')!;
  const ak = formatRubricForAnswerKey(ecr);
  assert.match(ak, /STAAR ECR Informational/);
  assert.match(ak, /Total: 5 pts/);
  assert.match(ak, /TEA Zero Rule/);
  assert.match(ak, /Organization and Development of Ideas \(0–3 pts\)/);
  assert.match(ak, /Conventions \(0–2 pts\)/);
});

import {
  TASK_AI_LEVEL_META,
  getRecommendedAiLevelForTemplate,
  getTaskAiLevelMeta,
  isBuilderQuestionComplete,
  templateToCriteriaTargets,
} from './rubricTemplates.ts';

test('every built-in rubric template traits sum cleanly to totalPoints and map to criteria targets', () => {
  for (const tpl of RUBRIC_TEMPLATES) {
    const sumTraits = tpl.traits.reduce((acc, tr) => acc + Number(tr.maxPoints || 0), 0);
    assert.equal(sumTraits, tpl.totalPoints, `Expected trait sum === totalPoints for ${tpl.id}`);
    const targets = templateToCriteriaTargets(tpl);
    assert.equal(targets.length, tpl.traits.length);
    const targetSum = targets.reduce((acc, c) => acc + c.maxMarks, 0);
    assert.equal(targetSum, tpl.totalPoints);
    assert.ok(targets[0].focus.includes(tpl.standardCode));
  }
});

test('getRecommendedAiLevelForTemplate returns ai_off for spaced retrieval checks, coach for ECR/MYP, and hints_only for SCR', () => {
  const retrieval = RUBRIC_TEMPLATES.find((t) => t.id === 'tea-independent-retrieval-check')!;
  const ecr = RUBRIC_TEMPLATES.find((t) => t.id === 'tea-staar-rla-ecr-info')!;
  const scr = RUBRIC_TEMPLATES.find((t) => t.id === 'tea-staar-rla-scr')!;
  assert.equal(getRecommendedAiLevelForTemplate(retrieval), 'ai_off');
  assert.equal(getRecommendedAiLevelForTemplate(ecr), 'coach');
  assert.equal(getRecommendedAiLevelForTemplate(scr), 'hints_only');
  assert.match(TASK_AI_LEVEL_META.hints_only.studentBanner, /hints, not answers/i);
  assert.equal(getTaskAiLevelMeta('unknown_value').id, 'hints_only');
});

test('isBuilderQuestionComplete marks questions complete when prompt and key/options are ready', () => {
  assert.equal(isBuilderQuestionComplete({ question_type: 'long', prompt: '', answer_key: '' }), false);
  assert.equal(isBuilderQuestionComplete({ question_type: 'long', prompt: 'Explain osmosis.', answer_key: '' }), false);
  assert.equal(
    isBuilderQuestionComplete({ question_type: 'long', prompt: 'Explain osmosis.', answer_key: 'Water moves across a membrane.' }),
    true,
  );
  assert.equal(
    isBuilderQuestionComplete({ question_type: 'multiple_choice', prompt: 'Pick A', options: ['A', 'B'] }),
    true,
  );
  assert.equal(isBuilderQuestionComplete({ question_type: 'section', prompt: 'Reading section' }), true);
});

