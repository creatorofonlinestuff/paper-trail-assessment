/**
 * Papertrail Tier-1 Offline Deterministic AI Engine
 *
 * Guarantees that Papertrail ALWAYS produces structured, exact-mark papers,
 * helpful chat guidance, answer keys, and draft grading feedback — even when
 * all AI providers are offline, rate-limited, or unconfigured.
 *
 * Pure TypeScript (zero Node-only imports) so it runs identically on the
 * Express backend AND directly inside the browser when offline.
 */
import {
  buildStudentGuidanceScaffold,
  type StudentGuidanceOutput,
} from './vaguePromptEngine.ts';

export interface OfflineQuestion {
  id: string;
  label: string;
  section_label: string;
  question_type: 'short_answer' | 'extended' | 'mcq' | 'structured_response';
  prompt: string;
  source?: string;
  marks: number;
  max_marks: number;
  command_term: string;
  criterion_label: string;
  ao_tag: string;
  answer_key: string;
  model_answer: string;
  rubric: string;
  marking_notes: string;
  topic: string;
}

export interface OfflinePaperResult {
  paperTitle: string;
  instructions: string;
  exactTotalMarks: number;
  layoutSummary: Array<{
    taskTitle: string;
    skill: string;
    marks: number;
    questionCount: number;
  }>;
  diffSummary: string[];
  autoRepairedDelta: number;
  questions: OfflineQuestion[];
  provider: 'local';
  model: 'papertrail-offline-v1';
  displayName: 'Papertrail Offline Engine';
  offlineFallback: true;
  fallbackTriggered: true;
  fallbackNotice: string;
}

const DEFAULT_FALLBACK_NOTICE =
  'Smart help is busy right now — using the built-in local workspace tools so you can keep working without interruption.';

function extractKeywordsFromBrief(brief: string, resourceTexts: string[]): string[] {
  const combined = `${brief} ${resourceTexts.slice(0, 4).join(' ').slice(0, 1800)}`;
  const stop = new Set([
    'marker', 'marks', 'mark', 'exam', 'paper', 'format', 'task', 'tasks', 'same', 'mock',
    'then', 'with', 'from', 'that', 'this', 'have', 'into', 'about', 'using', 'based',
    'your', 'their', 'make', 'create', 'build', 'write', 'question', 'questions', 'section',
    'rigor', 'rigoor', 'points', 'total', 'minutes', 'mins', 'should', 'would', 'could',
  ]);
  const counts = new Map<string, number>();
  for (const raw of combined.toLowerCase().match(/[a-z\u00c0-\u024f]{4,}/g) || []) {
    if (stop.has(raw)) continue;
    counts.set(raw, (counts.get(raw) || 0) + 1);
  }
  return Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10)
    .map(([w]) => w);
}

function parseTargetMarksFromBrief(brief: string, fallback: number): number {
  const m =
    brief.match(/\b(\d{1,3})\s*(?:-?\s*marker|marks?|pts?|points?)\b/i) ||
    brief.match(/\btotal\s*(?:of|:)?\s*(\d{1,3})\b/i);
  if (m) {
    const n = Number(m[1]);
    if (Number.isFinite(n) && n >= 4 && n <= 300) return Math.round(n);
  }
  return Math.max(4, Math.min(300, Math.round(fallback || 40)));
}

function allocateExactMarks(target: number, weights: number[]): number[] {
  if (weights.length === 0) return [];
  const totalWeight = weights.reduce((a, b) => a + b, 0) || weights.length;
  const raw = weights.map((w) => Math.max(1, Math.floor((w / totalWeight) * target)));
  let diff = target - raw.reduce((a, b) => a + b, 0);
  let idx = raw.length - 1;
  while (diff > 0) {
    raw[idx] += 1;
    diff -= 1;
    idx = idx === 0 ? raw.length - 1 : idx - 1;
  }
  idx = raw.length - 1;
  while (diff < 0) {
    if (raw[idx] > 1) {
      raw[idx] -= 1;
      diff += 1;
    }
    idx = idx === 0 ? raw.length - 1 : idx - 1;
  }
  return raw;
}

/**
 * Generates an exact-mark, structured assessment offline from a natural-language brief.
 * Honors explicit Listening / Reading / Compare-Contrast / Writing structures when mentioned.
 */
