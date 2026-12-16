import test from 'node:test';
import assert from 'node:assert/strict';
import {
  detectConstraintConflicts,
  parseWrittenInstructions,
  validateBlueprintCompliance,
} from './instructionSpecParser';
import { buildAssessmentBlueprint } from './blueprintEngine';

test('parseWrittenInstructions extracts exact marks, duration, max per question, stakes & constraints', () => {
  const spec = parseWrittenInstructions(
    'Create a 72-mark IGCSE Biology Paper 2 mock exam in 90 minutes on 3.1 and 3.3. No question may exceed 12 marks. Include at least one graph interpretation question and one practical skills question. Exclude genetics.',
  );
  assert.equal(spec.detectedMarks, 72);
  assert.equal(spec.detectedDurationMin, 90);
  assert.equal(spec.maxMarksPerQuestion, 12);
  assert.equal(spec.paperLabel, 'Paper 2');
  assert.equal(spec.requireGraphQuestion, true);
  assert.equal(spec.requirePracticalQuestion, true);
  assert.equal(spec.stakes, 'final_exam');
  assert.ok(spec.detectedObjectives.includes('3.1'));
  assert.ok(spec.detectedObjectives.includes('3.3'));
  assert.ok(spec.forbiddenTopics.some((t) => t.includes('genetics')));
});

test('detectConstraintConflicts flags point mismatch between prompt (100 pts) and UI selector (72 pts)', () => {
  const spec = parseWrittenInstructions('Make a 100 pts summative History exam in 120 min.');
  const conflicts = detectConstraintConflicts({ spec, uiTargetMarks: 72 });
  const mismatch = conflicts.find((c) => c.id === 'mark-mismatch');
  assert.ok(mismatch, 'Should detect 100 vs 72 mismatch');
  assert.equal(mismatch.severity, 'error');
  assert.ok(mismatch.alternatives.some((a) => a.action.type === 'set_marks' && a.action.value === 100));
});

test('detectConstraintConflicts rejects impossible distribution (72 marks, 10 Qs, max 5 marks each) and offers feasible alternatives', () => {
  const spec = parseWrittenInstructions('Create a 72-mark test with only 10 questions and maximum 5 marks each.');
  const conflicts = detectConstraintConflicts({ spec, uiTargetMarks: 72 });
  const cap = conflicts.find((c) => c.id === 'infeasible-capacity');
  assert.ok(cap, 'Should detect infeasible capacity (10 * 5 = 50 < 72)');
  assert.equal(cap.severity, 'error');
  assert.ok(cap.alternatives.some((a) => a.action.type === 'set_max_per_q' && a.action.value === 8));
  assert.ok(cap.alternatives.some((a) => a.action.type === 'set_question_count' && a.action.value === 15));
  assert.ok(cap.alternatives.some((a) => a.action.type === 'set_marks' && a.action.value === 50));
});

test('parseWrittenInstructions extracts explicit section counts, points, and question types', () => {
  const spec = parseWrittenInstructions(
    'Create a 72-mark IGCSE Biology Paper 2 mock exam in 90 minutes. Section A: 10 multiple choice questions (10 marks). Section B: 5 structured questions (40 marks). Section C: 2 extended response questions (22 marks).',
  );
  assert.equal(spec.detectedMarks, 72);
  assert.equal(spec.hasExplicitStructure, true);
  assert.equal(spec.detectedQuestionCount, 17);
  assert.deepEqual(
    spec.detectedSections.map((s) => [s.code, s.marks, s.questionCount, s.marksPerQuestion]),
    [
      ['A', 10, 10, 1],
      ['B', 40, 5, 8],
      ['C', 22, 2, 11],
    ],
  );
  assert.deepEqual(
    spec.detectedSections.map((s) => s.questionType),
    ['multiple_choice', 'structured', 'extended'],
  );
  assert.deepEqual(
    detectConstraintConflicts({ spec, uiTargetMarks: 72 }).map((c) => c.id),
    [],
  );
});

test('parseWrittenInstructions never mistakes section totals in parentheses for per-question marks', () => {
  const spec = parseWrittenInstructions(
    'Section A: 10 multiple choice questions (10 marks)\nSection B: 5 structured questions (40 marks)',
  );
  assert.equal(spec.detectedSections[1].marks, 40);
  assert.equal(spec.detectedSections[1].marksPerQuestion, 8);
  assert.equal(spec.detectedMarks, 50);
});

test('parseWrittenInstructions reads "each worth N marks" plus an explicit total correctly', () => {
  const spec = parseWrittenInstructions('12 questions each worth 5 marks, total 60 marks.');
  assert.equal(spec.detectedMarks, 60);
  assert.equal(spec.detectedQuestionCount, 12);
  assert.equal(spec.detectedMarksPerQuestion, 5);
  assert.equal(spec.detectedSections.length, 0);
  assert.equal(
    detectConstraintConflicts({ spec, uiTargetMarks: 60 }).find((c) => c.id === 'count-perq-mismatch'),
    undefined,
  );
});

test('parseWrittenInstructions keeps a leading total when later text caps per-question marks', () => {
  const spec = parseWrittenInstructions('72 marks, 10 questions, max 5 marks each.');
  assert.equal(spec.detectedMarks, 72);
  assert.equal(spec.detectedQuestionCount, 10);
  assert.equal(spec.maxMarksPerQuestion, 5);
  const conflicts = detectConstraintConflicts({ spec, uiTargetMarks: 72 });
  assert.ok(conflicts.some((c) => c.id === 'infeasible-capacity' && c.severity === 'error'));
});

test('validateBlueprintCompliance verifies exact 72-mark sum and resource grounding', () => {
  const bp = buildAssessmentBlueprint({
    subjectName: 'Biology',
    targetTotalMarks: 72,
    resources: [{ id: 'r1', title: 'IGCSE Biology Syllabus 2026', category: 'syllabus' }],
  });
  const spec = parseWrittenInstructions('72-mark Biology mock exam with a graph question');
  const checks = validateBlueprintCompliance({
    blueprint: bp,
    spec,
    syncedResourceCount: 1,
  });
  const exact = checks.find((c) => c.id === 'exact-marks');
  assert.equal(exact?.status, 'pass');
  const grounded = checks.find((c) => c.id === 'resource-grounding');
  assert.equal(grounded?.status, 'pass');
});
