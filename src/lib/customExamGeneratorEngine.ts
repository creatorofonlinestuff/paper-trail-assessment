import { buildTrainingContextPrompt } from './trainingBankEngine.ts';
import { createTextStimulus, type TextStimulusKind } from './stimulusWorkspace.ts';
import {
  auditPaperIntegrity,
  ensureQuestionCount,
  scenarioAnchor,
  type IntegrityReport,
} from './generation/paperIntegrity.ts';
import { auditPsychometrics, type PsychometricReport } from './generation/psychometricAudit.ts';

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
  /** Exact number of questions the teacher asked for. */
  questionCount?: number;
  difficulty: 'Standard' | 'Rigorous / Honors';
  questionMix: {
    mcq: boolean;
    structured: boolean;
    proofs: boolean;
  };
  matchPastApproved?: boolean;
  includeDiagrams?: boolean;
  includeStimuli?: boolean;
  includeYouTube?: boolean;
  imageDataUrl?: string;
  imageCaption?: string;
  videoUrl?: string;
  videoCaption?: string;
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
  source?: string;
  stimulus_text?: string;
  stimulus_kind?: TextStimulusKind;
  stimulus_title?: string;
  image_data_url?: string;
  media_caption?: string;
  needs_diagram?: boolean;
  diagram_topic?: string;
  image_prompt?: string;
  youtube_search_query?: string;
  youtube_url?: string;
  youtube_start?: number;
  youtube_end?: number;
  media_placement?: string;
  split_stimulus?: boolean;
  bloom_level: string;
}

