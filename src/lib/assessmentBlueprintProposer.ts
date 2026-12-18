/**
 * Turns inspected resources into a ready-to-run assessment blueprint.
 *
 * Marks always sum exactly, the Bloom mix is explicit, and detected stimuli are
 * assigned to the sections that actually use them. Overrides are optional: the
 * defaults are always valid.
 */

import {
  summarizeInspections,
  type DetectedStimulus,
  type ResourceInspection,
} from './resourceInspector.ts';

export type BloomLevel = 'Remember' | 'Understand' | 'Apply' | 'Analyze' | 'Evaluate' | 'Create';

export interface ProposedBlueprintSection {
  title: string;
  marks: number;
  questionCount: number;
  bloomTargets: BloomLevel[];
  stimulusIds: string[];
  questionTypes: string[];
  rationale: string;
}

export interface ProposedBlueprint {
  title: string;
  subject: string;
  level: string;
  totalMarks: number;
  sections: ProposedBlueprintSection[];
  bloomMix: Record<BloomLevel, number>;
  rationale: string[];
  stimulusBlocks: DetectedStimulus[];
}

const BLOOM_MIXES: Record<'foundation' | 'balanced' | 'rigorous', Record<BloomLevel, number>> = {
  foundation: { Remember: 20, Understand: 30, Apply: 25, Analyze: 15, Evaluate: 8, Create: 2 },
  balanced: { Remember: 10, Understand: 20, Apply: 30, Analyze: 20, Evaluate: 15, Create: 5 },
  rigorous: { Remember: 5, Understand: 15, Apply: 25, Analyze: 30, Evaluate: 20, Create: 5 },
};

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

/** Split an integer total into parts using integer weights, preserving the total. */
export function splitMarksExactly(total: number, weights: number[]): number[] {
  const safeTotal = Math.max(0, Math.round(Number(total) || 0));
  const safeWeights = weights.map((weight) => Math.max(0, Number(weight) || 0));
  const sum = safeWeights.reduce((a, b) => a + b, 0) || 1;
  const raw = safeWeights.map((weight) => (safeTotal * weight) / sum);
  const parts = raw.map((value) => Math.floor(value));
  let remainder = safeTotal - parts.reduce((a, b) => a + b, 0);
  const order = raw
    .map((value, index) => ({ index, frac: value - Math.floor(value) }))
    .sort((a, b) => b.frac - a.frac || a.index - b.index);
  let cursor = 0;
  while (remainder > 0) {
    parts[order[cursor % order.length].index] += 1;
    remainder -= 1;
    cursor += 1;
  }
  return parts;
}

