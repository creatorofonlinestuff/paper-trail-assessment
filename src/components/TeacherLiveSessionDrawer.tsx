/**
 * Teacher live-session monitor: active attempts, dual-sync health and
 * free-response confidence alerts in one pt-ui drawer.
 *
 * It is deliberately data-driven: the caller passes the attempt rows, the
 * `FirebaseBridge.health()` snapshot and the PGlite status, so the same
 * component works in the real teacher portal and in the dev preview. QTI 2.1
 * and LTI 1.3 exports are generated from the supplied payloads - never faked.
 */

import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Clock3,
  Cloud,
  Database,
  Download,
  FileQuestion,
  Radio,
  RefreshCw,
  ShieldAlert,
  UserCheck,
  Users,
} from 'lucide-react';
import type { BridgeHealth } from '../lib/sync/firebaseBridge';
import type { FirebaseBridge } from '../lib/sync/firebaseBridge';
import { exportQtiAssessment, type QtiAssessment, type QtiPackage } from '../lib/interop/qti';
import { buildAgsScore, type AgsScore } from '../lib/interop/lti13';
import {
  Badge,
  Disclosure,
  Progress,
  Sheet,
  StatTile,
  Table,
  TBody,
  TD,
  TH,
  THead,
  TR,
  Tabs,
} from './ui/pt-ui';

export type LiveAttemptStatus = 'in_progress' | 'submitted' | 'flagged' | 'paused';

export interface LiveAttemptRow {
  attemptId: string;
  studentId: string;
  studentName: string;
  answered: number;
  totalQuestions: number;
  progress: number;
  status: LiveAttemptStatus;
  secondsRemaining?: number;
  focusLosses?: number;
  lastSeenAtMs?: number;
  extraMinutes?: number;
}

export interface LiveFreeResponseAlert {
  id: string;
  attemptId: string;
  studentName: string;
  questionLabel: string;
  criterionName: string;
  awarded: number;
  maxMarks: number;
  confidence: number;
  kind?: 'low_confidence' | 'plagiarism' | 'collusion';
}

export interface LivePgliteStatus {
  engine: string;
  backend: 'memory' | 'filesystem';
  label: string;
  outboxDepth?: number;
}

export interface LiveSyncSnapshot {
  bridge: BridgeHealth;
  pglite: LivePgliteStatus;
  capturedAtMs?: number;
}

export type LiveExportPayload = { kind: 'qti'; payload: QtiPackage } | { kind: 'lti'; payload: AgsScore };

export interface TeacherLiveSessionDrawerProps {
  open: boolean;
  onClose: () => void;
  assessmentTitle: string;
  attempts: LiveAttemptRow[];
  alerts: LiveFreeResponseAlert[];
  sync: LiveSyncSnapshot;
  session?: {
    displayName: string;
    role: 'teacher' | 'student';
    tier: 'primary' | 'offline_session';
    degraded: boolean;
  };
  qti?: QtiAssessment;
  lti?: { userId: string; scoreGiven: number; scoreMaximum: number; comment?: string };
  onExport?: (result: LiveExportPayload) => void;
  onRefreshSync?: () => Promise<LiveSyncSnapshot>;
  onGrantTime?: (attemptId: string, minutes: number) => void;
  onReviewAlert?: (alert: LiveFreeResponseAlert) => void;
  actorName?: string;
  initialTab?: 'attempts' | 'sync' | 'review';
}

const MINUTE_MS = 60_000;

function formatAgo(timestamp: number | null | undefined, nowMs: number): string {
  if (!timestamp) return 'never';
  const seconds = Math.max(0, Math.round((nowMs - timestamp) / 1000));
  if (seconds < 10) return 'just now';
  if (seconds < 60) return `${seconds}s ago`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  if (minutes < 24 * 60) return `${Math.round(minutes / 60)}h ago`;
  return `${Math.round((minutes * MINUTE_MS) / 86_400_000)}d ago`;
}

function formatRemaining(seconds: number | undefined): string {
  if (seconds == null || !Number.isFinite(seconds)) return '—';
  const clamped = Math.max(0, Math.round(seconds));
  const minutes = Math.floor(clamped / 60);
  return `${minutes}:${String(clamped % 60).padStart(2, '0')}`;
}

function statusTone(status: LiveAttemptStatus): 'success' | 'warning' | 'danger' | 'neutral' | 'accent' {
  if (status === 'submitted') return 'success';
  if (status === 'flagged') return 'danger';
  if (status === 'paused') return 'warning';
  return 'accent';
}

function statusLabel(status: LiveAttemptStatus): string {
  return status === 'in_progress' ? 'Writing' : status.charAt(0).toUpperCase() + status.slice(1);
}

