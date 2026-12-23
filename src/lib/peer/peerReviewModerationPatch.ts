/**
 * Pure planning for applying a ModerationPanel report to a peer-review pool.
 *
 * The panel speaks in script ids (`<submissionId>:<questionId>`), while the
 * peer-review repository stores one final mark per submission. Adjustments are
 * therefore grouped by submission and summed (a paper total is the sum of its
 * question marks), then capped at the submission's maximum.
 */

export interface PeerModerationAdjustment {
  scriptId: string;
  mark: number;
}

export interface PeerModerationTarget {
  submissionId: string;
  maxMarks: number;
}

export interface PeerModerationPlan {
  marksBySubmission: Record<string, number>;
  matched: number;
  skipped: string[];
}

export function planPeerModeration(
  adjustments: readonly PeerModerationAdjustment[],
  targets: readonly PeerModerationTarget[],
): PeerModerationPlan {
  const targetById = new Map(targets.map((target) => [String(target.submissionId), target]));
  const totals = new Map<string, number>();
  const skipped: string[] = [];

  for (const adjustment of adjustments) {
    const scriptId = String(adjustment?.scriptId ?? '');
    const separator = scriptId.indexOf(':');
    const submissionId = separator > 0 ? scriptId.slice(0, separator) : scriptId;
    const mark = Number(adjustment?.mark);
    if (!submissionId || !targetById.has(submissionId) || !Number.isFinite(mark)) {
      skipped.push(scriptId);
      continue;
    }
    totals.set(submissionId, (totals.get(submissionId) ?? 0) + Math.max(0, mark));
  }

  const marksBySubmission: Record<string, number> = {};
  for (const [submissionId, total] of totals) {
    const max = Number(targetById.get(submissionId)?.maxMarks) || 0;
    const rounded = Math.round(total * 100) / 100;
    marksBySubmission[submissionId] = max > 0 ? Math.min(max, rounded) : rounded;
  }

  return { marksBySubmission, matched: Object.keys(marksBySubmission).length, skipped };
}
