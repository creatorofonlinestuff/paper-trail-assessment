export interface CommandTermDefinition {
  term: string;
  level: string;
  expectation: string;
  checklist: string[];
}

export const COMMAND_TERM_GLOSSARY: Record<string, CommandTermDefinition> = {
  ANALYZE: {
    term: 'ANALYZE',
    level: 'AO2 / Higher-Order',
    expectation: 'Break down in order to bring out the essential elements or structure; identify parts and relationships.',
    checklist: ['Deconstruct into key components', 'Explain cause-and-effect relationships', 'Cite specific data/evidence'],
  },
  ANALYSE: {
    term: 'ANALYSE',
    level: 'AO2 / Higher-Order',
    expectation: 'Break down in order to bring out the essential elements or structure; identify parts and relationships.',
    checklist: ['Deconstruct into key components', 'Explain cause-and-effect relationships', 'Cite specific data/evidence'],
  },
  EVALUATE: {
    term: 'EVALUATE',
    level: 'AO3 / Synthesis & Judgement',
    expectation: 'Make an appraisal by weighing up the strengths and limitations, then reach a justified conclusion.',
    checklist: ['Present strengths & supporting evidence', 'Present limitations / counterarguments', 'State a reasoned final judgement'],
  },
  DISCUSS: {
    term: 'DISCUSS',
    level: 'AO3 / Balanced Argument',
    expectation: 'Offer a considered and balanced review that includes a range of arguments, factors, or hypotheses.',
    checklist: ['Examine multiple perspectives', 'Support claims with examples/theory', 'Synthesize a balanced conclusion'],
  },
  EXPLAIN: {
    term: 'EXPLAIN',
    level: 'AO2 / Mechanism & Reasoning',
    expectation: 'Give a detailed account including reasons or causes ("how" and "why").',
    checklist: ['State the underlying mechanism', 'Use logical causal connectors', 'Link directly to the scenario'],
  },
  COMPARE: {
    term: 'COMPARE',
    level: 'AO2 / Relational',
    expectation: 'Give an account of the similarities (and differences if "Compare and contrast") between two or more items.',
    checklist: ['Address both items side-by-side', 'Use explicit comparative language', 'Avoid separate unrelated summaries'],
  },
  CONTRAST: {
    term: 'CONTRAST',
    level: 'AO2 / Relational',
    expectation: 'Give an account of the differences between two or more items or situations.',
    checklist: ['Focus explicitly on differences', 'Pair corresponding attributes'],
  },
  CALCULATE: {
    term: 'CALCULATE',
    level: 'AO1–AO2 / Quantitative',
    expectation: 'Obtain a numerical answer showing the relevant stages in the working.',
    checklist: ['State formula used', 'Show intermediate substitution', 'Include S.I. units & appropriate sig figs'],
  },
  DERIVE: {
    term: 'DERIVE',
    level: 'AO2 / Mathematical',
    expectation: 'Manipulate a mathematical relationship to give a new equation or relationship.',
    checklist: ['Start from a fundamental identity', 'Show every algebraic step clearly'],
  },
  JUSTIFY: {
    term: 'JUSTIFY',
    level: 'AO3 / Evidence-Based',
    expectation: 'Give valid reasons or evidence to support an answer or conclusion.',
    checklist: ['State clear claim/decision', 'Back with quantitative or theoretical proof'],
  },
  DESCRIBE: {
    term: 'DESCRIBE',
    level: 'AO1 / Observational',
    expectation: 'Give a detailed account of a situation, event, pattern, or process.',
    checklist: ['Identify key trends or features', 'Quote values/units where applicable'],
  },
  OUTLINE: {
    term: 'OUTLINE',
    level: 'AO1 / Concise',
    expectation: 'Give a brief account or summary.',
    checklist: ['State main points concisely', 'Omit unnecessary narrative'],
  },
  STATE: {
    term: 'STATE',
    level: 'AO1 / Recall',
    expectation: 'Give a specific name, value, or other brief answer without explanation or calculation.',
    checklist: ['Provide exact term or value directly'],
  },
  IDENTIFY: {
    term: 'IDENTIFY',
    level: 'AO1 / Recognition',
    expectation: 'Provide an answer from a number of possibilities; recognize and state briefly.',
    checklist: ['Name the exact feature or factor'],
  },
  SUGGEST: {
    term: 'SUGGEST',
    level: 'AO2–AO3 / Application',
    expectation: 'Propose a solution, hypothesis, or other possible answer.',
    checklist: ['Apply theory to an unfamiliar context', 'Ensure plausibility'],
  },
  'TO WHAT EXTENT': {
    term: 'TO WHAT EXTENT',
    level: 'AO3 / Extended Judgement',
    expectation: 'Consider the merits or otherwise of an argument or concept; opinions and conclusions should be presented clearly.',
    checklist: ['Evaluate degree of validity', 'Weigh supporting vs opposing evidence', 'Conclude with a clear stance'],
  },
};

export function lookupCommandTerm(term: string): CommandTermDefinition {
  const key = String(term || '').trim().toUpperCase();
  return (
    COMMAND_TERM_GLOSSARY[key] || {
      term: key || 'RESPOND',
      level: 'Assessment Objective',
      expectation: 'Address the prompt directly using relevant domain terminology, evidence, and structured reasoning.',
      checklist: ['Read mark allocation carefully', 'Show clear reasoning or working'],
    }
  );
}
