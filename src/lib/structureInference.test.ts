import test from 'node:test';
import assert from 'node:assert/strict';
import { blueprintToDynamicSections, mapBlueprintQuestionType } from './structureInference.ts';
import type { AssessmentBlueprint } from './blueprintEngine.ts';

const blueprint: AssessmentBlueprint = {
  id: 'bp-test',
  title: 'Test Blueprint',
  subjectName: 'Mathematics',
  programme: 'IB MYP 4-5',
  globalContext: 'Scientific and technical innovation',
  style: 'mock_exam',
  targetTotalMarks: 20,
  actualTotalMarks: 20,
  durationMinutes: 30,
  sections: [
    {
      code: 'A',
      title: 'Section A',
      description: 'Short response',
      targetMarks: 12,
      estimatedMinutes: 18,
      slots: [
        {
          slotId: 'A1',
          sectionCode: 'A',
          questionType: 'short_answer',
          commandWord: 'Explain',
          cognitiveDemand: 'application',
          marks: 4,
          estimatedMinutes: 5,
          criterionName: 'Criterion A',
          aoTag: 'AO2 Application',
          focusTopic: 'Fractions',
          linkedResources: [],
          traceabilityNote: '',
        },
        {
          slotId: 'A2',
          sectionCode: 'A',
          questionType: 'multiple_choice',
          commandWord: 'Identify',
          cognitiveDemand: 'recall',
          marks: 2,
          estimatedMinutes: 2,
          criterionName: 'Criterion A',
          aoTag: 'AO1 Knowledge',
          focusTopic: 'Equivalence',
          linkedResources: [],
          traceabilityNote: '',
        },
      ],
    },
    {
      code: 'B',
      title: 'Section B',
      description: 'Extended response',
      targetMarks: 8,
      estimatedMinutes: 12,
      slots: [
        {
          slotId: 'B1',
          sectionCode: 'B',
          questionType: 'extended',
          commandWord: 'Evaluate',
          cognitiveDemand: 'evaluation',
          marks: 8,
          estimatedMinutes: 12,
          criterionName: 'Criterion D',
          aoTag: 'AO3 Analysis & Evaluation',
          focusTopic: 'Real-world modelling',
          linkedResources: [],
          traceabilityNote: '',
        },
      ],
    },
  ],
  criteriaCoverage: [],
  aoCoverage: [],
  resourceEvidence: [],
  rationaleNote: '',
  validationIssues: [],
};

test('mapBlueprintQuestionType maps blueprint types to builder slot types', () => {
  assert.equal(mapBlueprintQuestionType('multiple_choice'), 'multiple_choice');
  assert.equal(mapBlueprintQuestionType('extended'), 'long');
  assert.equal(mapBlueprintQuestionType('proof'), 'long');
  assert.equal(mapBlueprintQuestionType('structured'), 'short');
  assert.equal(mapBlueprintQuestionType('data_response'), 'short');
  assert.equal(mapBlueprintQuestionType('short_answer'), 'short');
});

test('blueprintToDynamicSections preserves sections, slots, labels and marks', () => {
  const sections = blueprintToDynamicSections(blueprint);
  assert.equal(sections.length, 2);
  assert.equal(sections[0].title, 'Section A');
  assert.equal(sections[0].questions.length, 2);
  assert.deepEqual(sections[0].questions.map((q) => q.label), ['1.1', '1.2']);
  assert.deepEqual(sections[0].questions.map((q) => q.marks), [4, 2]);
  assert.equal(sections[0].questions[0].question_type, 'short');
  assert.equal(sections[0].questions[1].question_type, 'multiple_choice');
  assert.equal(sections[0].questions[0].promptHint, 'Explain Fractions');
  assert.equal(sections[1].questions[0].question_type, 'long');
  assert.equal(sections[1].questions[0].marks, 8);
});
