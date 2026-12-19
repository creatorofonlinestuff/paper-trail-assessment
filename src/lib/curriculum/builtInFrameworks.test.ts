import test from 'node:test';
import assert from 'node:assert/strict';
import { BUILT_IN_CURRICULUM_TEMPLATES, getCurriculumTemplate } from './builtInFrameworks.ts';
import { validateCompetencyTree, validateFrameworkDefinition } from './frameworkDefinition.ts';

test('every built-in curriculum template is internally valid', () => {
  for (const template of BUILT_IN_CURRICULUM_TEMPLATES) {
    assert.deepEqual(validateFrameworkDefinition(template.definition), [], `definition issues: ${template.id}`);
    assert.deepEqual(validateCompetencyTree(template.nodes), [], `tree issues: ${template.id}`);
  }
});

test('templates cover criterion, objective, competency and hurdle models', () => {
  assert.equal(getCurriculumTemplate('ib_myp_sciences').definition.aggregationRules.method, 'best_fit_mode');
  assert.equal(getCurriculumTemplate('cambridge_igcse').definition.terminologyMap.criterion, 'Assessment Objective');
  assert.equal(getCurriculumTemplate('cbse_nep_competency').definition.scaleConfig.type, 'numeric');
  assert.equal(getCurriculumTemplate('applied_engineering_mastery').definition.aggregationRules.method, 'conjunctive_hurdle');
});

test('an unknown template id falls back to the first template', () => {
  assert.equal(getCurriculumTemplate('does-not-exist').id, BUILT_IN_CURRICULUM_TEMPLATES[0].id);
});
