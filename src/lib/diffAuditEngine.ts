export interface ResponseDiffItem {
  questionId: string;
  displayLabel: string;
  originalAnswer: string;
  revisedAnswer: string;
  changed: boolean;
  addedCount: number;
  removedCount: number;
}

export function computeResponseDiffs(
  originalAnswers: Record<string, string>,
  revisedAnswers: Record<string, string>,
  questionLabels: Record<string, string>,
): ResponseDiffItem[] {
  const allKeys = Array.from(new Set([...Object.keys(originalAnswers || {}), ...Object.keys(revisedAnswers || {})]));
  const diffs: ResponseDiffItem[] = [];

  for (const qId of allKeys) {
    const orig = String(originalAnswers[qId] || '').trim();
    const rev = String(revisedAnswers[qId] || '').trim();
    const changed = orig !== rev;
    const label = questionLabels[qId] || qId;

    let addedCount = 0;
    let removedCount = 0;
    if (changed) {
      const origWords = orig.split(/\s+/);
      const revWords = rev.split(/\s+/);
      addedCount = Math.max(0, revWords.length - origWords.length);
      removedCount = Math.max(0, origWords.length - revWords.length);
    }

    diffs.push({
      questionId: qId,
      displayLabel: label,
      originalAnswer: orig || '(No previous answer)',
      revisedAnswer: rev || '(Blank)',
      changed,
      addedCount,
      removedCount,
    });
  }

  return diffs;
}
