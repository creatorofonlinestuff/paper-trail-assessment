import type { CurriculumBoard } from './paperUtils';

export interface ReadyPaperPreset {
  id: string;
  title: string;
  subtitle: string;
  subjectName: string;
  topic: string;
  board: CurriculumBoard;
  programme: string;
  stakes: string;
  difficulty: string;
  sectionCount: number;
  count: number;
  tags: string[];
}

export const READY_MADE_PAPERS: ReadyPaperPreset[] = [
  {
    id: 'igcse-bio-data',
    title: 'IGCSE Biology · Data response',
    subtitle: 'Graph, table and practical skills with a 6-mark evaluation.',
    subjectName: 'Biology',
    topic: 'Transport in plants and osmosis',
    board: 'Cambridge',
    programme: 'Cambridge IGCSE / O-Level',
    stakes: 'SA',
    difficulty: 'rigorous',
    sectionCount: 2,
    count: 6,
    tags: ['data response', 'practical', 'osmosis'],
  },
  {
    id: 'cbse-10-maths-board',
    title: 'CBSE Class 10 Maths · Board drill',
    subtitle: 'Assertion-reason, case study and a 5-mark proof.',
    subjectName: 'Mathematics',
    topic: 'Coordinate geometry and trigonometry',
    board: 'CBSE',
    programme: 'CBSE Class 10 Board',
    stakes: 'Final Exam',
    difficulty: 'rigorous',
    sectionCount: 3,
    count: 10,
    tags: ['board', 'case study', 'proof'],
  },
  {
    id: 'myp4-interdisciplinary',
    title: 'IB MYP 4 · Interdisciplinary',
    subtitle: 'Global-context source pack with criterion-tagged tasks.',
    subjectName: 'Sciences',
    topic: 'Urban heat islands and sustainable design',
    board: 'IB',
    programme: 'MYP 4–5',
    stakes: 'SA',
    difficulty: 'rigorous',
    sectionCount: 3,
    count: 8,
    tags: ['interdisciplinary', 'global context', 'criteria'],
  },
  {
    id: 'dp-physics-p2',
    title: 'IB DP Physics · Paper 2',
    subtitle: 'Structured multi-part items with data booklet-style data.',
    subjectName: 'Physics',
    topic: 'Circular motion and gravitation',
    board: 'IB',
    programme: 'IB DP HL',
    stakes: 'Final Exam',
    difficulty: 'toughest',
    sectionCount: 3,
    count: 9,
    tags: ['DP', 'paper 2', 'multi-part'],
  },
  {
    id: 'igcse-english-reading',
    title: 'IGCSE English · Reading & writing',
    subtitle: 'Two unseen passages with summary and directed writing.',
    subjectName: 'English',
    topic: 'Unseen reading comprehension and directed writing',
    board: 'Cambridge',
    programme: 'Cambridge IGCSE / O-Level',
    stakes: 'SA',
    difficulty: 'balanced',
    sectionCount: 2,
    count: 6,
    tags: ['unseen', 'summary', 'writing'],
  },
  {
    id: 'universal-history-source',
    title: 'History · Source-based paper',
    subtitle: 'Four sources with origin, purpose and comparison tasks.',
    subjectName: 'History',
    topic: 'Industrialisation and social change',
    board: 'Universal',
    programme: 'Universal',
    stakes: 'SA',
    difficulty: 'balanced',
    sectionCount: 2,
    count: 7,
    tags: ['sources', 'comparison', 'provenance'],
  },
];

export function findReadyPaper(id: string): ReadyPaperPreset | null {
  return READY_MADE_PAPERS.find((preset) => preset.id === String(id || '')) || null;
}

export function buildReadyPaperBrief(preset: ReadyPaperPreset): string {
  return [
    `Create a complete ${preset.programme} paper for ${preset.subjectName} on "${preset.topic}".`,
    `Board: ${preset.board}. Stakes: ${preset.stakes}. Difficulty: ${preset.difficulty}.`,
    `Use ${preset.sectionCount} sections and about ${preset.count} gradable questions.`,
    'Every stimulus-driven question must print its own passage, table, graph or case study.',
    'Do not write bare recall filler; ladder from application to analysis to evaluation.',
    preset.tags.length ? `Emphasise: ${preset.tags.join(', ')}.` : '',
  ]
    .filter(Boolean)
    .join(' ');
}