export function buildOfflineAutonomousPaper(params: {
  brief: string;
  subjectName?: string;
  programme?: string;
  globalContext?: string;
  targetTotalMarks?: number;
  durationMinutes?: number;
  resourceTitles?: string[];
  resourceExcerpts?: Array<{ title?: string; extracted_text?: string; text?: string }>;
  criteria?: Array<{ name?: string; code?: string }>;
  reasonNotice?: string;
}): OfflinePaperResult {
  const brief = String(params.brief || '').trim();
  const subject = String(params.subjectName || 'General Studies').trim() || 'General Studies';
  const programme = String(params.programme || 'IB MYP / DP').trim();
  const gc = String(params.globalContext || '').trim();
  const target = parseTargetMarksFromBrief(brief, params.targetTotalMarks || 72);
  const duration = Math.max(15, Math.min(240, Math.round(params.durationMinutes || Math.max(30, Math.round(target * 1.25)))));
  const resTitles = (params.resourceTitles || []).filter(Boolean);
  const resTexts = (params.resourceExcerpts || [])
    .map((r) => String(r?.extracted_text || r?.text || '').trim())
    .filter(Boolean);
  const keywords = extractKeywordsFromBrief(brief, resTexts);
  const primaryFocus = keywords.slice(0, 3).join(', ') || subject;
  const sourceHint = resTitles.length > 0 ? resTitles[0] : `${subject} syllabus materials`;

  const hasLangAcqPattern =
    /listening/i.test(brief) && /reading/i.test(brief) && /writing/i.test(brief);

  const questions: OfflineQuestion[] = [];
  const layoutSummary: OfflinePaperResult['layoutSummary'] = [];

  if (hasLangAcqPattern) {
    const compareMentioned = /compare|contrast/i.test(brief);
    const sectionSpecs = compareMentioned
      ? [
          { title: 'Task 1 · Listening Comprehension (A)', skill: 'Listening', weight: 10, criterion: 'Criterion A · Listening', cmd: 'Identify & Explain', qCount: 2, ao: 'AO1' },
          { title: 'Task 2 · Listening Analysis (A)', skill: 'Listening', weight: 10, criterion: 'Criterion A · Listening', cmd: 'Analyse', qCount: 2, ao: 'AO2' },
          { title: 'Task 3 · Reading Comprehension (B)', skill: 'Reading', weight: 10, criterion: 'Criterion B · Reading', cmd: 'Outline & Interpret', qCount: 2, ao: 'AO1' },
          { title: 'Task 4 · Reading Critique (B)', skill: 'Reading', weight: 10, criterion: 'Criterion B · Reading', cmd: 'Evaluate', qCount: 2, ao: 'AO2' },
          { title: 'Task 5 · Listening & Reading Compare/Contrast (A+B)', skill: 'Synthesis', weight: 8, criterion: 'Criteria A & B · Synthesis', cmd: 'Compare and contrast', qCount: 2, ao: 'AO3' },
          { title: 'Task 6 · Extended Writing Production (D)', skill: 'Writing', weight: 24, criterion: 'Criterion D · Writing', cmd: 'Discuss & Produce', qCount: 1, ao: 'AO3' },
        ]
      : [
          { title: 'Section A · Listening Comprehension', skill: 'Listening', weight: 24, criterion: 'Criterion A · Listening', cmd: 'Identify & Analyse', qCount: 3, ao: 'AO1' },
          { title: 'Section B · Reading Comprehension', skill: 'Reading', weight: 24, criterion: 'Criterion B · Reading', cmd: 'Interpret & Evaluate', qCount: 3, ao: 'AO2' },
          { title: 'Section C · Extended Writing', skill: 'Writing', weight: 24, criterion: 'Criterion D · Writing', cmd: 'Produce', qCount: 1, ao: 'AO3' },
        ];

    const sectionMarks = allocateExactMarks(target, sectionSpecs.map((s) => s.weight));
    sectionSpecs.forEach((sec, sIdx) => {
      const totalForSec = sectionMarks[sIdx];
      const qMarks = allocateExactMarks(
        totalForSec,
        Array.from({ length: sec.qCount }, (_, i) => i + 2),
      );
      layoutSummary.push({
        taskTitle: sec.title,
        skill: sec.skill,
        marks: totalForSec,
        questionCount: sec.qCount,
      });
      qMarks.forEach((m, qIdx) => {
        const label = `${sIdx + 1}.${qIdx + 1}`;
        const isExtended = m >= 8 || sec.skill === 'Writing';
        const stimulus =
          sec.skill === 'Listening'
            ? `[Audio Transcript Extract · ${sourceHint}] Speaker discusses perspectives on ${primaryFocus}${gc ? ` in relation to ${gc}` : ''}. Play twice with a 2-minute pause for note-taking.`
            : sec.skill === 'Reading'
              ? `[Reading Passage · ${sourceHint}] Authentic text examining ${primaryFocus}${gc ? ` through the lens of ${gc}` : ''}. Cite line references in your answers.`
              : sec.skill === 'Synthesis'
                ? `[Paired Texts · Listening + Reading] Compare the viewpoint heard in the audio clip with the author's tone and evidence in the written passage.`
                : undefined;

        const prompt =
          sec.skill === 'Writing'
            ? `**${sec.cmd}** (${m} marks): Write an authentic response (250–350 words) addressing ${primaryFocus}${gc ? ` framed by ${gc}` : ''}. Choose an appropriate register, organize clear paragraphs, and support your message with specific cultural and contextual details.`
            : sec.skill === 'Synthesis'
              ? `**${sec.cmd}** (${m} marks): Referring to both the ${qIdx === 0 ? 'audio stimulus (key claims & tone)' : 'written passage (implied perspective & audience)'}, explain one major similarity and one nuanced difference.`
              : `**${sec.cmd}** (${m} marks): Based on ${sec.title.toLowerCase()}, respond to the stimulus on ${primaryFocus} using precise textual evidence and justification.`;

        questions.push({
          id: `offline_q_${sIdx + 1}_${qIdx + 1}`,
          label,
          section_label: sec.title,
          question_type: isExtended ? 'extended' : 'structured_response',
          prompt,
          source: stimulus,
          marks: m,
          max_marks: m,
          command_term: sec.cmd,
          criterion_label: sec.criterion,
          ao_tag: sec.ao,
          answer_key: `Award up to ${m} mark${m === 1 ? '' : 's'}: concise claim linked to ${primaryFocus}, supported by explicit evidence from the stimulus and accurate justification.`,
          model_answer: `A top-band response (${m}/${m}) integrates specific details from the stimulus, maintains accurate subject/target-language conventions, and addresses the command term "${sec.cmd}" directly.`,
          rubric: `${sec.criterion} (${m} marks): Band 1–2 partial recall; Band 3–4 clear comprehension with minor gaps; Band 5–6 accurate analysis with evidence; Top band (${m}) thorough, nuanced synthesis.`,
          marking_notes: `Task ${label} → ${sec.criterion} (${sec.ao}) · Grounded in: ${sourceHint}`,
          topic: primaryFocus,
        });
      });
    });
  } else {
    // General 3-section progressive architecture (Knowledge -> Application -> Extended Evaluation)
    const cNames = (params.criteria || [])
      .map((c) => String(c?.name || c?.code || '').trim())
      .filter(Boolean);
    const critA = cNames[0] || 'Criterion A · Knowledge & Understanding';
    const critB = cNames[1] || 'Criterion B · Analysis & Application';
    const critC = cNames[2] || 'Criterion C · Evaluation & Synthesis';

    const secDefs =
      target <= 15
        ? [
            { title: 'Section A · Core Check', skill: 'Knowledge', weight: 4, criterion: critA, cmds: ['Outline', 'Explain'], ao: 'AO1' },
            { title: 'Section B · Applied Response', skill: 'Application', weight: 6, criterion: critB, cmds: ['Analyse'], ao: 'AO2' },
          ]
        : [
            { title: 'Section A · Foundation & Concepts', skill: 'Knowledge', weight: 30, criterion: critA, cmds: ['Define', 'Outline', 'Explain'], ao: 'AO1' },
            { title: 'Section B · Data & Applied Analysis', skill: 'Application', weight: 40, criterion: critB, cmds: ['Compare and contrast', 'Analyse', 'Apply'], ao: 'AO2' },
            { title: 'Section C · Extended Evaluation', skill: 'Evaluation', weight: 30, criterion: critC, cmds: ['Evaluate'], ao: 'AO3' },
          ];

    const secMarks = allocateExactMarks(target, secDefs.map((s) => s.weight));
    secDefs.forEach((sec, sIdx) => {
      const totalForSec = secMarks[sIdx];
      const qMarks = allocateExactMarks(
        totalForSec,
        sec.cmds.map((_, i) => i + 2),
      );
      layoutSummary.push({
        taskTitle: sec.title,
        skill: sec.skill,
        marks: totalForSec,
        questionCount: sec.cmds.length,
      });
      qMarks.forEach((m, qIdx) => {
        const cmd = sec.cmds[qIdx];
        const kw = keywords[(sIdx * 3 + qIdx) % Math.max(1, keywords.length)] || subject;
        const label = `${sIdx + 1}.${qIdx + 1}`;
        questions.push({
          id: `offline_q_${sIdx + 1}_${qIdx + 1}`,
          label,
          section_label: sec.title,
          question_type: m >= 8 ? 'extended' : m <= 3 ? 'short_answer' : 'structured_response',
          prompt: `**${cmd}** the role and significance of **${kw}** in ${subject}${gc ? `, referencing the global context *${gc}*` : ''}. Support your response with clear evidence and structured reasoning.`,
          source:
            sIdx === 1 && qIdx === 0
              ? `[Reference Stimulus · ${sourceHint}] Use your uploaded syllabus notes or data set on ${primaryFocus} to ground this section.`
              : undefined,
          marks: m,
          max_marks: m,
          command_term: cmd,
          criterion_label: sec.criterion,
          ao_tag: sec.ao,
          answer_key: `Award up to ${m} mark${m === 1 ? '' : 's'}: 1 mark per valid, distinct point linked to ${kw}, plus development/evidence marks aligned to "${cmd}".`,
          model_answer: `Full-mark response (${m}/${m}) accurately defines key terminology around ${kw}, applies concrete evidence from ${sourceHint}, and reaches a balanced, reasoned conclusion.`,
          rubric: `${sec.criterion} (${m} marks): Allocate credit for precision of concepts, quality of evidence, and explicit fulfilment of "${cmd}".`,
          marking_notes: `Offline blueprint slot ${label} → ${sec.criterion} (${sec.ao}) · Source: ${sourceHint}`,
          topic: kw,
        });
      });
    });
  }

  const exactTotal = questions.reduce((a, q) => a + q.marks, 0);

  return {
    paperTitle: `${subject} · ${programme} (${exactTotal} marks)`,
    instructions: `Answer all sections. Total: ${exactTotal} raw marks · Recommended time: ${duration} minutes. Achievement levels are graded separately using subject criteria.${gc ? ` Global Context: ${gc}.` : ''}`,
    exactTotalMarks: exactTotal,
    layoutSummary,
    diffSummary: [
      `Built ${questions.length} structured questions across ${layoutSummary.length} section(s) summing to exact ${exactTotal} marks.`,
      resTitles.length > 0
        ? `Linked ${resTitles.length} uploaded subject resource(s).`
        : 'Ready to refine with your own uploaded texts or smart help when connected.',
    ],
    autoRepairedDelta: 0,
    questions,
    provider: 'local',
    model: 'papertrail-offline-v1',
    displayName: 'Papertrail Offline Engine',
    offlineFallback: true,
    fallbackTriggered: true,
    fallbackNotice: params.reasonNotice || DEFAULT_FALLBACK_NOTICE,
  };
}

