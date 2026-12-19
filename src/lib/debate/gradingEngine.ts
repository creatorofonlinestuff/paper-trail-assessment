/**
 * Nuanced debate grading engine.
 *
 * Deterministic analysis first (CWI, counter-engagement, fallacies,
 * steel-manning, weighing) so the same submission always produces the same
 * auditable JSON. A reasoning model can then refine the rationales using
 * `buildDebateGradingPrompt`, but the teacher always reviews the result.
 */

import { MODEL_CATALOG, parseCustomModelId } from '../modelCatalog.ts';
import { getDebateFormat } from './formats.ts';
import type {
  DebateGradingRequest,
  DebateGradingResponse,
} from '../contracts/apiContracts.ts';

export type WeighingMechanism = 'probability' | 'magnitude' | 'none';

export interface ArgumentAudit {
  argumentId: string;
  cwiComplete: boolean;
  counterEngaged: boolean;
  steelmanned: boolean;
  weighing: WeighingMechanism;
  fallacies: string[];
  rationale: string;
}

const FALLACY_PATTERNS: Array<{ name: string; re: RegExp }> = [
  { name: 'false_dichotomy', re: /\b(either|only two (options|choices)|there are only)\b/i },
  { name: 'straw_man', re: /\b(so you('| a)re saying|they basically want|what they really mean)\b/i },
  { name: 'ad_hominem', re: /\b(you('| a)re (wrong|biased|too young)|your team|unqualified|obviously biased)\b/i },
  { name: 'slippery_slope', re: /\b(will inevitably|next thing|before we know it|leads to total)\b/i },
  { name: 'appeal_to_authority', re: /\b(experts say|everyone knows|scientists agree)\b(?!.{0,80}\b(study|data|report)\b)/i },
  { name: 'hasty_generalization', re: /\b(always|never|everyone|no one)\b/i },
  { name: 'circular_reasoning', re: /\b(because it is|since it's) (obviously |clearly )?(true|right|good)\b/i },
  { name: 'appeal_to_emotion', re: /\b(think of the children|how would you feel|disgusting|terrible people)\b/i },
];

const PROBABILITY_WORDS = /\b(probab\w*|likely|unlikely|chance|risk|odds|almost certainly)\b/i;
const MAGNITUDE_WORDS = /\b(magnitude|scale|severity|millions|thousands|devastating|existential|how many)\b/i;

export function detectFallacies(text: string): string[] {
  return FALLACY_PATTERNS.filter((pattern) => pattern.re.test(text)).map((pattern) => pattern.name);
}

export function detectWeighing(text: string): WeighingMechanism {
  if (PROBABILITY_WORDS.test(text)) return 'probability';
  if (MAGNITUDE_WORDS.test(text)) return 'magnitude';
  return 'none';
}

export function hasWarrant(text: string): boolean {
  return /\b(because|since|as a result|therefore|which means|given that|due to)\b/i.test(text);
}

export function hasImpact(text: string): boolean {
  return /\b(impact|leads to|results in|so that|meaning|consequence|outweigh|harm|benefit)\b/i.test(text);
}

export function detectSteelman(text: string): boolean {
  return /\b(strongest (version|case)|even if|even assuming|best argument|steelman|conced\w*|grant\w* that)\b/i.test(text);
}

function studentSideArguments(request: DebateGradingRequest) {
  return request.arguments.filter((argument) => argument.side === request.studentSide);
}

function opposingArguments(request: DebateGradingRequest) {
  return request.arguments.filter((argument) => argument.side !== request.studentSide);
}

export function auditArgument(
  argument: DebateGradingRequest['arguments'][number],
  all: DebateGradingRequest['arguments'],
): ArgumentAudit {
  const text = argument.text;
  const warrant = argument.kind === 'warrant' || hasWarrant(text);
  const impact = argument.kind === 'impact' || hasImpact(text);
  const cwiComplete = Boolean(text.trim().length >= 80 && warrant && impact);
  const targetedByOpponent = all.some(
    (other) => other.side !== argument.side && (other.targets || []).includes(argument.id),
  );
  const counterEngaged = targetedByOpponent || (argument.kind === 'rebuttal' && (argument.targets || []).length > 0);
  const steelmanned = detectSteelman(text);
  const weighing = detectWeighing(text);
  const fallacies = detectFallacies(text);

  const missing = [
    text.trim().length < 80 ? 'thin explanation' : '',
    !warrant ? 'no warrant' : '',
    !impact ? 'no impact' : '',
  ].filter(Boolean);

  return {
    argumentId: argument.id,
    cwiComplete,
    counterEngaged,
    steelmanned,
    weighing,
    fallacies,
    rationale: cwiComplete
      ? `Complete CWI${weighing !== 'none' ? ` with ${weighing} weighing` : ''}${fallacies.length ? `; watch: ${fallacies.join(', ')}` : ''}.`
      : `Argument is missing ${missing.join(', ') || 'structure'}.`,
  };
}

function percentage(part: number, total: number): number {
  if (total <= 0) return 0;
  return Math.round((part / total) * 100);
}

function clamp100(value: number): number {
  return Math.max(0, Math.min(100, Math.round(value)));
}

export function bandForDebateScore(score: number): string {
  if (score >= 85) return 'excellent';
  if (score >= 70) return 'strong';
  if (score >= 55) return 'solid';
  if (score >= 40) return 'developing';
  return 'needs_work';
}

export function gradeDebateSubmission(request: DebateGradingRequest): DebateGradingResponse {
  const audits = request.arguments.map((argument) => auditArgument(argument, request.arguments));
  const studentArgs = studentSideArguments(request);
  const opponentArgs = opposingArguments(request);
  const studentAudits = audits.filter((audit) => studentArgs.some((argument) => argument.id === audit.argumentId));
  const opponentAudits = audits.filter((audit) => opponentArgs.some((argument) => argument.id === audit.argumentId));

  const cwiScore = percentage(studentAudits.filter((audit) => audit.cwiComplete).length, Math.max(1, studentAudits.length));
  const opponentClaims = opponentArgs.filter((argument) => argument.kind === 'claim');
  const engagedOpponents = opponentClaims.filter((claim) =>
    studentArgs.some((argument) => (argument.targets || []).includes(claim.id)),
  );
  const counterScore = percentage(engagedOpponents.length, Math.max(1, opponentClaims.length));
  const weighingScore = percentage(
    studentAudits.filter((audit) => audit.weighing !== 'none').length,
    Math.max(1, studentAudits.length),
  );
  const steelmanScore = percentage(
    opponentAudits.filter((audit) => audit.steelmanned).length,
    Math.max(1, opponentArgs.length),
  );
  const totalFallacies = audits.reduce((sum, audit) => sum + audit.fallacies.length, 0);
  const fallacyScore = clamp100(100 - totalFallacies * 12);
  const droppedClaims = opponentClaims.filter(
    (claim) => !studentArgs.some((argument) => (argument.targets || []).includes(claim.id)),
  ).length;
  const strategyScore = clamp100(counterScore - droppedClaims * 10 + (weighingScore >= 50 ? 10 : 0));

  const evidenceScore = percentage(
    studentArgs.filter((argument) => /\d|\b(study|data|report|source|evidence)\b/i.test(argument.text)).length,
    Math.max(1, studentArgs.length),
  );
  const matter = clamp100(cwiScore * 0.6 + evidenceScore * 0.25 + fallacyScore * 0.15);
  const method = clamp100(counterScore * 0.4 + weighingScore * 0.3 + strategyScore * 0.3);
  const fillerPenalty = /\b(um|uh|like|basically)\b/gi.test(request.transcript || '') ? 5 : 0;
  const manner = clamp100(55 + steelmanScore * 0.2 + (100 - totalFallacies * 10) * 0.15 - fillerPenalty);
  const speakerPoints = clamp100(60 + ((matter + manner + method) / 3) * 0.4);
  const band = bandForDebateScore(Math.round((matter + manner + method) / 3));

  const criteria: DebateGradingResponse['criteria'] = [
    {
      criterion: 'matter',
      score: matter,
      rationale: `${studentAudits.filter((audit) => audit.cwiComplete).length}/${studentArgs.length} arguments have complete CWI; ${evidenceScore}% cite evidence.`,
    },
    {
      criterion: 'manner',
      score: manner,
      rationale: `Delivery estimate from transcript structure, steel-manning (${steelmanScore}%) and ${totalFallacies} flagged fallacy pattern(s).`,
    },
    {
      criterion: 'method',
      score: method,
      rationale: `Engaged ${engagedOpponents.length}/${opponentClaims.length} opponent claims; ${droppedClaims} left unanswered; weighing in ${weighingScore}% of arguments.`,
    },
    {
      criterion: 'cwi',
      score: cwiScore,
      rationale: `Claims need a warrant and an impact. ${cwiScore}% currently do.`,
    },
    {
      criterion: 'counter_engagement',
      score: counterScore,
      rationale: `Direct rebuttals target ${engagedOpponents.length} of ${opponentClaims.length} opponent claims.`,
    },
    {
      criterion: 'fallacies',
      score: fallacyScore,
      rationale: totalFallacies
        ? `Flagged: ${[...new Set(audits.flatMap((audit) => audit.fallacies))].join(', ')}.`
        : 'No common fallacy patterns detected.',
    },
    {
      criterion: 'steelman',
      score: steelmanScore,
      rationale: `Opponent arguments restated fairly and answered in ${steelmanScore}% of cases.`,
    },
    {
      criterion: 'weighing',
      score: weighingScore,
      rationale:
        weighingScore > 0
          ? `Comparative weighing appears in ${weighingScore}% of arguments.`
          : 'No comparative weighing (magnitude vs probability) detected yet.',
    },
  ];

  const chairSummary = [
    `${studentArgs.length} student argument(s) audited against ${opponentArgs.length} opposing argument(s).`,
    droppedClaims > 0
      ? `${droppedClaims} opponent claim(s) went unanswered - a judge could decide those by concession.`
      : 'Every opponent claim received at least one direct response.',
    weighingScore === 0
      ? 'No weighing was offered, so the round rests on raw impact comparison.'
      : `Weighing appears in ${weighingScore}% of arguments.`,
    `Rubric: Matter ${matter} · Manner ${manner} · Method ${method} · Speaker points ${speakerPoints} (${band}).`,
  ].join(' ');

  return {
    roundId: request.roundId,
    overall: { matter, manner, method, speakerPoints, band },
    criteria,
    argumentAudit: audits,
    chairSummary,
    teacherReviewRequired: true,
    modelRouting: resolveDebateReasoningModels(),
  };
}

/* ---------------- Reasoning model routing ---------------- */

/**
 * Ordered reasoning-model chain for debate grading.
 * `DEBATE_REASONING_MODELS="openai:o4-mini,anthropic:claude-sonnet-5"` wins;
 * otherwise real deep/advanced models from the catalog are used.
 */
export function resolveDebateReasoningModels(env: Record<string, string | undefined> = process.env): string[] {
  const configured = String(env.DEBATE_REASONING_MODELS || '')
    .split(',')
    .map((id) => id.trim())
    .filter((id) => Boolean(parseCustomModelId(id)));
  if (configured.length) return [...new Set(configured)].slice(0, 8);
  return MODEL_CATALOG.filter((model) => model.tier === 'deep' || model.tier === 'advanced')
    .map((model) => `${model.provider}:${model.id}`)
    .slice(0, 4);
}

/* ---------------- Compact prompt for any reasoning model ---------------- */

const MAX_ARGUMENT_CHARS = 1200;
const MAX_TRANSCRIPT_CHARS = 8000;

export function buildDebateGradingPrompt(request: DebateGradingRequest): string {
  const format = getDebateFormat(request.format);
  const rubric = request.rubric || format.adjudication.rubric;
  const lines = [
    'You are the Papertrail debate adjudicator. Grade the student side only.',
    `MOTION: ${request.motion.slice(0, 2000)}`,
    `FORMAT: ${format.name} (${format.abbreviation}) · STUDENT SIDE: ${request.studentSide}`,
    `PAPER ACCESS: ${request.paperAccess}. The backend holds the full paper; you only see what is included below.`,
    '',
    'FORMAT RULES:',
    `- ${format.description}`,
    `- ${format.adjudication.prompt}`,
    `- Focus: ${format.adjudication.focus.join('; ')}`,
    `- POI: ${format.adjudication.poiRule}`,
    `- Crossfire: ${format.adjudication.crossfireRule}`,
    `- Speaker order: ${format.speeches.map((spec) => `${spec.order}. ${spec.label} (${Math.round(spec.durationSeconds / 60)}m)`).join(' → ')}`,
    '',
    'STUDENT ARGUMENTS:',
  ];
  for (const argument of request.arguments.filter((item) => item.side === request.studentSide)) {
    lines.push(
      `- [${argument.id}] ${argument.kind}${argument.targets?.length ? ` -> ${argument.targets.join(', ')}` : ''}: ${argument.text.slice(0, MAX_ARGUMENT_CHARS)}`,
    );
  }
  lines.push('', 'OPPONENT ARGUMENTS:');
  for (const argument of request.arguments.filter((item) => item.side !== request.studentSide)) {
    lines.push(`- [${argument.id}] ${argument.kind}: ${argument.text.slice(0, MAX_ARGUMENT_CHARS)}`);
  }
  if (request.transcript && request.paperAccess !== 'none') {
    lines.push('', 'TRANSCRIPT (student speech):', request.transcript.slice(0, MAX_TRANSCRIPT_CHARS));
  }
  lines.push(
    '',
    `RUBRIC: Matter ${rubric.matterMax} · Manner ${rubric.mannerMax} · Method ${rubric.methodMax}`,
    'EVALUATE for each argument: Claim-Warrant-Impact completeness, counter-argument engagement, logical fallacies, steel-manning of the opponent, and comparative weighing (probability vs magnitude).',
    'OUTPUT: strict JSON only, matching debateGradingResponseSchema (roundId, overall, criteria[], argumentAudit[], chairSummary, teacherReviewRequired=true, modelRouting[]).',
    'The teacher makes the final decision; never mark the paper as final.',
    `PREFERRED REASONING MODELS (in order): ${resolveDebateReasoningModels().join(', ')}`,
  );
  return lines.join('\n');
}
