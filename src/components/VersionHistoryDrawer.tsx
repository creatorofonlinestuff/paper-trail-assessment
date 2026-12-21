import React, { useEffect, useMemo, useRef, useState } from 'react';
import { CloudOff, CloudUpload, GitCompare, History, RotateCcw, Save, ShieldCheck } from 'lucide-react';
import {
  acknowledgeDeltas,
  createSyncDelta,
  loadDeltaOutbox,
  loadVersionHistory,
  mergeSyncDeltas,
  pendingSyncDeltas,
  persistDeltaOutbox,
  persistVersionHistory,
  recordTestVersion,
  restoreTestVersion,
  summarizeVersionDiff,
  versionHistoryStats,
  type SyncDelta,
  type TestVersionHistory,
  type TestVersionSnapshot,
} from '../lib/versions/testVersionHistory';
import { Badge, Dialog, Popover, StatTile, Table, TBody, TD, TH, THead, TR, Tabs, Sheet } from './ui/pt-ui';
import { Button, Notice } from './UI';

export function VersionHistoryDrawer({
  assessmentId,
  content,
  authorName,
  onRestore,
  autoRecord = true,
  historyOverride,
  initialOpen = false,
  flushToken = 0,
}: {
  assessmentId: string;
  content: string;
  authorName: string;
  onRestore: (content: string, version: TestVersionSnapshot) => void;
  autoRecord?: boolean;
  historyOverride?: TestVersionHistory;
  initialOpen?: boolean;
  /** Changing this token records a snapshot immediately (AI generation, restore). */
  flushToken?: number;
}) {
  const [open, setOpen] = useState(initialOpen);
  const lastFlushRef = useRef(flushToken);
  const [tab, setTab] = useState<'history' | 'sync'>('history');
  const [history, setHistory] = useState<TestVersionHistory>(() => historyOverride || loadVersionHistory(assessmentId));
  const [outbox, setOutbox] = useState<SyncDelta[]>(() => loadDeltaOutbox(assessmentId));
  const [preview, setPreview] = useState<TestVersionSnapshot | null>(null);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (historyOverride) setHistory(historyOverride);
  }, [historyOverride]);

  useEffect(() => {
    if (!autoRecord || !content) return;
    const flush = flushToken !== lastFlushRef.current;
    lastFlushRef.current = flushToken;
    const timer = setTimeout(() => {
      void (async () => {
        const { history: next, duplicate } = await recordTestVersion(history, {
          content,
          author: authorName,
          label: flush ? 'AI generation snapshot' : 'Auto-saved edit',
          assessmentId,
        });
        if (duplicate) return;
        if (persistVersionHistory(next).ok) setHistory(next);
      })();
    }, flush ? 0 : 4000);
    return () => clearTimeout(timer);
  }, [content, assessmentId, authorName, autoRecord, history, flushToken]);

  const stats = useMemo(() => versionHistoryStats(history), [history]);
  const pending = pendingSyncDeltas(outbox);

  const saveNow = async () => {
    setBusy(true);
    try {
      const { history: next, snapshot, duplicate } = await recordTestVersion(history, {
        content,
        author: authorName,
        label: 'Manual snapshot',
        assessmentId,
      });
      if (!duplicate) persistVersionHistory(next);
      setHistory(next);
      setNotice(duplicate ? 'No changes since the last snapshot.' : `Saved version ${snapshot.version}.`);
    } finally {
      setBusy(false);
    }
  };

  const restore = (version: TestVersionSnapshot) => {
    const restored = restoreTestVersion(history, version.id);
    if (!restored.ok || restored.content == null) {
      setNotice(restored.error || 'Could not restore that version.');
      return;
    }
    onRestore(restored.content, version);
    setPreview(null);
    setNotice(`Restored version ${version.version}. The newer version is still in history.`);
  };

  const queueSync = async () => {
    setBusy(true);
    try {
      const head = history.versions[0];
      const delta = await createSyncDelta({
        assessmentId,
        baseContent: head?.content || '',
        targetContent: content,
        deviceId: 'this-device',
      });
      const merged = mergeSyncDeltas(outbox, [delta]);
      persistDeltaOutbox(assessmentId, merged);
      setOutbox(merged);
      setNotice(delta.ops.length ? `${delta.ops.length} changed lines queued for sync.` : 'Nothing new to sync.');
    } finally {
      setBusy(false);
    }
  };

  const ackAll = () => {
    const next = acknowledgeDeltas(outbox, pending.map((delta) => delta.id));
    persistDeltaOutbox(assessmentId, next);
    setOutbox(next);
    setNotice('Pending deltas marked as synced.');
  };

  const diff = preview ? summarizeVersionDiff(preview.content, content) : null;

  return (
    <>
      <Button type="button" variant="secondary" className="version-history-trigger" onClick={() => setOpen(true)}>
        <History size={14} /> Version history
        {history.versions.length > 0 && <span className="pt-tab-count">{history.versions.length}</span>}
      </Button>

      <Sheet open={open} onClose={() => setOpen(false)} title="Test versions & IT sync">
        {notice && (
          <Notice tone="info" onClose={() => setNotice('')}>
            {notice}
          </Notice>
        )}
        <div className="pt-queue-stats">
          <StatTile label="Versions" value={stats.count} hint={`Latest v${stats.latestVersion}`} tone="accent" />
          <StatTile label="Stored" value={`${Math.round(stats.totalBytes / 1024)} KB`} hint={`${stats.uniqueChunks} unique chunks`} />
          <StatTile label="Pending sync" value={pending.length} hint={pending.length ? 'Edits waiting to upload' : 'All clear'} tone={pending.length ? 'warning' : 'success'} />
          <StatTile label="Head" value={<code>{stats.headHash.slice(0, 10)}…</code>} hint="Merkle root" />
        </div>

        <div className="version-history-toolbar">
          <Tabs
            ariaLabel="Version history views"
            value={tab}
            onChange={setTab}
            items={[
              { id: 'history', label: 'History', count: history.versions.length },
              { id: 'sync', label: 'IT sync', count: pending.length },
            ]}
          />
          <div className="version-history-actions">
            <Button type="button" variant="secondary" onClick={() => void saveNow()} disabled={busy}>
              <Save size={13} /> Save snapshot
            </Button>
            <Popover
              ariaLabel="How versions are stored"
              align="end"
              trigger={<button type="button" className="text-button">How this is calculated</button>}
            >
              <div className="pt-how-calc">
                <strong>Immutable Merkle DAG</strong>
                <p>
                  Each snapshot is content-addressed with SHA-256 and linked to its parent. Content is split with
                  Rabin content-defined chunking, so unchanged chunks are shared across versions. Identical saves are
                  deduplicated. Sync deltas merge by id (commutative and idempotent) and acknowledgement only moves
                  forward.
                </p>
              </div>
            </Popover>
          </div>
        </div>

        {tab === 'history' ? (
          history.versions.length === 0 ? (
            <p className="simple-empty">No versions yet. Edit the paper or save a snapshot to start the trail.</p>
          ) : (
            <Table>
              <THead>
                <TR>
                  <TH>Version</TH>
                  <TH>Saved</TH>
                  <TH>Size</TH>
                  <TH>Actions</TH>
                </TR>
              </THead>
              <TBody>
                {history.versions.map((version) => (
                  <TR key={version.id}>
                    <TD>
                      <strong>v{version.version}</strong> {history.head === version.id && <Badge tone="success">head</Badge>}
                      <div>{version.label}</div>
                      <small className="muted">{version.author}</small>
                    </TD>
                    <TD>{new Date(version.createdAtMs).toLocaleDateString()} {new Date(version.createdAtMs).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</TD>
                    <TD>
                      {version.bytes} B · {version.chunks.length} ch
                    </TD>
                    <TD>
                      <div className="version-history-row-actions">
                        <Button type="button" variant="quiet" onClick={() => setPreview(version)}>
                          <GitCompare size={12} /> Compare
                        </Button>
                        <Button type="button" variant="secondary" onClick={() => restore(version)}>
                          <RotateCcw size={12} /> Restore
                        </Button>
                      </div>
                    </TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          )
        ) : (
          <div className="version-sync-panel">
            <div className="version-sync-head">
              <div>
                <strong>Delta outbox</strong>
                <p className="muted small-note">
                  Only changed lines travel. Merging is order-independent, so a flaky school network cannot overwrite a
                  newer edit.
                </p>
              </div>
              <div className="version-history-row-actions">
                <Button type="button" variant="secondary" onClick={() => void queueSync()} disabled={busy}>
                  <CloudUpload size={13} /> Queue current edits
                </Button>
                <Button type="button" onClick={ackAll} disabled={!pending.length}>
                  <ShieldCheck size={13} /> Mark synced
                </Button>
              </div>
            </div>
            {outbox.length === 0 ? (
              <p className="simple-empty">
                <CloudOff size={14} /> No sync deltas yet.
              </p>
            ) : (
              <ul className="version-sync-list">
                {outbox.slice(0, 12).map((delta) => (
                  <li key={delta.id}>
                    <Badge tone={delta.ackedAtMs ? 'success' : 'warning'}>{delta.ackedAtMs ? 'synced' : 'pending'}</Badge>
                    <code>{delta.id.slice(0, 18)}</code>
                    <span>{delta.ops.length} ops</span>
                    <small>{new Date(delta.createdAtMs).toLocaleString()}</small>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </Sheet>

      <Dialog
        open={Boolean(preview)}
        onClose={() => setPreview(null)}
        title={preview ? `Compare v${preview.version} with the current draft` : 'Compare'}
        description="The old version is never modified: restoring creates a new head that points at it."
        footer={
          preview ? (
            <div className="pt-sheet-actions">
              <Button type="button" variant="secondary" onClick={() => setPreview(null)}>
                Close
              </Button>
              <Button type="button" onClick={() => restore(preview)}>
                <RotateCcw size={13} /> Restore v{preview.version}
              </Button>
            </div>
          ) : null
        }
      >
        {diff && (
          <div className="version-diff">
            <div className="pt-queue-stats">
              <StatTile label="Added" value={diff.added} tone="success" />
              <StatTile label="Removed" value={diff.removed} tone="danger" />
              <StatTile label="Unchanged" value={diff.unchanged} />
            </div>
            <pre className="pt-letter-preview">
              {diff.preview.map((line, index) => (
                <span key={index} className={line.startsWith('+') ? 'is-added' : line.startsWith('-') ? 'is-removed' : ''}>
                  {line}
                  {'\n'}
                </span>
              ))}
            </pre>
          </div>
        )}
      </Dialog>
    </>
  );
}