/**
 * Generates a calm, structured offline answer for Chatbot requests across all modes.
 */
export function buildOfflineChatReply(params: {
  message: string;
  mode?: string;
  role?: 'teacher' | 'student';
  reasonNotice?: string;
  studentContext?: Record<string, unknown>;
}): {
  reply: string;
  provider: 'local';
  model: 'papertrail-offline-v1';
  displayName: 'Papertrail Offline Engine';
  offlineFallback: true;
  fallbackTriggered: true;
  fallbackNotice: string;
  draftedQuestions: OfflineQuestion[] | null;
  sources: Array<{ title: string; uri: string }>;
  vaguePromptMeta?: Omit<StudentGuidanceOutput, 'reply' | 'leakedFinalAnswer'>;
} {
  const msg = String(params.message || '').trim();
  const mode = String(params.mode || 'general');
  const wantsPaper =
    params.role !== 'student' &&
    (mode === 'paper_maker' ||
      mode === 'toughest_paper_author' ||
      /\b(draft|create|generate|make|build|write)\b.*\b(question|questions|quiz|exam|paper|test)\b/i.test(msg));

  if (wantsPaper) {
    const marks = parseTargetMarksFromBrief(msg, 12);
    const paper = buildOfflineAutonomousPaper({
      brief: msg,
      targetTotalMarks: marks,
      subjectName: 'Assessment Draft',
    });
    const listText = paper.questions
      .map((q) => `- **Q${q.label}** (${q.marks} marks · *${q.command_term}*): ${q.prompt.replace(/\*\*/g, '')}`)
      .join('\n');
    const jsonBlock = JSON.stringify({ questions: paper.questions }, null, 2);
    return {
      reply:
        `Here is a structured **${paper.exactTotalMarks}-mark draft** built locally with exact mark validation:\n\n` +
        `${listText}\n\n` +
        `Click **Insert drafted questions into Builder** below to edit, customize stimuli, or export as JSON/PDF.\n\n` +
        `\`\`\`json\n${jsonBlock}\n\`\`\``,
      provider: 'local',
      model: 'papertrail-offline-v1',
      displayName: 'Papertrail Offline Engine',
      offlineFallback: true,
      fallbackTriggered: true,
      fallbackNotice: params.reasonNotice || DEFAULT_FALLBACK_NOTICE,
      draftedQuestions: paper.questions,
      sources: [],
    };
  }

  if (params.role === 'student') {
    const scaffold = buildStudentGuidanceScaffold({
      prompt: msg,
      context: params.studentContext,
    });
    const { reply, leakedFinalAnswer: _omit, ...meta } = scaffold;
    return {
      reply,
      provider: 'local',
      model: 'papertrail-offline-v1',
      displayName: 'Papertrail Offline Engine',
      offlineFallback: true,
      fallbackTriggered: true,
      fallbackNotice: params.reasonNotice || DEFAULT_FALLBACK_NOTICE,
      draftedQuestions: null,
      sources: [],
      vaguePromptMeta: meta,
    };
  }

  if (mode === 'grading_coach') {
    return {
      reply:
        `**Offline Rubric & Feedback Guide**\n\n` +
        `For: *"${msg.slice(0, 140)}"*\n\n` +
        `1. **Name one concrete strength first** — point to a specific claim, calculation, or quote the learner did well.\n` +
        `2. **Separate raw marks from achievement levels** — justify the band using the exact command word (*Outline* vs *Explain* vs *Evaluate*).\n` +
        `3. **Give one actionable next step** — e.g., *"Add a counter-perspective with one empirical example to reach the top band."*\n\n` +
        `_Template:_ "You accurately identified [concept] using [evidence]. To move into the next achievement band, link that evidence back to the impact and weigh one limitation."`,
      provider: 'local',
      model: 'papertrail-offline-v1',
      displayName: 'Papertrail Offline Engine',
      offlineFallback: true,
      fallbackTriggered: true,
      fallbackNotice: params.reasonNotice || DEFAULT_FALLBACK_NOTICE,
      draftedQuestions: null,
      sources: [],
    };
  }

  const isSimple = /simply|simple|example|step/i.test(msg);
  return {
    reply: isSimple
      ? `**Step-by-Step Breakdown (Local Mode)**\n\n` +
        `Topic: *"${msg.slice(0, 140)}"*\n\n` +
        `1. **Core idea:** State the main rule or definition in one short sentence.\n` +
        `2. **Why it happens:** Connect the cause to the effect using *because* or *therefore*.\n` +
        `3. **Concrete example:** Anchor your explanation with one named real-world or lab example.\n` +
        `4. **Quick self-check:** Cover your notes and try writing a 2-sentence explanation in your own words.\n\n` +
        `Tip: Switch to **Paper Maker** mode if you'd like me to generate insertable practice questions locally.`
      : `**Working with Local Study Tools**\n\n` +
        `I received: *"${msg.slice(0, 160)}"*\n\n` +
        `While live models are busy or disconnected, I can still help you right away with:\n` +
        `- **Exact-mark question drafts** (ask me to *"draft a 12-mark quiz on [topic]"*)\n` +
        `- **Rubric & feedback phrasing** (switch to *Grading Coach*)\n` +
        `- **Command-term pacing**: budget roughly **1.2 minutes per mark** and leave 5 minutes to review extended responses.\n\n` +
        `Re-send once connected for live-web synthesis.`,
    provider: 'local',
    model: 'papertrail-offline-v1',
    displayName: 'Papertrail Offline Engine',
    offlineFallback: true,
    fallbackTriggered: true,
    fallbackNotice: params.reasonNotice || DEFAULT_FALLBACK_NOTICE,
    draftedQuestions: null,
    sources: [],
  };
}

