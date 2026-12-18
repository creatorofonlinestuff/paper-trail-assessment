/**
 * Converts a validated AssessmentBlueprint into the DynamicSectionDraft model
 * used by the Paper Builder's structure rail. Keeps the AI-inferred structure
 * editable rather than locking the teacher into manual section editing.
 */

import type { AssessmentBlueprint, BlueprintQuestionType } from './blueprintEngine.ts';
import type { DynamicQuestionType, DynamicSectionDraft } from './subjectHierarchy.ts';

export function mapBlueprintQuestionType(type: BlueprintQuestionType): DynamicQuestionType {
  switch (type) {
    case 'multiple_choice':
      return 'multiple_choice';
    case 'proof':
    case 'extended':
      return 'long';
    case 'data_response':
    case 'structured':
    case 'short_answer':
    default:
      return 'short';
  }
}

export function blueprintToDynamicSections(blueprint: AssessmentBlueprint): DynamicSectionDraft[] {
  const sections = Array.isArray(blueprint?.sections) ? blueprint.sections : [];
  return sections.map((section, sectionIndex) => {
    const slots = Array.isArray(section.slots) ? section.slots : [];
    return {
      sectionId: `bp-${sectionIndex + 1}`,
      sectionNumber: sectionIndex + 1,
      title: String(section.title || `Section ${sectionIndex + 1}`),
      instructions: String(section.description || ''),
      questionCount: slots.length,
      questions: slots.map((slot, questionIndex) => ({
        slotId: String(slot.slotId || `bp-${sectionIndex + 1}-${questionIndex + 1}`),
        label: `${sectionIndex + 1}.${questionIndex + 1}`,
        promptHint: [slot.commandWord, slot.focusTopic]
          .map((part) => String(part || '').trim())
          .filter(Boolean)
          .join(' ')
          .slice(0, 200),
        question_type: mapBlueprintQuestionType(slot.questionType),
        marks: Math.max(0.5, Number(slot.marks) || 1),
      })),
    };
  });
}
