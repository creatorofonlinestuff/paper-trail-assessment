/**
 * Versioned studio assets.
 *
 * A stimulus or diagram is never overwritten in place: every save appends a
 * new immutable version, supersedes the previous one and records both the
 * content hash and the context-lock fingerprint of the question it was
 * validated against. Restoring history is then a matter of un-superseding a
 * row, and a question edit can be detected as a stale lock.
 *
 * Pure and deterministic. The database stores the records this module builds.
 */

import {
  contextFingerprint,
  validateAssetContext,
  type ContextLockIssue,
  type StimulusLike,
} from './contextLock.ts';
import type { DiagramSpec } from '../diagrams/technicalDiagram.ts';

export type StudioAssetKind = 'stimulus' | 'diagram';

export interface StudioAssetDraft {
  assessmentId: string;
  questionId: string;
  kind: StudioAssetKind;
  /** Structured, renderable specification: declarative JSON, never a blob. */
  spec: unknown;
  questionText: string;
  stimulus?: StimulusLike;
  diagram?: DiagramSpec;
  createdBy?: string;
  nowMs?: number;
}

export interface StudioAssetRecord {
  id: string;
  assessmentId: string;
  questionId: string;
  kind: StudioAssetKind;
  version: number;
  spec: unknown;
  contentHash: string;
  lockFingerprint: string;
  validation: { ok: boolean; issues: ContextLockIssue[] };
  superseded: boolean;
  createdBy: string;
  createdAtMs: number;
}

export interface AssetVersionResult {
  record: StudioAssetRecord;
  supersededIds: string[];
}

export function assetContentHash(spec: unknown): string {
  return contextFingerprint(spec);
}

export function latestAsset(
  records: readonly StudioAssetRecord[],
  questionId: string,
  kind: StudioAssetKind,
): StudioAssetRecord | null {
  const matching = records.filter((record) => record.questionId === questionId && record.kind === kind);
  if (!matching.length) return null;
  return matching.reduce((latest, record) => (record.version > latest.version ? record : latest));
}

export function activeAssets(records: readonly StudioAssetRecord[]): StudioAssetRecord[] {
  return records.filter((record) => !record.superseded);
}

/**
 * Appends one version. The lock runs against the question text; a mismatch
 * between a provided diagram/stimulus and that text is stored in `validation`
 * so the caller can refuse to persist an `ok: false` record.
 */
export function createAssetVersion(draft: StudioAssetDraft, existing: readonly StudioAssetRecord[] = []): AssetVersionResult {
  const questionId = String(draft.questionId || '').trim();
  if (!questionId) throw new Error('An asset needs a question id.');
  const kind: StudioAssetKind = draft.kind === 'diagram' ? 'diagram' : 'stimulus';
  const previous = existing.filter((record) => record.questionId === questionId && record.kind === kind);
  const version = previous.reduce((max, record) => Math.max(max, record.version), 0) + 1;
  const lock =
    draft.stimulus !== undefined || draft.diagram !== undefined
      ? validateAssetContext({ questionText: draft.questionText, stimulus: draft.stimulus, diagram: draft.diagram })
      : validateAssetContext({
          questionText: draft.questionText,
          ...(kind === 'diagram'
            ? { diagram: (draft.spec as DiagramSpec) ?? { kind: 'axes_chart' } }
            : { stimulus: (draft.spec as StimulusLike) ?? { kind: 'case_study' } }),
        });
  const contentHash = assetContentHash(draft.spec);
  const record: StudioAssetRecord = {
    id: `${kind}-${questionId}-v${version}-${contentHash.slice(0, 8)}`,
    assessmentId: String(draft.assessmentId || ''),
    questionId,
    kind,
    version,
    spec: draft.spec,
    contentHash,
    lockFingerprint: lock.fingerprint,
    validation: { ok: lock.ok, issues: lock.issues },
    superseded: false,
    createdBy: String(draft.createdBy || ''),
    createdAtMs: Number(draft.nowMs) || 0,
  };
  return { record, supersededIds: previous.filter((entry) => !entry.superseded).map((entry) => entry.id) };
}

/** True when the question or its stimulus changed since the lock was saved. */
export function assetIsStale(
  record: Pick<StudioAssetRecord, 'lockFingerprint'>,
  input: { questionText: string; stimulus?: StimulusLike; diagram?: DiagramSpec },
): boolean {
  const current = validateAssetContext(input);
  return current.fingerprint !== record.lockFingerprint;
}

/** Applies a version append to an in-memory list, mirroring the DB update. */
export function applyAssetVersion(
  records: readonly StudioAssetRecord[],
  version: AssetVersionResult,
): StudioAssetRecord[] {
  return [
    ...records.map((record) => (version.supersededIds.includes(record.id) ? { ...record, superseded: true } : record)),
    version.record,
  ];
}