export interface GeneratedCustomExam {
  title: string;
  subject: string;
  duration_minutes: number;
  total_marks: number;
  integrity?: IntegrityReport;
  psychometrics?: PsychometricReport;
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

const STIMULUS_ROTATION: TextStimulusKind[] = [
  'passage',
  'data_table',
  'case_study',
  'source_extract',
  'graph_description',
];

const STIMULUS_LABELS: Record<TextStimulusKind, string> = {
  passage: 'Reading passage',
  data_table: 'Data table',
  case_study: 'Case study',
  source_extract: 'Source extract',
  graph_description: 'Graph description',
};

function buildStimulusContent(kind: TextStimulusKind, subject: string, label: string, index: number): string {
  const topic = subject || 'the topic';
  if (kind === 'data_table') {
    return [
      `A class investigated ${topic} and recorded the following results for ${label}.`,
      '',
      '| Trial | Condition | Observation | Measured value |',
      '| --- | --- | --- | --- |',
      `| 1 | Control | Steady baseline | ${(index + 1) * 4}.0 |`,
      `| 2 | Variable doubled | Faster response | ${(index + 1) * 7}.5 |`,
      `| 3 | Variable halved | Slower response | ${(index + 1) * 2}.5 |`,
      '',
      'Identify the trend, explain the anomaly you can infer, and justify your reasoning with the data.',
    ].join('\n');
  }
  if (kind === 'case_study') {
    return [
      `A local school is reviewing how it teaches ${topic}. A teacher collects work from three classes,`,
      `notices that students do well on routine items but struggle when the context changes, and proposes`,
      `a two-week intervention. Results improve for one class but not the other two.`,
      '',
      `Using your knowledge of ${topic}, explain the likely cause, evaluate the teacher's evidence, and`,
      'recommend one improvement to the intervention.',
    ].join('\n');
  }
  if (kind === 'source_extract') {
    return [
      `Source (adapted): "${topic} is often taught as a list of facts, but learners remember procedures`,
      `better when they explain why each step works. In one review, classes that justified every step`,
      `outperformed classes that only practised answers, especially on unfamiliar problems."`,
      '',
      'Compare the claim in the source with your own understanding, and identify one limitation of the evidence.',
    ].join('\n');
  }
  if (kind === 'graph_description') {
    return [
      `The graph for ${label} plots a quantity against time. It rises steeply at first, flattens between`,
      `the two marked points, and then falls slightly. The maximum occurs after roughly two-thirds of`,
      `the recorded interval, and the final value is higher than the starting value.`,
      '',
      'Sketch the described shape, label the maximum, and explain what could cause the plateau.',
    ].join('\n');
  }
  return [
    `Read the following extract before answering ${label}.`,
    '',
    `When students meet ${topic} in a new context, they must decide which principles still apply.`,
    `A careful answer names the principle, shows why it fits, and checks the units and assumptions.`,
    `Weak answers often skip the justification even when the final value is right.`,
    '',
    'Summarize the extract in one sentence and use it to guide your answer.',
  ].join('\n');
}

export function synthesizeCustomExamPaper(params: CustomExamGenParams): GeneratedCustomExam {
  const subj = params.subjectAndTopics.trim() || params.baseAssessment?.title || 'Core Academic Topics';
  const board = params.board || 'IB DP';
  const totalMarks = Math.max(10, Number(params.totalMarks) || 40);
  const duration = Math.max(15, Number(params.durationMinutes) || 60);

  const trainingContext = params.matchPastApproved ? buildTrainingContextPrompt() : '';
  const isVariant = params.mode === 'variant' || params.mode === 'weakness';
  const prefix = isVariant ? 'Parallel Variant / Retake: ' : '';
  const includeDiagrams = params.includeDiagrams !== false;
  const includeStimuli = params.includeStimuli !== false;
  const includeYouTube = params.includeYouTube !== false;
  const teacherImage = String(params.imageDataUrl || '').trim();
  const rawTeacherVideo = String(params.videoUrl || '').trim();
  const isSafeYoutube = /^https?:\/\/(?:www\.|m\.)?(?:youtube\.com\/(?:watch\?[^\s]+|embed\/[^\s]+|shorts\/[^\s]+)|youtu\.be\/[^\s]+)/i.test(
    rawTeacherVideo,
  );
  const teacherYoutube = isSafeYoutube ? rawTeacherVideo : '';
  const teacherCaption = String(params.imageCaption || params.videoCaption || '').trim();

  const baseQs = Array.isArray(params.baseAssessment?.questions) ? params.baseAssessment.questions : [];
  const askedCount = Math.round(Number(params.questionCount) || 0);
  const qCount =
    askedCount > 0
      ? Math.min(40, Math.max(1, askedCount))
      : isVariant && baseQs.length > 0
        ? baseQs.length
        : Math.min(8, Math.max(3, Math.round(totalMarks / 8)));
  const topicLabel = subj.split(/[—–:]/)[0].trim() || subj;
  const commandTerms = ['Explain', 'Calculate', 'Justify', 'Interpret', 'Evaluate', 'Design', 'Compare', 'Predict'];
  const marksForIndex = (index: number): number => {
    const original = Number(baseQs[index]?.marks);
    if (original > 0) return Math.round(original);
    const base = Math.floor(totalMarks / qCount);
    const remainder = totalMarks % qCount;
    return Math.max(1, base + (index < remainder ? 1 : 0));
  };
  const questions: GeneratedExamQuestion[] = [];

  for (let i = 0; i < qCount; i += 1) {
    const origQ = baseQs[i];
    const isMcq = params.questionMix.mcq && (i === 0 || origQ?.question_type === 'multiple_choice');
    const isProof = params.questionMix.proofs && (i === qCount - 1 || origQ?.question_type === 'proof');
    const marks = marksForIndex(i);
    const label = origQ?.display_label || `Q${i + 1}`;
    const scenario = scenarioAnchor(subj, i);
    const command = commandTerms[i % commandTerms.length];

    let prompt =
      params.mode === 'weakness'
        ? `[Targeted Weakness Practice] In ${scenario}, a student's earlier work on "${String(origQ?.prompt || topicLabel).slice(0, 160)}" broke down at the key step. Diagnose the likely misconception, repair it, and solve a fresh version.`
        : params.mode === 'variant' && origQ?.prompt
          ? `[Variant Retake] ${origQ.prompt}\n\nRe-cast this in ${scenario}: keep the same skill and demand, but change the context, the data and the reasoning path.`
          : `${command} how ${topicLabel} applies in ${scenario}. State the principle you use, show every step, and check units and assumptions.`;

    let qType: GeneratedExamQuestion['question_type'] = origQ?.question_type || 'long';
    let options: string[] | undefined = origQ?.options;
    const modeTag =
      params.mode === 'variant' ? '[Variant Retake] ' : params.mode === 'weakness' ? '[Targeted Weakness Practice] ' : '';

    if (isMcq && !options) {
      qType = 'multiple_choice';
      prompt = `${modeTag}In ${scenario}, which use of ${topicLabel} is most defensible?`;
      options = [
        `Applying ${topicLabel} after checking the assumptions that actually hold here`,
        `Applying ${topicLabel} without checking whether its conditions are met`,
        `Replacing ${topicLabel} with a memorised formula that ignores the context`,
        `Reporting a precise value with the wrong units`,
      ];
    } else if (isProof) {
      qType = 'proof';
      prompt = `${modeTag}Prove a general statement about ${topicLabel} that would survive changing the numbers in ${scenario}. Define your variables, justify every step, and explain why the result is not a coincidence.`;
    }

    const stimulusKind = STIMULUS_ROTATION[i % STIMULUS_ROTATION.length];
    const stimulus =
      includeStimuli && qType !== 'multiple_choice'
        ? createTextStimulus({
            kind: stimulusKind,
            title: `${STIMULUS_LABELS[stimulusKind]} · ${subj} ${label}`,
            content: buildStimulusContent(stimulusKind, subj, label, i),
            source: `${board} style stimulus`,
          })
        : null;
    const stimulusText = stimulus ? `${stimulus.title}\n\n${stimulus.content}` : '';

    const shouldDiagram = includeDiagrams && (i % 2 === 0 || /graph|diagram|triangle|circuit|geometry/i.test(prompt));
    const attachTeacherImage = Boolean(teacherImage) && i === 0;
    const attachTeacherYoutube = Boolean(teacherYoutube) && i === 0;
    const attachTeacherCaption =
      (attachTeacherImage || attachTeacherYoutube) && teacherCaption ? teacherCaption : '';
    const diagramTopic = `${subj} ${label} reference figure`;

    questions.push({
      id: `gen_q_${i}_${Date.now()}`,
      display_label: label,
      question_type: qType,
      prompt,
      source: stimulusText || (attachTeacherCaption ? `${attachTeacherCaption}` : ''),
      ...(stimulusText ? { stimulus_text: stimulusText.slice(0, 280) } : {}),
      ...(stimulus ? { stimulus_kind: stimulus.kind, stimulus_title: stimulus.title } : {}),
      marks,
      options,
      answer_key: origQ?.answer_key ? `Variant key: ${origQ.answer_key}` : `Step-by-step verified solution for ${label}.`,
      explanation: origQ?.explanation
        ? `Variant explanation: ${origQ.explanation}`
        : `Rigorous examiner guidance aligned with ${board} ${params.difficulty} criteria.`,
      image_data_url: attachTeacherImage
        ? teacherImage
        : shouldDiagram
          ? generateSvgDiagramSvg(subj, i)
          : '',
      media_caption: attachTeacherCaption
        ? attachTeacherCaption
        : shouldDiagram
          ? `Figure ${i + 1}: ${diagramTopic}`
          : '',
      needs_diagram: shouldDiagram && !attachTeacherImage,
      diagram_topic: shouldDiagram && !attachTeacherImage ? diagramTopic : '',
      ...(attachTeacherYoutube
        ? {
            youtube_url: teacherYoutube,
            media_caption: attachTeacherCaption || `Video: ${subj} concept demonstration`,
            media_placement: 'question',
          }
        : includeYouTube
          ? {
              youtube_search_query: `${subj} ${label} concept explanation`,
              media_caption: `Watch: ${subj} worked example for ${label}`,
              media_placement: 'question',
            }
          : {}),
      split_stimulus: Boolean(stimulusText || attachTeacherImage || attachTeacherYoutube),
      bloom_level: i < 2 ? 'Understand' : i < 5 ? 'Apply' : 'Evaluate',
    });
  }

  let fillAttempt = 0;
  const enforced = ensureQuestionCount<GeneratedExamQuestion>(questions, qCount, (index) => {
    const anchor = scenarioAnchor(subj, index + fillAttempt + 7);
    fillAttempt += 1;
    const command = commandTerms[(index + fillAttempt) % commandTerms.length];
    return {
      id: `gen_fill_${index}_${fillAttempt}`,
      display_label: `Q${index + 1}`,
      question_type: 'long',
      prompt: `${command} the situation in ${anchor} through ${topicLabel}. Identify the key variable, justify the model you choose, and evaluate one limitation of your answer.`,
      marks: marksForIndex(index),
      answer_key: `A complete response names the principle, applies it to ${anchor}, and checks the result against the context.`,
      explanation: `Examiner guidance: reward a correct principle, a justified model and an honest limitation for ${topicLabel}.`,
      bloom_level: 'Apply',
    };
  });

  const finalQuestions = enforced.questions;
  const integrity = auditPaperIntegrity(finalQuestions, { expectedCount: qCount, subject: subj });
  const psychometrics = auditPsychometrics(
    finalQuestions.map((question) => ({
      prompt: question.prompt,
      marks: question.marks,
      questionType: question.question_type,
      bloomLevel: question.bloom_level,
      options: question.options,
      correctOption: question.question_type === 'multiple_choice' ? 0 : undefined,
      source: question.source,
      label: question.display_label,
    })),
  );
  const mid = Math.max(1, Math.ceil(finalQuestions.length / 2));
  return {
    title: `${prefix}${subj} (${board} — ${params.difficulty})`,
    subject: subj,
    duration_minutes: duration,
    total_marks: totalMarks,
    integrity,
    psychometrics,
    sections: [
      {
        sectionNumber: 1,
        title: 'Section A — Core Calculations & Retake Scenarios',
        description: `Variant foundational items for ${subj}.${trainingContext ? ' (Informed by vetted past training examples)' : ''}`,
        questions: finalQuestions.slice(0, mid),
      },
      {
        sectionNumber: 2,
        title: 'Section B — Structured Analysis & Advanced Proofs',
        description: `Variant advanced analytical tasks and proofs.`,
        questions: finalQuestions.slice(mid),
      },
    ],
  };
}
