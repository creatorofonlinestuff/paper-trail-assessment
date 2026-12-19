/**
 * Rubric-based adjudication: Matter / Manner / Method scoring, speaker points
 * and a deterministic clash-by-clash chair verdict built from the flow sheet.
 */

import { buildClashGroups, impactWeight, type FlowSheet } from './flowSheet.ts';
import type { DebateSide } from './types.ts';

export interface AdjudicationRubric {
  matterMax: number;
  mannerMax: number;
  methodMax: number;
}

export const DEFAULT_DEBATE_RUBRIC: AdjudicationRubric = { matterMax: 40, mannerMax: 40, methodMax: 20 };

export interface SpeechScoreInput {
  speechId: string;
  speaker: string;
  teamId: string;
  matter: number;
  manner: number;
  method: number;
  comment?: string;
}

export type ScoreBand = 'excellent' | 'strong' | 'solid' | 'developing' | 'needs_work';

export interface SpeechScore extends SpeechScoreInput {
  total: number;
  percentage: number;
  speakerPoints: number;
  band: ScoreBand;
}

export interface ClashDecision {
  claimId: string;
  claimText: string;
  status: 'answered' | 'dropped';
  weighing: 'probability' | 'magnitude' | 'unweighed';
  winnerSide: DebateSide | 'tie';
  impactScore: number;
  rebuttalScore: number;
  explanation: string;
}

export interface ChairVerdict {
  clashes: ClashDecision[];
  summary: string;
  speakerPoints: Array<{ speaker: string; points: number }>;
  winningSide: DebateSide | 'tie';
  winningMargin: number;
}

export interface TeamTotal {
  total: number;
  average: number;
  percentage: number;
  speeches: number;
}

export interface Ballot {
  roundId: string;
  formatId: string;
  scores: SpeechScore[];
  teamTotals: Record<string, TeamTotal>;
  winnerTeamId: string | null;
  winnerReason: string;
  verdict: ChairVerdict;
}

export function clampScore(value: unknown, max: number): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return 0;
  return Math.max(0, Math.min(Math.max(0, Number(max) || 0), Math.round(parsed * 10) / 10));
}

export function bandForPercentage(percentage: number): ScoreBand {
  if (percentage >= 85) return 'excellent';
  if (percentage >= 70) return 'strong';
  if (percentage >= 55) return 'solid';
  if (percentage >= 40) return 'developing';
  return 'needs_work';
}

/** Maps 0-100% onto the common 60-100 speaker-point scale. */
export function speakerPointsFromPercentage(percentage: number): number {
  const safe = Math.max(0, Math.min(100, Number(percentage) || 0));
  return Math.round(60 + safe * 0.4);
}

export function scoreSpeech(input: SpeechScoreInput, rubric: AdjudicationRubric = DEFAULT_DEBATE_RUBRIC): SpeechScore {
  const matter = clampScore(input.matter, rubric.matterMax);
  const manner = clampScore(input.manner, rubric.mannerMax);
  const method = clampScore(input.method, rubric.methodMax);
  const maxTotal = rubric.matterMax + rubric.mannerMax + rubric.methodMax;
  const total = Math.round((matter + manner + method) * 10) / 10;
  const percentage = maxTotal > 0 ? Math.round((total / maxTotal) * 1000) / 10 : 0;
  return {
    ...input,
    matter,
    manner,
    method,
    total,
    percentage,
    speakerPoints: speakerPointsFromPercentage(percentage),
    band: bandForPercentage(percentage),
  };
}

function weighingMechanism(text: string): 'probability' | 'magnitude' | 'unweighed' {
  const lower = text.toLowerCase();
  if (/(probab|likelihood|likely|unlikely|chance|risk)/.test(lower)) return 'probability';
  if (/(magnitud|scale|severity|how many|millions|thousands|impact)/.test(lower)) return 'magnitude';
  return 'unweighed';
}