/**
 * Generates deterministic offline payloads for /api/ai-learning tasks
 * (paper, answer_guides, grading_assist, grade_whole_paper).
 */
export function buildOfflineLearningTaskResult(body: Record<string, any>, reasonNotice?: string): Record<string, any> {
  const rawTask = String(body?.task || 'paper');
  const task = rawTask === 'paper_generate' ? 'paper' : rawTask;
  const notice = reasonNotice || DEFAULT_FALLBACK_NOTICE;
  const meta = {
    provider: 'local',
    model: 'papertrail-offline-v1',
    displayName: 'Papertrail Offline Engine',
    offlineFallback: true,
    fallbackTriggered: true,
    fallbackNotice: notice,
  };

  if (task === 'answer_guides') {
    const qs = Array.isArray(body?.questions) ? body.questions : [];
    return {
      guides: qs.map((q: any, idx: number) => {
        const marks = Math.max(1, Number(q?.marks || q?.max_marks || 2));
        const cmd = String(q?.command_term || 'Explain');
        return {
          index: idx,
          answer_key: `Award up to ${marks} mark${marks === 1 ? '' : 's'}: 1 mark per distinct accurate point addressing "${cmd}", supported by clear reasoning or evidence from the prompt.`,
          explanation: `Top-band credit requires accurate terminology, direct reference to any stimulus/data, and full justification proportional to ${marks} marks.`,
        };
      }),
      _meta: meta,
    };
  }

  if (task === 'grading_assist') {
    const maxMarks = Math.max(1, Number(body?.max_marks || body?.marks || 4));
    const answer = String(body?.student_answer || body?.answer || '').trim();
    const words = answer ? answer.split(/\s+/).length : 0;
    const ratio = words === 0 ? 0 : Math.min(0.85, Math.max(0.25, words / Math.max(18, maxMarks * 14)));
    const suggested = Math.round(maxMarks * ratio);
    return {
      suggested_score: suggested,
      score: suggested,
      feedback:
        words === 0
          ? 'No response entered yet. Draft even a brief starting point linked to the command term.'
          : `Offline draft review (${words} words): verify factual accuracy against the mark scheme, check that the command term is fully addressed, and adjust the suggested ${suggested}/${maxMarks} mark before finalizing.`,
      requires_human_review: true,
      _meta: meta,
    };
  }

  // Default: paper generation
  const sectionsSpec = Array.isArray(body?.sections_spec) ? body.sections_spec : [];
  const specTotal = sectionsSpec.reduce(
    (sum: number, s: any) =>
      sum +
      (Array.isArray(s?.questions)
        ? s.questions.reduce((qs: number, q: any) => qs + Math.max(1, Number(q?.marks || 2)), 0)
        : 0),
    0,
  );
  const paper = buildOfflineAutonomousPaper({
    brief: String(body?.topic || body?.statement_of_inquiry || body?.material || body?.subject || 'Practice assessment'),
    subjectName: String(body?.subject || 'General Studies'),
    programme: String(body?.ib_programme || body?.board || 'IB MYP'),
    globalContext: String(body?.global_context || ''),
    targetTotalMarks: specTotal > 0 ? specTotal : Number(body?.total_marks || 24),
    resourceExcerpts: Array.isArray(body?.resource_excerpts) ? body.resource_excerpts : [],
    reasonNotice: notice,
  });

  return {
    paper: {
      title: paper.paperTitle,
      topic: String(body?.topic || body?.subject || 'Practice assessment'),
      instructions: paper.instructions,
      questions: paper.questions,
    },
    _meta: meta,
  };
}
