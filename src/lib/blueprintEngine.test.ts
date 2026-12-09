import test from 'node:test';
import assert from 'node:assert/strict';
import { buildAssessmentBlueprint, updateBlueprintSlotMarks } from './blueprintEngine';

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

test('updateBlueprintSlotMarks flags mismatch when user manually alters a slot away from target total', () => {
  const bp = buildAssessmentBlueprint({ subjectName: 'Mathematics', targetTotalMarks: 50 });
  const firstSlot = bp.sections[0].slots[0];
  const edited = updateBlueprintSlotMarks(bp, firstSlot.slotId, firstSlot.marks + 5);
  assert.equal(edited.actualTotalMarks, 55);
  assert.ok(edited.validationIssues.some((i) => /does not equal target total/i.test(i)));
});