function progressTone(progress: number): 'accent' | 'success' | 'warning' | 'danger' {
  if (progress >= 80) return 'success';
  if (progress >= 40) return 'accent';
  if (progress >= 15) return 'warning';
  return 'danger';
}

/** Real `FirebaseBridge.health()` plus the PGlite descriptor, in one snapshot. */
export async function readLiveSyncSnapshot(input: {
  bridge: FirebaseBridge;
  assessmentId: string;
  pglite: LivePgliteStatus;
  nowMs?: number;
}): Promise<LiveSyncSnapshot> {
  const bridge = await input.bridge.health(input.assessmentId);
  return { bridge, pglite: input.pglite, capturedAtMs: input.nowMs ?? Date.now() };
}

export function TeacherLiveSessionDrawer({
  open,
  onClose,
  assessmentTitle,
  attempts,
  alerts,
  sync,
  session,
  qti,
  lti,
  onExport,
  onRefreshSync,
  onGrantTime,
  onReviewAlert,
  actorName = 'Teacher',
  initialTab = 'attempts',
}: TeacherLiveSessionDrawerProps) {
  const [tab, setTab] = useState<'attempts' | 'sync' | 'review'>(initialTab);
  const [snapshot, setSnapshot] = useState<LiveSyncSnapshot>(sync);
  const [refreshing, setRefreshing] = useState(false);
  const [exportNote, setExportNote] = useState('');
  const nowMs = Date.now();

  useEffect(() => setSnapshot(sync), [sync]);
  useEffect(() => {
    if (open) setTab(initialTab);
  }, [open, initialTab]);

  const sortedAttempts = useMemo(
    () =>
      [...attempts].sort((left, right) => {
        const rank: Record<LiveAttemptStatus, number> = { flagged: 0, in_progress: 1, paused: 2, submitted: 3 };
        return rank[left.status] - rank[right.status] || left.studentName.localeCompare(right.studentName);
      }),
    [attempts],
  );
  const active = attempts.filter((attempt) => attempt.status === 'in_progress' || attempt.status === 'flagged').length;
  const submitted = attempts.filter((attempt) => attempt.status === 'submitted').length;
  const flagged = attempts.filter((attempt) => attempt.status === 'flagged').length;
  const meanProgress = attempts.length
    ? Math.round(attempts.reduce((sum, attempt) => sum + attempt.progress, 0) / attempts.length)
    : 0;

  const refresh = async () => {
    if (!onRefreshSync) return;
    setRefreshing(true);
    try {
      setSnapshot(await onRefreshSync());
      setExportNote('Sync health refreshed from the live bridge.');
    } catch (error) {
      setExportNote(`Could not refresh sync health: ${(error as Error)?.message || 'unavailable'}`);
    } finally {
      setRefreshing(false);
    }
  };

  const exportQti = () => {
    if (!qti) {
      setExportNote('No assessment payload is loaded for QTI export.');
      return;
    }
    const payload = exportQtiAssessment(qti);
    onExport?.({ kind: 'qti', payload });
    setExportNote(`QTI 2.1 package generated · ${Object.keys(payload.items).length} items · ${qti.title}`);
  };

  const exportLti = () => {
    if (!lti) {
      setExportNote('No grade payload is loaded for LTI passback.');
      return;
    }
    try {
      const payload = buildAgsScore(lti);
      onExport?.({ kind: 'lti', payload });
      setExportNote(`LTI 1.3 AGS score ready · ${payload.scoreGiven}/${payload.scoreMaximum}`);
    } catch (error) {
      setExportNote((error as Error)?.message || 'Could not build the AGS score.');
    }
  };

  const bridgeOk = !snapshot.bridge.lastError;
  const pgliteOk = snapshot.pglite.backend === 'filesystem' || snapshot.pglite.outboxDepth === 0;
  const reviewAlerts = [...alerts].sort((left, right) => left.confidence - right.confidence);

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
          <Radio size={16} /> Live session
        </span>
      }
      footer={
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', justifyContent: 'space-between' }}>
          <small className="muted" style={{ flex: '1 1 180px', minWidth: 0 }}>
            {exportNote || `Signed in as ${actorName} · exports never include answer keys.`}
          </small>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" className="text-button" onClick={exportQti} disabled={!qti} title="Export IMS QTI 2.1 package">
              <Download size={13} /> QTI 2.1
            </button>
            <button type="button" className="text-button" onClick={exportLti} disabled={!lti} title="Build the LTI 1.3 AGS grade passback">
              <Download size={13} /> LTI 1.3 grade
            </button>
          </div>
        </div>
      }
    >
      <div style={{ display: 'grid', gap: 14 }}>
        <div>
          <div className="eyebrow" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <Users size={12} /> {assessmentTitle}
          </div>
          <p className="muted small-note" style={{ margin: '4px 0 0' }}>
            Attempt progress, Firebase + PGlite sync health and free-response confidence in one place.
          </p>
          {session && (
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 8 }}>
              <Badge tone="accent"><UserCheck size={10} /> {session.role} claim</Badge>
              <Badge tone={session.tier === 'primary' ? 'success' : 'warning'}>
                {session.tier === 'primary' ? 'Firebase online' : 'Signed offline session'}
              </Badge>
              {session.degraded && <Badge tone="warning">degraded</Badge>}
              <Badge tone="outline">{session.displayName}</Badge>
            </div>
          )}
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(110px, 1fr))', gap: 8 }}>
          <StatTile label="Active" value={active} hint={`${attempts.length} attempts`} tone="accent" />
          <StatTile label="Submitted" value={submitted} hint="ready to grade" tone="success" />
          <StatTile label="Flagged" value={flagged} hint="needs a look" tone={flagged ? 'danger' : 'neutral'} />
          <StatTile label="Mean progress" value={`${meanProgress}%`} hint="across the room" />
        </div>

        <Tabs
          ariaLabel="Live session views"
          value={tab}
          onChange={(id) => setTab(id as 'attempts' | 'sync' | 'review')}
          items={[
            { id: 'attempts', label: 'Attempts', count: active },
            { id: 'sync', label: 'Sync health' },
            { id: 'review', label: 'FR review', count: reviewAlerts.length },
          ]}
        />

        {tab === 'attempts' && (
          <div style={{ display: 'grid', gap: 10 }}>
            {sortedAttempts.length === 0 ? (
              <p className="muted">No attempts have started yet.</p>
            ) : (
              <Table>
                <THead>
                  <TR>
                    <TH>Student</TH>
                    <TH>Progress</TH>
                    <TH>Status</TH>
                    <TH>Time left</TH>
                    <TH>Action</TH>
                  </TR>
                </THead>
                <TBody>
                  {sortedAttempts.map((attempt) => (
                    <TR key={attempt.attemptId}>
                      <TD>
                        <strong style={{ display: 'block', fontSize: 12.5 }}>{attempt.studentName}</strong>
                        <small className="muted">
                          seen {formatAgo(attempt.lastSeenAtMs, nowMs)}
                          {attempt.focusLosses ? ` · ${attempt.focusLosses} focus losses` : ''}
                        </small>
                      </TD>
                      <TD>
                        <Progress
                          value={attempt.progress}
                          tone={progressTone(attempt.progress)}
                          label={`${attempt.studentName} progress`}
                        />
                        <small className="muted">
                          {attempt.answered}/{attempt.totalQuestions} · {attempt.progress}%
                        </small>
                      </TD>
                      <TD>
                        <Badge tone={statusTone(attempt.status)}>{statusLabel(attempt.status)}</Badge>
                        {attempt.extraMinutes ? <div><small className="muted">+{attempt.extraMinutes}m</small></div> : null}
                      </TD>
                      <TD>{formatRemaining(attempt.secondsRemaining)}</TD>
                      <TD>
                        <button
                          type="button"
                          className="text-button"
                          onClick={() => onGrantTime?.(attempt.attemptId, 5)}
                          disabled={!onGrantTime || attempt.status === 'submitted'}
                          title="Grant five extra minutes"
                        >
                          <Clock3 size={12} /> +5m
                        </button>
                      </TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            )}
            <Disclosure summary="What counts as active?">
              <p>
                Active means an attempt is writing or flagged right now. Submitted attempts stay visible but are
                excluded from the active count, and every time grant is recorded against the attempt.
              </p>
            </Disclosure>
          </div>
        )}

        {tab === 'sync' && (
          <div style={{ display: 'grid', gap: 12 }}>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 10 }}>
              <section className="section-card" style={{ margin: 0, padding: 12 }}>
                <div className="eyebrow" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <Cloud size={12} /> Firebase mirror
                  <Badge tone={bridgeOk ? 'success' : 'warning'}>{bridgeOk ? 'healthy' : 'degraded'}</Badge>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 8, marginTop: 10 }}>
                  <StatTile label="Pending deltas" value={snapshot.bridge.pendingDeltas} tone={snapshot.bridge.pendingDeltas ? 'warning' : 'success'} />
                  <StatTile label="Last hydrate" value={formatAgo(snapshot.bridge.lastHydratedAtMs, nowMs)} />
                  <StatTile label="Namespace" value={<span style={{ fontSize: 12 }}>{snapshot.bridge.namespace}</span>} />
                  <StatTile label="Device" value={<span style={{ fontSize: 12 }}>{snapshot.bridge.deviceId}</span>} />
                </div>
                {snapshot.bridge.lastError && (
                  <p className="muted small-note" style={{ color: 'var(--danger)' }}>
                    <AlertTriangle size={11} /> {snapshot.bridge.lastError}
                  </p>
                )}
              </section>

              <section className="section-card" style={{ margin: 0, padding: 12 }}>
                <div className="eyebrow" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <Database size={12} /> PGlite
                  <Badge tone={pgliteOk ? 'success' : 'warning'}>{snapshot.pglite.backend}</Badge>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 8, marginTop: 10 }}>
                  <StatTile label="Engine" value={<span style={{ fontSize: 12 }}>{snapshot.pglite.engine}</span>} tone="accent" />
                  <StatTile label="Outbox" value={snapshot.pglite.outboxDepth ?? 0} tone={(snapshot.pglite.outboxDepth ?? 0) ? 'warning' : 'success'} />
                  <StatTile label="Mode" value={snapshot.pglite.backend === 'filesystem' ? 'durable' : 'memory'} hint={snapshot.pglite.backend === 'filesystem' ? 'survives restart' : 'serverless-safe'} />
                  <StatTile label="Captured" value={formatAgo(snapshot.capturedAtMs, nowMs)} />
                </div>
                <p className="muted small-note" style={{ marginBottom: 0 }}>
                  {snapshot.pglite.label}
                </p>
              </section>
            </div>

            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <button type="button" className="text-button" onClick={refresh} disabled={!onRefreshSync || refreshing}>
                <RefreshCw size={13} className={refreshing ? 'pt-spin' : ''} /> {refreshing ? 'Checking…' : 'Refresh health'}
              </button>
              <Badge tone={bridgeOk && pgliteOk ? 'success' : 'warning'}>
                {bridgeOk && pgliteOk ? 'Dual-sync ready' : 'Offline-first fallback'}
              </Badge>
            </div>

            <Disclosure summary="How the two stores stay consistent">
              <p>
                Writes commit to the local IndexedDB transport first, then mirror to Firestore. PGlite remains the
                fast relational engine; Firestore is the durable cold-start mirror. If either side is unavailable the
                outbox keeps the delta until an acknowledgement arrives, so nothing acknowledged locally is lost.
              </p>
            </Disclosure>
          </div>
        )}

        {tab === 'review' && (
          <div style={{ display: 'grid', gap: 10 }}>
            {reviewAlerts.length === 0 ? (
              <p className="muted">No free-response alerts. Every graded response cleared its confidence floor.</p>
            ) : (
              <Table>
                <THead>
                  <TR>
                    <TH>Student</TH>
                    <TH>Question</TH>
                    <TH>Confidence</TH>
                    <TH>Marks</TH>
                    <TH>Action</TH>
                  </TR>
                </THead>
                <TBody>
                  {reviewAlerts.map((alert) => (
                    <TR key={alert.id}>
                      <TD>
                        <strong style={{ display: 'block', fontSize: 12.5 }}>{alert.studentName}</strong>
                        <small className="muted">{alert.criterionName}</small>
                      </TD>
                      <TD>{alert.questionLabel}</TD>
                      <TD>
                        <Progress
                          value={Math.round(alert.confidence * 100)}
                          tone={alert.confidence >= 0.7 ? 'success' : alert.confidence >= 0.45 ? 'warning' : 'danger'}
                          label={`${alert.studentName} confidence`}
                        />
                        <small className="muted">{Math.round(alert.confidence * 100)}%</small>
                      </TD>
                      <TD>
                        <Badge tone={alert.kind === 'collusion' || alert.kind === 'plagiarism' ? 'danger' : alert.confidence < 0.45 ? 'warning' : 'neutral'}>
                          {alert.kind === 'collusion' ? (
                            <><ShieldAlert size={10} /> collusion</>
                          ) : alert.kind === 'plagiarism' ? (
                            <><ShieldAlert size={10} /> similarity</>
                          ) : (
                            `${alert.awarded}/${alert.maxMarks}`
                          )}
                        </Badge>
                      </TD>
                      <TD>
                        <button type="button" className="text-button" onClick={() => onReviewAlert?.(alert)} disabled={!onReviewAlert}>
                          Review
                        </button>
                      </TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            )}
            <Disclosure summary="Why confidence matters">
              <p>
                Each criterion grade carries a Wilson interval over its token evidence. A wide interval, a close
                race between bands, or a very short response raises the review flag. Teachers keep the final mark:
                an override is recorded with the teacher id and a note.
              </p>
            </Disclosure>
          </div>
        )}

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <Badge tone="outline"><FileQuestion size={10} /> {qti ? `${qti.items.length} QTI items` : 'No QTI payload'}</Badge>
          <Badge tone="outline"><Download size={10} /> {lti ? `AGS ${lti.scoreGiven}/${lti.scoreMaximum}` : 'No AGS payload'}</Badge>
          <Badge tone="outline"><Clock3 size={10} /> {attempts.length} attempts</Badge>
        </div>
      </div>
    </Sheet>
  );
}
