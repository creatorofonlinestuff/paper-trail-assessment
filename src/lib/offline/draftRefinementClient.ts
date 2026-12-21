/**
 * Cloud transport for offline draft refinement.
 *
 * Returns null for an unreadable payload; the runner then keeps the local
 * draft and schedules a retry. Non-2xx responses throw so the retry backoff
 * applies. The server already enforces the mark budget, and the runner checks
 * it again before writing.
 */

import type { DraftQuestion } from '../questionBank/backgroundSynthesis.ts';
import type { OfflineDraftRecord } from './draftStore.ts';

function cleanRubric(raw: unknown): DraftQuestion['rubric'] {
  if (!Array.isArray(raw)) return [];
  const lines: DraftQuestion['rubric'] = [];
  for (const entry of raw.slice(0, 24)) {
    if (!entry || typeof entry !== 'object') continue;
    const record = entry as Record<string, unknown>;
    const code = record.code === 'M1' || record.code === 'A1' || record.code === 'R1' ? record.code : null;
    const text = String(record.text ?? '').trim().slice(0, 600);
    const marks = Math.round(Number(record.marks));
    if (!code || !text || !Number.isFinite(marks) || marks < 1 || marks > 20) continue;
    lines.push({ code, text, marks });
  }
  return lines;
}

export async function refineDraftInCloud(
  draft: OfflineDraftRecord,
  signal: AbortSignal,
): Promise<DraftQuestion | null> {
  const response = await fetch('/api/ai/refine-draft', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      stem: draft.stem,
      marks: draft.marks,
      rubric: draft.rubric,
      commandTerm: draft.commandTerm,
      topic: draft.topic,
      difficulty: draft.difficulty,
    }),
    signal,
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    throw new Error(`Cloud refinement failed (${response.status}). ${detail.slice(0, 200)}`.trim());
  }
  const body = await response.json().catch(() => null);
  const payload = body && typeof body === 'object' && 'payload' in body ? (body as { payload: unknown }).payload : body;
  if (!payload || typeof payload !== 'object') return null;
  const record = payload as Record<string, unknown>;
  const stem = String(record.stem ?? '').trim().slice(0, 4000);
  const rubric = cleanRubric(record.rubric);
  if (!stem || !rubric.length) return null;
  return {
    id: draft.id,
    stem,
    marks: draft.marks,
    commandTerm: draft.commandTerm,
    rubric,
    topic: draft.topic,
    difficulty: draft.difficulty,
    createdAtMs: draft.createdAtMs,
    source: 'ai-upgrade',
  };
}
