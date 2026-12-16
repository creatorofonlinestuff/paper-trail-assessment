import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAssessmentBlueprint,
  buildRequestedStructureSlots,
  updateBlueprintSlotMarks,
} from './blueprintEngine';
import { parseWrittenInstructions } from './instructionSpecParser';

test('buildAssessmentBlueprint guarantees EXACT mark sum across all requested totals including 72', () => {
  const totals = [15, 24, 30, 40, 50, 60, 72, 80, 96, 100];
  for (const total of totals) {
    const bp = buildAssessmentBlueprint({
      subjectName: 'Biology',
      unitFocus: 'Unit 3 · Cell Transport',
      targetTotalMarks: total,
      style: 'mock_exam',
      criteria: [
        { name: 'Criterion A · Knowledge' },
        { name: 'Criterion B · Investigating' },
        { name: 'Criterion C · Processing' },
        { name: 'Criterion D · Reflecting' },
      ],
      resources: [
        { title: 'Biology_2025_Syllabus.pdf', category: 'syllabus' },
        { title: 'May_2024_Paper_2.pdf', category: 'question_paper' },
        { title: 'Osmosis_Class_Notes.pdf', category: 'slides_notes' },
      ],
    });
    const manualSum = bp.sections.flatMap((s) => s.slots).reduce((a, q) => a + q.marks, 0);
    assert.equal(manualSum, total, `Manual sum ${manualSum} !== target ${total}`);
    assert.equal(bp.actualTotalMarks, total);
    assert.equal(bp.validationIssues.length, 0, `Issues for ${total}: ${bp.validationIssues.join('; ')}`);
  }
});

test('72-mark exam creates realistic 3-section progressive architecture (not 18x4 superficial markers)', () => {
  const bp = buildAssessmentBlueprint({
    subjectName: 'Biology',
    targetTotalMarks: 72,
    globalContext: 'Scientific and technical innovation',
    resources: [{ title: 'May_2024_Paper_2.pdf', category: 'question_paper' }],
  });
  assert.equal(bp.sections.length, 3);
  const allSlots = bp.sections.flatMap((s) => s.slots);
  assert.ok(allSlots.length >= 6, `Expected >= 6 realistic questions, got ${allSlots.length}`);
  assert.equal(bp.sections[0].targetMarks, 24);
  assert.equal(bp.sections[1].targetMarks, 28);
  assert.equal(bp.sections[2].targetMarks, 20);
  assert.ok(allSlots.every((s) => s.linkedResources.length > 0));
  assert.ok(allSlots.every((s) => s.commandWord.length > 0));
});

test('buildAssessmentBlueprint honors explicit section requests exactly', () => {
  const spec = parseWrittenInstructions(
    'Create a 72-mark Biology mock. Section A: 10 multiple choice questions (10 marks). Section B: 5 structured questions (40 marks). Section C: 2 extended response questions (22 marks).',
  );
  const bp = buildAssessmentBlueprint({
    subjectName: 'Biology',
    targetTotalMarks: 72,
    resources: [{ title: 'IGCSE Biology Syllabus 2026', category: 'syllabus' }],
    sectionRequests: spec.detectedSections,
    requestedQuestionCount: spec.detectedQuestionCount,
    marksPerQuestion: spec.detectedMarksPerQuestion,
    minMarksPerQuestion: spec.minMarksPerQuestion,
    maxMarksPerQuestion: spec.maxMarksPerQuestion,
  });
  assert.equal(bp.targetTotalMarks, 72);
  assert.equal(bp.actualTotalMarks, 72);
  assert.deepEqual(
    bp.sections.map((s) => s.slots.length),
    [10, 5, 2],
  );
  assert.deepEqual(
    bp.sections.map((s) => s.targetMarks),
    [10, 40, 22],
  );
  assert.deepEqual(
    bp.sections.map((s) => [...new Set(s.slots.map((q) => q.questionType))]),
    [['multiple_choice'], ['structured'], ['extended']],
  );
  assert.deepEqual(
    bp.sections[1].slots.map((q) => q.marks),
    [8, 8, 8, 8, 8],
  );
});

test('buildRequestedStructureSlots mirrors explicit and global paper structures', () => {
  const spec = parseWrittenInstructions(
    '72-mark exam. Section A: 10 MCQs of 1 mark each. Section B: 5 structured questions of 10 marks each. Section C: 4 extended responses of 3 marks each.',
  );
  const explicitSlots = buildRequestedStructureSlots({
    targetTotalMarks: 72,
    sectionRequests: spec.detectedSections,
    requestedQuestionCount: spec.detectedQuestionCount,
  });
  assert.equal(explicitSlots.length, 19);
  assert.equal(explicitSlots.reduce((sum, q) => sum + q.marks, 0), 72);
  assert.equal(explicitSlots.filter((q) => q.sectionCode === 'A').length, 10);
  assert.ok(explicitSlots.filter((q) => q.sectionCode === 'B').every((q) => q.marks === 10));
  assert.ok(
    explicitSlots.filter((q) => q.sectionCode === 'C').every((q) => q.questionType === 'extended'),
  );

  const globalSlots = buildRequestedStructureSlots({
    targetTotalMarks: 60,
    requestedQuestionCount: 12,
    marksPerQuestion: 5,
  });
  assert.equal(globalSlots.length, 12);
  assert.equal(globalSlots.reduce((sum, q) => sum + q.marks, 0), 60);
  assert.ok(globalSlots.every((q) => q.marks === 5));
});

test('updateBlueprintSlotMarks flags mismatch when user manually alters a slot away from target total', () => {
  const bp = buildAssessmentBlueprint({ subjectName: 'Mathematics', targetTotalMarks: 50 });
  const firstSlot = bp.sections[0].slots[0];
  const edited = updateBlueprintSlotMarks(bp, firstSlot.slotId, firstSlot.marks + 5);
  assert.equal(edited.actualTotalMarks, 55);
  assert.ok(edited.validationIssues.some((i) => /does not equal target total/i.test(i)));
});
