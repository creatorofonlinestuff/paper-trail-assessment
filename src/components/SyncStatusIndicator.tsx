import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock3,
  Cloud,
  CloudOff,
  HardDrive,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import {
  type LocalCapabilityProbe,
  type QueuedSyncTask,
  TASK_CAPABILITY_MATRIX,
  cancelQueuedSyncTask,
  clearFinishedSyncTasks,
  probeLocalCapabilities,
  processSyncQueue,
  readSyncQueue,
  resolveSyncState,
} from '../lib/syncQueueEngine';

export type SyncPhase = 'synced' | 'syncing' | 'local_offline' | 'demo';

export interface SyncStatusEventDetail {
  phase?: SyncPhase;
  label?: string;
  pendingCount?: number;
  lastSavedAt?: number;
  lastProviderErrorCode?: number | null;
}

/**
 * Helper any component/client can call to update the live topbar Sync Status indicator.
 */
export function emitSyncStatus(detail: SyncStatusEventDetail): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent<SyncStatusEventDetail>('papertrail:sync-state', { detail }));
}

function formatAgo(ts: number | null, now: number): string {
  if (!ts) return 'Ready';
  const diffSec = Math.max(0, Math.round((now - ts) / 1000));
  if (diffSec < 10) return 'Just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  const mins = Math.round(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.round(mins / 60);
  return `${hrs}h ago`;
}

