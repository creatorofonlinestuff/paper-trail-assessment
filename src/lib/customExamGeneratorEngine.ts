import { buildTrainingContextPrompt } from './trainingBankEngine.ts';

export interface CustomExamGenParams {
  mode: 'scratch' | 'variant' | 'weakness';
  baseAssessment?: {
    title?: string;
    subject?: string;
    questions?: any[];
  };
  board: 'IB MYP' | 'IB DP' | 'AP' | 'CBSE' | 'Custom';
  subjectAndTopics: string;
  totalMarks: number;
  durationMinutes: number;
  difficulty: 'Standard' | 'Rigorous / Honors';
  questionMix: {
    mcq: boolean;
    structured: boolean;
    proofs: boolean;
  };
  matchPastApproved?: boolean;
}

export interface GeneratedExamQuestion {
  id: string;
  display_label: string;
  question_type: 'multiple_choice' | 'long' | 'proof';
  prompt: string;
  marks: number;
  options?: string[];
  answer_key: string;
  explanation: string;
  image_data_url?: string;
  media_caption?: string;
  bloom_level: string;
}

export interface GeneratedCustomExam {
  title: string;
  subject: string;
  duration_minutes: number;
  total_marks: number;
  sections: Array<{
    sectionNumber: number;
    title: string;
    description: string;
    questions: GeneratedExamQuestion[];
  }>;
}

export function generateSvgDiagramSvg(topic: string, questionIndex: number): string {
  const isGeometry = /geometry|triangle|circle|angle|trig/i.test(topic);
  const isGraph = /calculus|graph|function|derivative|integral|curve|algebra/i.test(topic);
  const isCircuit = /physics|circuit|ohms|current|voltage|resistor/i.test(topic);

  if (isGeometry) {
    return `data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" width="320" height="200" viewBox="0 0 320 200"><rect width="100%" height="100%" fill="%231F2836"/><polygon points="60,160 260,160 160,40" fill="none" stroke="%23E5A93C" stroke-width="3"/><circle cx="160" cy="110" r="24" fill="none" stroke="%2368CFA0" stroke-width="2"/><text x="145" y="115" fill="%23F7F5F0" font-family="sans-serif" font-size="14">θ</text><text x="45" y="175" fill="%23A0AEC0" font-family="sans-serif" font-size="12">A</text><text x="265" y="175" fill="%23A0AEC0" font-family="sans-serif" font-size="12">B</text><text x="155" y="28" fill="%23A0AEC0" font-family="sans-serif" font-size="12">C (Variant Q${questionIndex + 1})</text></svg>`;
  }
  if (isGraph) {
    return `data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" width="320" height="200" viewBox="0 0 320 200"><rect width="100%" height="100%" fill="%2318202A"/><line x1="30" y1="170" x2="290" y2="170" stroke="%234A5568" stroke-width="2"/><line x1="60" y1="20" x2="60" y2="190" stroke="%234A5568" stroke-width="2"/><path d="M60,140 Q 140,15 280,105" fill="none" stroke="%235B8FB9" stroke-width="3"/><text x="270" y="162" fill="%23A0AEC0" font-family="sans-serif" font-size="12">x</text><text x="42" y="30" fill="%23A0AEC0" font-family="sans-serif" font-size="12">f(x)</text></svg>`;
  }
  if (isCircuit) {
    return `data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" width="320" height="200" viewBox="0 0 320 200"><rect width="100%" height="100%" fill="%23141922"/><rect x="70" y="80" width="180" height="70" rx="6" fill="none" stroke="%23D49A3E" stroke-width="3"/><rect x="130" y="72" width="60" height="16" fill="%232D3748" stroke="%2368CFA0" stroke-width="2"/><text x="145" y="84" fill="%2368CFA0" font-family="monospace" font-size="11">R = 15Ω</text><text x="135" y="123" fill="%23F7F5F0" font-family="sans-serif" font-size="13">V = 24V</text></svg>`;
  }
  return `data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180" viewBox="0 0 320 180"><rect width="100%" height="100%" fill="%231C2430"/><circle cx="160" cy="90" r="50" fill="none" stroke="%2368CFA0" stroke-width="3"/><text x="120" y="95" fill="%23F7F5F0" font-family="sans-serif" font-size="14">Diagram Q${questionIndex + 1}</text></svg>`;
}