export function generateChairVerdict(scores: SpeechScore[], flow: FlowSheet | undefined, teamSides: Record<string, DebateSide>): ChairVerdict {
  const clashes: ClashDecision[] = [];
  if (flow) {
    for (const group of buildClashGroups(flow)) {
      const claimImpact = 1 + impactWeight(flow, group.claim.id);
      const rebuttalImpact = group.rebuttals.reduce((sum, rebuttal) => sum + 1 + impactWeight(flow, rebuttal.id), 0);
      const weighingText = flow.nodes
        .filter((node) => node.parentId === group.claim.id || node.targetId === group.claim.id || group.rebuttals.some((r) => r.id === node.parentId || r.id === node.targetId))
        .map((node) => node.text)
        .join(' ');
      const weighing = weighingMechanism(weighingText);
      let winnerSide: DebateSide | 'tie';
      if (group.status === 'dropped') {
        winnerSide = group.claim.side;
      } else if (claimImpact === rebuttalImpact) {
        winnerSide = 'tie';
      } else {
        winnerSide = claimImpact > rebuttalImpact ? group.claim.side : group.rebuttals[0].side;
      }
      const opponentSide: DebateSide = group.claim.side === 'proposition' ? 'opposition' : 'proposition';
      clashes.push({
        claimId: group.claim.id,
        claimText: group.claim.text.slice(0, 160),
        status: group.status,
        weighing,
        winnerSide,
        impactScore: Math.round(claimImpact * 10) / 10,
        rebuttalScore: Math.round(rebuttalImpact * 10) / 10,
        explanation:
          group.status === 'dropped'
            ? `Dropped argument: "${group.claim.text.slice(0, 60)}" was never answered, so ${group.claim.side} wins this clash by concession.`
            : `Answered clash (${weighing === 'unweighed' ? 'no explicit weighing' : weighing + ' weighing'}): ${group.claim.side} impact ${claimImpact} vs ${opponentSide} response ${rebuttalImpact} - ${winnerSide === 'tie' ? 'too close to call' : winnerSide + ' ahead'}.`,
      });
    }
  }

  const sideClashWins = { proposition: 0, opposition: 0 };
  for (const clash of clashes) {
    if (clash.winnerSide === 'proposition') sideClashWins.proposition += 1;
    if (clash.winnerSide === 'opposition') sideClashWins.opposition += 1;
  }

  const teamAverages = new Map<string, number>();
  for (const score of scores) {
    const list = teamAverages.get(score.teamId) || 0;
    teamAverages.set(score.teamId, list + score.percentage);
  }
  const byTeam = [...teamAverages.entries()].map(([teamId, sum]) => ({
    teamId,
    count: scores.filter((score) => score.teamId === teamId).length,
    average: sum / Math.max(1, scores.filter((score) => score.teamId === teamId).length),
  }));
  byTeam.sort((a, b) => b.average - a.average);
  const winningMargin = byTeam.length > 1 ? Math.round((byTeam[0].average - byTeam[1].average) * 10) / 10 : 0;

  let winningSide: DebateSide | 'tie' = 'tie';
  if (byTeam.length > 1) {
    winningSide = teamSides[byTeam[0].teamId] || 'tie';
  } else if (clashes.length) {
    winningSide = sideClashWins.proposition === sideClashWins.opposition
      ? 'tie'
      : sideClashWins.proposition > sideClashWins.opposition
        ? 'proposition'
        : 'opposition';
  }

  const dropped = clashes.filter((clash) => clash.status === 'dropped');
  const summaryParts = [
    clashes.length
      ? `${clashes.length} clash${clashes.length === 1 ? '' : 'es'} evaluated: ${sideClashWins.proposition} to proposition, ${sideClashWins.opposition} to opposition.`
      : 'No flow sheet was provided, so the verdict rests on speaker scores.',
    dropped.length ? `${dropped.length} dropped argument${dropped.length === 1 ? '' : 's'} decided by concession.` : '',
    byTeam.length > 1
      ? `Speaker scores put ${byTeam[0].teamId} ahead by ${winningMargin} points.`
      : '',
    `Overall: ${winningSide === 'tie' ? 'a tie on this ballot' : `${winningSide} takes the round`}.`,
  ].filter(Boolean);

  return {
    clashes,
    summary: summaryParts.join(' '),
    speakerPoints: scores.map((score) => ({ speaker: score.speaker, points: score.speakerPoints })),
    winningSide,
    winningMargin,
  };
}

export function buildBallot(input: {
  roundId: string;
  formatId: string;
  scores: SpeechScoreInput[];
  flow?: FlowSheet;
  rubric?: AdjudicationRubric;
  teamSides?: Record<string, DebateSide>;
}): Ballot {
  const rubric = input.rubric ?? DEFAULT_DEBATE_RUBRIC;
  const scores = (input.scores || []).map((score) => scoreSpeech(score, rubric));
  const teamTotals: Record<string, TeamTotal> = {};
  for (const score of scores) {
    const current = teamTotals[score.teamId] || { total: 0, average: 0, percentage: 0, speeches: 0 };
    teamTotals[score.teamId] = {
      total: Math.round((current.total + score.total) * 10) / 10,
      average: 0,
      percentage: 0,
      speeches: current.speeches + 1,
    };
  }
  for (const [teamId, total] of Object.entries(teamTotals)) {
    const average = total.total / Math.max(1, total.speeches);
    teamTotals[teamId] = { ...total, average: Math.round(average * 10) / 10, percentage: Math.round(average * 10) / 10 };
  }
  const ranked = Object.entries(teamTotals).sort((a, b) => b[1].average - a[1].average);
  const winnerTeamId = ranked.length > 1 && ranked[0][1].average !== ranked[1][1].average ? ranked[0][0] : null;
  const winnerReason = winnerTeamId
    ? `${winnerTeamId} leads on average rubric percentage (${ranked[0][1].average}%).`
    : 'Teams are level on rubric percentage.';

  const teamSides: Record<string, DebateSide> = { ...(input.teamSides || {}) };
  return {
    roundId: input.roundId,
    formatId: input.formatId,
    scores,
    teamTotals,
    winnerTeamId,
    winnerReason,
    verdict: generateChairVerdict(scores, input.flow, teamSides),
  };
}