export function proposeAssessmentBlueprint(input: {
  inspections?: ResourceInspection[];
  targetMarks?: number;
  style?: 'foundation' | 'balanced' | 'rigorous';
} = {}): ProposedBlueprint {
  const inspections = Array.isArray(input.inspections) ? input.inspections.filter(Boolean) : [];
  const summary = summarizeInspections(inspections);
  const style =
    input.style === 'foundation' || input.style === 'rigorous' ? input.style : 'balanced';
  const totalMarks = clamp(Math.round(Number(input.targetMarks) || summary.recommendedMarks || 25), 10, 120);
  const threeSections = totalMarks >= 20;
  const weights = threeSections ? [0.25, 0.45, 0.3] : [0.55, 0.45];
  const marks = splitMarksExactly(totalMarks, weights);

  const templates = threeSections
    ? [
        {
          title: 'Section A · Core understanding',
          avgMarks: 3,
          bloomTargets: ['Remember', 'Understand'] as BloomLevel[],
          questionTypes: ['multiple_choice', 'short_answer'],
          rationale: 'Quick checks that the vocabulary and core idea are secure.',
        },
        {
          title: 'Section B · Stimulus application',
          avgMarks: 5,
          bloomTargets: ['Apply', 'Analyze'] as BloomLevel[],
          questionTypes: ['short_answer', 'data_response', 'calculation'],
          rationale: 'Multi-part questions anchored in the uploaded tables, passages and figures.',
        },
        {
          title: 'Section C · Extended transfer',
          avgMarks: 8,
          bloomTargets: ['Analyze', 'Evaluate', 'Create'] as BloomLevel[],
          questionTypes: ['extended_response', 'case_study'],
          rationale: 'Unfamiliar scenario that forces transfer and a justified judgement.',
        },
      ]
    : [
        {
          title: 'Section A · Core understanding',
          avgMarks: 2,
          bloomTargets: ['Remember', 'Understand'] as BloomLevel[],
          questionTypes: ['multiple_choice', 'short_answer'],
          rationale: 'Fast checks on the essential idea.',
        },
        {
          title: 'Section B · Applied response',
          avgMarks: 5,
          bloomTargets: ['Apply', 'Analyze', 'Evaluate'] as BloomLevel[],
          questionTypes: ['short_answer', 'extended_response'],
          rationale: 'One applied task using the uploaded material.',
        },
      ];

  const stimuli = summary.stimuli;
  let stimulusCursor = 0;
  const sections: ProposedBlueprintSection[] = templates.map((template, index) => {
    const sectionMarks = marks[index] || 0;
    const questionCount = Math.max(1, Math.min(sectionMarks, Math.round(sectionMarks / template.avgMarks)));
    const wantsStimulus = index > 0 && stimuli.length > 0;
    const sectionStimuli: string[] = [];
    if (wantsStimulus) {
      const take = Math.max(1, Math.min(stimuli.length - stimulusCursor, index === templates.length - 1 ? 2 : 1));
      for (let i = 0; i < take; i += 1) {
        const stimulus = stimuli[stimulusCursor % stimuli.length];
        stimulusCursor += 1;
        if (stimulus) sectionStimuli.push(stimulus.id);
      }
    }
    return {
      title: template.title,
      marks: sectionMarks,
      questionCount,
      bloomTargets: template.bloomTargets,
      stimulusIds: sectionStimuli,
      questionTypes: template.questionTypes,
      rationale: template.rationale,
    };
  });

  const rationale = [
    `${summary.resourceCount} resource(s) inspected, ${summary.readableCount} readable.`,
    `${summary.concepts.length} concept(s) and ${stimuli.length} usable stimulus block(s) detected.`,
    `Marks split ${sections.map((section) => section.marks).join(' + ')} = ${totalMarks}.`,
    style === 'foundation'
      ? 'Foundation profile: more recall and scaffolding.'
      : style === 'rigorous'
        ? 'Rigorous profile: more analysis, evaluation and transfer.'
        : 'Balanced profile: recall ladder into application and one extended transfer.',
  ];

  return {
    title: `${summary.subjects[0] || 'Interdisciplinary'} · ${totalMarks}-mark assessment`,
    subject: summary.subjects[0] || 'Interdisciplinary',
    level: inspections.find((item) => item.level && item.level !== 'Unspecified level')?.level || 'Unspecified level',
    totalMarks,
    sections,
    bloomMix: { ...BLOOM_MIXES[style] },
    rationale,
    stimulusBlocks: stimuli,
  };
}

export function validateProposedBlueprint(blueprint: ProposedBlueprint): { ok: boolean; issues: string[] } {
  const issues: string[] = [];
  if (!blueprint || !Array.isArray(blueprint.sections) || blueprint.sections.length === 0) {
    issues.push('Blueprint has no sections.');
    return { ok: false, issues };
  }
  const marks = blueprint.sections.reduce((sum, section) => sum + Number(section.marks || 0), 0);
  if (marks !== Number(blueprint.totalMarks)) {
    issues.push(`Section marks ${marks} do not equal total ${blueprint.totalMarks}.`);
  }
  const bloomTotal = Object.values(blueprint.bloomMix || {}).reduce((sum, value) => sum + Number(value || 0), 0);
  if (Math.abs(bloomTotal - 100) > 0.01) issues.push(`Bloom mix sums to ${bloomTotal}, expected 100.`);
  const stimulusIds = new Set((blueprint.stimulusBlocks || []).map((block) => block.id));
  for (const section of blueprint.sections) {
    if (Number(section.marks) <= 0) issues.push(`${section.title} has no marks.`);
    if (Number(section.questionCount) > Number(section.marks)) {
      issues.push(`${section.title} has more questions than marks.`);
    }
    for (const id of section.stimulusIds || []) {
      if (!stimulusIds.has(id)) issues.push(`${section.title} references unknown stimulus ${id}.`);
    }
  }
  return { ok: issues.length === 0, issues };
}