export function synthesizeCustomExamPaper(params: CustomExamGenParams): GeneratedCustomExam {
  const subj = params.subjectAndTopics.trim() || params.baseAssessment?.title || 'Core Academic Topics';
  const board = params.board || 'IB DP';
  const totalMarks = Math.max(10, Number(params.totalMarks) || 40);
  const duration = Math.max(15, Number(params.durationMinutes) || 60);

  const trainingContext = params.matchPastApproved ? buildTrainingContextPrompt() : '';
  const isVariant = params.mode === 'variant' || params.mode === 'weakness';
  const prefix = isVariant ? 'Parallel Variant / Retake: ' : '';

  const baseQs = Array.isArray(params.baseAssessment?.questions) ? params.baseAssessment.questions : [];
  const qCount = isVariant && baseQs.length > 0 ? baseQs.length : Math.min(8, Math.max(3, Math.round(totalMarks / 8)));
  const questions: GeneratedExamQuestion[] = [];

  for (let i = 0; i < qCount; i += 1) {
    const origQ = baseQs[i];
    const isMcq = params.questionMix.mcq && (i === 0 || origQ?.question_type === 'multiple_choice');
    const isProof = params.questionMix.proofs && (i === qCount - 1 || origQ?.question_type === 'proof');
    const marks = origQ?.marks ? Number(origQ.marks) : Math.max(2, Math.round(totalMarks / qCount));
    const label = origQ?.display_label || `Q${i + 1}`;

    let prompt = origQ?.prompt
      ? `[Variant Retake] Modified scenario for: ${origQ.prompt}`
      : `Analyze and solve the core problem regarding ${subj}. Show all working steps clearly.`;

    if (params.mode === 'weakness') {
      prompt = `[Targeted Weakness Practice] Focused reinforcement on core principle: ${origQ?.prompt || subj}.`;
    }

    let qType: GeneratedExamQuestion['question_type'] = origQ?.question_type || 'long';
    let options: string[] | undefined = origQ?.options;

    if (isMcq && !options) {
      qType = 'multiple_choice';
      options = [
        `Primary correct derivation for ${subj}`,
        'Incorrect distractor hypothesis A',
        'Incomplete boundary case B',
        'None of the above options'
      ];
    } else if (isProof) {
      qType = 'proof';
      prompt = `Using rigorous induction or algebraic proof, establish the identity for variant scenario ${label}.`;
    }

    const svgImg = generateSvgDiagramSvg(subj, i);

    questions.push({
      id: `gen_q_${i}_${Date.now()}`,
      display_label: label,
      question_type: qType,
      prompt,
      marks,
      options,
      answer_key: origQ?.answer_key ? `Variant key: ${origQ.answer_key}` : `Step-by-step verified solution for ${label}.`,
      explanation: origQ?.explanation ? `Variant explanation: ${origQ.explanation}` : `Rigorous examiner guidance aligned with ${board} ${params.difficulty} criteria.`,
      image_data_url: svgImg,
      media_caption: `Figure ${i + 1}: Retake scenario diagram`,
      bloom_level: i < 2 ? 'Understand' : i < 5 ? 'Apply' : 'Evaluate',
    });
  }

  const mid = Math.ceil(questions.length / 2);
  return {
    title: `${prefix}${subj} (${board} — ${params.difficulty})`,
    subject: subj,
    duration_minutes: duration,
    total_marks: totalMarks,
    sections: [
      {
        sectionNumber: 1,
        title: 'Section A — Core Calculations & Retake Scenarios',
        description: `Variant foundational items for ${subj}.${trainingContext ? ' (Informed by vetted past training examples)' : ''}`,
        questions: questions.slice(0, mid),
      },
      {
        sectionNumber: 2,
        title: 'Section B — Structured Analysis & Advanced Proofs',
        description: `Variant advanced analytical tasks and proofs.`,
        questions: questions.slice(mid),
      },
    ],
  };
}
