/** Language & Literature unseen-paper model (IB DP/MYP, A-Level, AP Literature). */

export type LangLitTextType =
  | 'prose_fiction'
  | 'poetry'
  | 'op_ed_speech'
  | 'satire'
  | 'visual_campaign'
  | 'paired_texts';

export type LangLitFocus = 'close_reading' | 'comparative' | 'rhetorical_analysis';

export type LangLitDifficulty = 'standard' | 'challenging' | 'advanced';

export type LangLitStrand =
  | 'understanding_interpretation'
  | 'analysis_evaluation'
  | 'focus_organization'
  | 'language_register';

export interface NumberedLine {
  number: number;
  text: string;
  showNumber: boolean;
}

export interface LangLitText {
  id: string;
  title: string;
  author: string;
  context: string;
  lines: string[];
}

export interface LangLitStimulus extends LangLitText {
  textType: LangLitTextType;
  numberedLines: NumberedLine[];
  wordCount: number;
  visualSvg?: string;
  pairedWith?: LangLitText & { numberedLines: NumberedLine[] };
}

export interface LineRange {
  start: number;
  end: number;
}

export type LangLitQuestionKind = 'guiding' | 'comparative' | 'short_response' | 'annotation';

export interface LangLitQuestion {
  id: string;
  kind: LangLitQuestionKind;
  prompt: string;
  lineRange: LineRange | null;
  strand: LangLitStrand;
  marks: number;
  techniqueFocus: string;
}

export interface LangLitLevel {
  level: string;
  descriptor: string;
}

export interface LangLitMarkingStrand {
  strand: LangLitStrand;
  label: string;
  maxLevel: number;
  levels: LangLitLevel[];
}

export interface LangLitQuestionScheme {
  questionId: string;
  lineRange: LineRange | null;
  marks: number;
  bands: Array<{ band: string; marks: string; descriptor: string }>;
  indicativeContent: string[];
  commonErrors: string[];
}

export interface LangLitMarkingGuide {
  strands: LangLitMarkingStrand[];
  totalMarks: number;
  exemplarThesis: string;
  exemplarEvidence: string[];
  questionSchemes: LangLitQuestionScheme[];
}

export interface LangLitPaper {
  id: string;
  title: string;
  textType: LangLitTextType;
  focus: LangLitFocus;
  difficulty: LangLitDifficulty;
  stimulus: LangLitStimulus;
  questions: LangLitQuestion[];
  markingGuide: LangLitMarkingGuide;
  generatedAtMs: number;
}

export interface LangLitRequest {
  textType: LangLitTextType;
  focus: LangLitFocus;
  difficulty?: LangLitDifficulty;
  gradeBand?: string;
  topicHint?: string;
  questionCount?: number;
}