export function SyncStatusIndicator({ demoMode }: { demoMode: boolean }) {
  const [probe, setProbe] = useState<LocalCapabilityProbe>(() => ({
    online: typeof navigator === 'undefined' ? true : navigator.onLine !== false,
    localStorageReady: true,
    indexedDbReady: typeof indexedDB !== 'undefined',
    localAiReady: true,
    canOperateLocalFirst: true,
    storageUsedBytes: null,
    storageQuotaBytes: null,
    storageUsageRatio: null,
    storageLow: false,
    checkedAt: Date.now(),
  }));
  const [isSyncing, setIsSyncing] = useState(false);
  const [pendingUploads, setPendingUploads] = useState(0);
  const [lastSavedAt, setLastSavedAt] = useState<number | null>(() => Date.now());
  const [lastLabel, setLastLabel] = useState<string>('');
  const [lastProviderErrorCode, setLastProviderErrorCode] = useState<number | null>(null);
  const [queuedTasks, setQueuedTasks] = useState<QueuedSyncTask[]>(() => readSyncQueue());
  const [activePanelTab, setActivePanelTab] = useState<'status' | 'queue' | 'capabilities'>('status');
  const [open, setOpen] = useState(false);
  const [nowTick, setNowTick] = useState(() => Date.now());
  const wrapRef = useRef<HTMLDivElement | null>(null);

  const refreshProbe = useCallback(async () => {
    const next = await probeLocalCapabilities();
    setProbe(next);
  }, []);

  const flushQueue = useCallback(
    async (opts?: { onlyTaskId?: string; forceAll?: boolean }) => {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        setLastLabel('Still offline — tasks stay safely queued until reconnected.');
        return;
      }
      setIsSyncing(true);
      try {
        const res = await processSyncQueue(opts);
        const latest = readSyncQueue();
        setQueuedTasks(latest);
        if (res.succeeded > 0) {
          setLastSavedAt(Date.now());
          setLastProviderErrorCode(null);
          setLastLabel(
            `Synced ${res.succeeded} queued task${res.succeeded === 1 ? '' : 's'} with cloud.`,
          );
        } else if (res.requeued > 0) {
          setLastProviderErrorCode(503);
          setLastLabel(
            `Cloud AI still busy (503) — ${res.requeued} task${res.requeued === 1 ? '' : 's'} scheduled for next retry.`,
          );
        } else if (res.failed > 0) {
          setLastLabel(`${res.failed} task${res.failed === 1 ? '' : 's'} reached retry limit.`);
        } else {
          setLastSavedAt(Date.now());
          setLastLabel(
            demoMode
              ? 'Local-first storage verified.'
              : 'All local & cloud records up to date.',
          );
        }
      } finally {
        setIsSyncing(false);
      }
    },
    [demoMode],
  );

  useEffect(() => {
    void refreshProbe();
    const onOnline = () => {
      void refreshProbe();
      setLastLabel('Connection restored — checking queued background tasks…');
      void flushQueue({ forceAll: true });
    };
    const onOffline = () => {
      void refreshProbe();
      setLastLabel('Switched to offline local-first mode.');
    };
    const onCustomState = (evt: Event) => {
      const d = (evt as CustomEvent<SyncStatusEventDetail>).detail || {};
      if (typeof d.pendingCount === 'number') setPendingUploads(Math.max(0, d.pendingCount));
      if (typeof d.lastSavedAt === 'number') setLastSavedAt(d.lastSavedAt);
      if (typeof d.label === 'string') setLastLabel(d.label);
      if ('lastProviderErrorCode' in d) {
        setLastProviderErrorCode(d.lastProviderErrorCode ?? null);
      }
      if (d.phase === 'syncing') setIsSyncing(true);
      else if (d.phase === 'synced' || d.phase === 'demo' || d.phase === 'local_offline') {
        setIsSyncing(false);
      }
    };
    const onQueueUpdated = (evt: Event) => {
      const next = (evt as CustomEvent<{ tasks?: QueuedSyncTask[] }>).detail?.tasks;
      setQueuedTasks(Array.isArray(next) ? next : readSyncQueue());
    };

    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    window.addEventListener('papertrail:sync-state', onCustomState);
    window.addEventListener('papertrail:sync-queue-updated', onQueueUpdated);

    // Gentle periodic retry tick when online and due tasks exist
    const interval = window.setInterval(() => {
      setNowTick(Date.now());
      const q = readSyncQueue();
      const hasDue = q.some((t) => t.status === 'queued' && t.next_retry_at <= Date.now());
      if (hasDue && navigator.onLine !== false) {
        void flushQueue();
      }
    }, 15000);

    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('papertrail:sync-state', onCustomState);
      window.removeEventListener('papertrail:sync-queue-updated', onQueueUpdated);
      window.clearInterval(interval);
    };
  }, [refreshProbe, flushQueue]);

  useEffect(() => {
    if (!open) return;
    void refreshProbe();
    const onDocClick = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDocClick);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      window.removeEventListener('keydown', onKey);
    };
  }, [open, refreshProbe]);

  const resolved = useMemo(
    () =>
      resolveSyncState({
        online: probe.online,
        demoMode,
        canOperateLocalFirst: probe.canOperateLocalFirst,
        storageLow: probe.storageLow,
        isSyncing,
        pendingUploads,
        queuedTasks,
        lastProviderErrorCode,
      }),
    [
      probe.online,
      probe.canOperateLocalFirst,
      probe.storageLow,
      demoMode,
      isSyncing,
      pendingUploads,
      queuedTasks,
      lastProviderErrorCode,
    ],
  );

  const activeQueueCount = queuedTasks.filter(
    (t) => t.status === 'queued' || t.status === 'retrying',
  ).length;
  const finishedQueueCount = queuedTasks.filter(
    (t) => t.status === 'succeeded' || t.status === 'failed',
  ).length;

  const storageLabel =
    probe.storageUsageRatio !== null
      ? `${Math.round(probe.storageUsageRatio * 100)}% used`
      : probe.localStorageReady
        ? 'Writable'
        : 'Restricted';

  return (
    <div className="sync-indicator-wrap" ref={wrapRef}>
      <button
        type="button"
        className={`sync-pill tone-${resolved.tone} state-${resolved.state}`}
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-label={`Sync status: ${resolved.shortLabel}`}
        title={resolved.headline}
        data-testid="sync-status-pill"
      >
        <span className="sync-dot" aria-hidden="true" />
        {!probe.online ? (
          <CloudOff size={13} aria-hidden="true" />
        ) : resolved.state === 'syncing' || resolved.state === 'retrying' ? (
          <RefreshCw size={13} className="pt-spin" aria-hidden="true" />
        ) : resolved.state === 'provider_error' || resolved.state === 'queued' ? (
          <Clock3 size={13} aria-hidden="true" />
        ) : resolved.state === 'storage_low' || resolved.state === 'sync_failed' ? (
          <AlertTriangle size={13} aria-hidden="true" />
        ) : demoMode ? (
          <HardDrive size={13} aria-hidden="true" />
        ) : (
          <Cloud size={13} aria-hidden="true" />
        )}
        <span>{resolved.shortLabel}</span>
      </button>

      {open && (
        <div
          className="sync-popover sync-popover-wide pt-animate-in"
          role="dialog"
          aria-label="Sync status and background queue"
          data-testid="sync-status-popover"
        >
          <div className="sync-popover-head">
            <strong>Sync &amp; Local-First Status</strong>
            <span className={`sync-net-tag ${probe.online ? 'is-on' : 'is-off'}`}>
              {probe.online ? 'Online' : 'Offline'}
            </span>
          </div>

          <div className="sync-pop-tabs" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={activePanelTab === 'status'}
              className={activePanelTab === 'status' ? 'active' : ''}
              onClick={() => setActivePanelTab('status')}
            >
              Status
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activePanelTab === 'queue'}
              className={activePanelTab === 'queue' ? 'active' : ''}
              onClick={() => setActivePanelTab('queue')}
              data-testid="sync-queue-tab"
            >
              Queue {activeQueueCount > 0 ? `(${activeQueueCount})` : ''}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activePanelTab === 'capabilities'}
              className={activePanelTab === 'capabilities' ? 'active' : ''}
              onClick={() => setActivePanelTab('capabilities')}
            >
              Offline tools
            </button>
          </div>

          {activePanelTab === 'status' && (
            <>
              <p className="sync-popover-copy">{resolved.headline}</p>
              <div className="sync-popover-meta is-two-col">
                <div>
                  <span>Local-first mode</span>
                  <strong className={probe.canOperateLocalFirst ? 'is-ok' : 'is-warn'}>
                    {probe.canOperateLocalFirst ? (
                      <>
                        <CheckCircle2 size={12} /> Ready
                      </>
                    ) : (
                      'Limited'
                    )}
                  </strong>
                </div>
                <div>
                  <span>Local storage</span>
                  <strong className={probe.storageLow ? 'is-warn' : ''}>{storageLabel}</strong>
                </div>
                <div>
                  <span>IndexedDB queue</span>
                  <strong>{probe.indexedDbReady ? 'Active' : 'Fallback'}</strong>
                </div>
                <div>
                  <span>Offline AI &amp; grader</span>
                  <strong className="is-ok">
                    <CheckCircle2 size={12} /> Ready
                  </strong>
                </div>
                <div>
                  <span>Queued 503 tasks</span>
                  <strong>{activeQueueCount}</strong>
                </div>
                <div>
                  <span>Last saved</span>
                  <strong>{formatAgo(lastSavedAt, nowTick)}</strong>
                </div>
              </div>
              {lastLabel && <div className="sync-popover-note">{lastLabel}</div>}
              <button
                type="button"
                className="sync-now-btn"
                onClick={() => void flushQueue({ forceAll: true })}
                disabled={isSyncing}
                data-testid="sync-now-btn"
              >
                <RefreshCw size={13} className={isSyncing ? 'pt-spin' : ''} />
                {!probe.online
                  ? 'Verify local snapshot'
                  : activeQueueCount > 0
                    ? `Retry ${activeQueueCount} queued now`
                    : 'Sync & probe now'}
              </button>
            </>
          )}

          {activePanelTab === 'queue' && (
            <div className="sync-queue-panel">
              {queuedTasks.length === 0 ? (
                <p className="sync-popover-copy">
                  No queued background tasks. If a cloud AI call returns <strong>503</strong> or you
                  go offline, it will automatically appear here and retry with exponential backoff.
                </p>
              ) : (
                <ul className="sync-queue-list">
                  {queuedTasks.slice(0, 8).map((t) => (
                    <li key={t.task_id} className={`sync-queue-item st-${t.status}`}>
                      <div className="sync-queue-main">
                        <strong>{t.label}</strong>
                        <span className="sync-queue-badge">
                          {t.status === 'queued'
                            ? t.error?.code
                              ? `${t.error.code} · retry ${t.attempts}/${t.max_attempts}`
                              : 'Queued'
                            : t.status === 'retrying'
                              ? 'Retrying…'
                              : t.status === 'succeeded'
                                ? 'Synced'
                                : 'Failed'}
                        </span>
                      </div>
                      <small>
                        {t.status === 'succeeded'
                          ? t.result_summary || 'Completed.'
                          : t.error?.message || 'Waiting for next retry window.'}
                      </small>
                      <div className="sync-queue-actions">
                        {(t.status === 'queued' || t.status === 'failed') && (
                          <button
                            type="button"
                            className="chatbot-subtle-link"
                            onClick={() =>
                              void flushQueue({ onlyTaskId: t.task_id, forceAll: true })
                            }
                            disabled={!probe.online || isSyncing}
                          >
                            Retry now
                          </button>
                        )}
                        <button
                          type="button"
                          className="chatbot-subtle-link"
                          onClick={() => cancelQueuedSyncTask(t.task_id)}
                        >
                          <X size={11} /> Remove
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
              {finishedQueueCount > 0 && (
                <button
                  type="button"
                  className="sync-now-btn"
                  onClick={() => clearFinishedSyncTasks()}
                >
                  <Trash2 size={12} /> Clear finished ({finishedQueueCount})
                </button>
              )}
            </div>
          )}

          {activePanelTab === 'capabilities' && (
            <ul className="sync-cap-list">
              {TASK_CAPABILITY_MATRIX.map((cap) => (
                <li key={cap.id}>
                  <div>
                    <strong>{cap.label}</strong>
                    <small>{cap.offlineNote}</small>
                  </div>
                  <span className={`sync-cap-tag ${cap.offlineAvailable ? 'is-ok' : 'is-q'}`}>
                    {cap.offlineAvailable ? 'Offline OK' : 'Auto-queue'}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
