import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Copy, KeyRound, LockKeyhole, RefreshCw, ShieldCheck } from 'lucide-react';
import { Button, Notice } from './UI';
import {
  decideExportAccessRequest,
  fetchExportAccessQueue,
  type ExportAccessQueuePayload,
} from '../lib/exportAccessClient';
import { generateExportPassword, loadLockedExportState } from '../lib/security/lockedExport';
import { ProtectedLinkPanel } from './ProtectedLinkPanel';
import {
  listProtectedLinks,
  mintProtectedLink,
  resetProtectedLinkSeat,
  revokeProtectedLink,
  type ProtectedLinkSummary,
} from '../lib/capabilityLinkClient';

/**
 * IT personnel console: the technical details live here so the rest of the
 * admin workspace stays focused on requests and administration. Passwords are
 * never stored: an approval produces a one-time replacement in this browser.
 */
export function ITOperationsPanel({ actorEmail, actorRole }: { actorEmail: string; actorRole: string }) {
  const [queue, setQueue] = useState<ExportAccessQueuePayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'info' | 'success' | 'warning' | 'danger'; text: string } | null>(null);
  const [oneTimePassword, setOneTimePassword] = useState('');
  const [busyId, setBusyId] = useState('');
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [protectedLinks, setProtectedLinks] = useState<ProtectedLinkSummary[]>([]);
  const local = useMemo(() => loadLockedExportState(), []);
  const canDecide = actorRole === 'admin' || actorRole === 'owner';

  const load = useCallback(async () => {
    setLoading(true);
    const result = await fetchExportAccessQueue();
    setLoading(false);
    if (result.ok && result.data) {
      setQueue(result.data);
    } else {
      setQueue({ requests: [], policy: { passwordStorage: 'none', replacementDelivery: '', decisionRule: '' }, stats: { pending: 0, approved: 0, denied: 0 } });
      setNotice({ tone: 'warning', text: result.error || 'The request queue is not reachable right now. Nothing was lost.' });
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const loadProtectedLinks = useCallback(async () => {
    const result = await listProtectedLinks();
    if (result.ok && result.data) setProtectedLinks(result.data);
  }, []);

  useEffect(() => {
    void loadProtectedLinks();
  }, [loadProtectedLinks]);

  const decide = async (id: string, decision: 'approved' | 'denied') => {
    setBusyId(id);
    const result = await decideExportAccessRequest(id, decision, notes[id] || '');
    setBusyId('');
    if (!result.ok) {
      setNotice({ tone: 'warning', text: result.error || 'That decision could not be saved.' });
      return;
    }
    if (decision === 'approved') {
      const password = generateExportPassword();
      setOneTimePassword(password);
      setNotice({
        tone: 'success',
        text: 'Approved. Copy the replacement password now and give it to the teacher privately. It is shown once and never stored.',
      });
    } else {
      setNotice({ tone: 'info', text: 'Declined. The teacher sees your note in their request list.' });
    }
    await load();
  };

  const copyPassword = async () => {
    try {
      await navigator.clipboard.writeText(oneTimePassword);
      setNotice({ tone: 'success', text: 'Replacement password copied. Share it privately.' });
    } catch {
      setNotice({ tone: 'warning', text: 'Could not copy automatically. Select the password and copy it manually.' });
    }
  };

  const requests = queue?.requests || [];

  return (
    <section className="it-ops-panel" aria-label="IT personnel and export access requests">
      <div className="pt-queue-stats">
        <div className="pt-stat-tile">
          <span>Waiting for a decision</span>
          <strong>{queue?.stats.pending ?? 0}</strong>
          <small>Requests in the queue</small>
        </div>
        <div className="pt-stat-tile">
          <span>Approved</span>
          <strong>{queue?.stats.approved ?? 0}</strong>
          <small>Replacement handed over privately</small>
        </div>
        <div className="pt-stat-tile">
          <span>Declined</span>
          <strong>{queue?.stats.denied ?? 0}</strong>
          <small>With a reason for the teacher</small>
        </div>
        <div className="pt-stat-tile">
          <span>Passwords stored</span>
          <strong>None</strong>
          <small>Only the request itself is saved</small>
        </div>
      </div>

      {notice && (
        <Notice tone={notice.tone} onClose={() => setNotice(null)}>
          {notice.text}
        </Notice>
      )}

      {oneTimePassword && (
        <div className="it-ops-password" role="status">
          <div>
            <strong>
              <KeyRound size={15} /> Replacement password
            </strong>
            <code>{oneTimePassword}</code>
            <small>Shown once. Not saved on this device or on the server.</small>
          </div>
          <Button type="button" onClick={() => void copyPassword()}>
            <Copy size={14} /> Copy
          </Button>
        </div>
      )}

      <div className="it-ops-actions">
        <Button type="button" variant="secondary" onClick={() => void load()} disabled={loading}>
          <RefreshCw size={14} /> {loading ? 'Refreshing…' : 'Refresh queue'}
        </Button>
        <span className="muted small-note">
          Signed in as {actorEmail} · {canDecide ? 'Can decide requests' : 'Can view requests only'}
        </span>
      </div>

      <h3>Export access requests</h3>
      {requests.length === 0 ? (
        <p className="simple-empty">
          <ShieldCheck size={14} /> No requests right now. Teachers who lose an export password will appear here.
        </p>
      ) : (
        <ul className="it-ops-request-list">
          {requests.map((request) => {
            const last = request.history[request.history.length - 1];
            return (
              <li key={request.id} className={`it-ops-request is-${request.status}`}>
                <div className="it-ops-request-head">
                  <strong>{request.testTitle || request.testId}</strong>
                  <span className={`admin-role-pill role-${request.status === 'pending' ? 'member' : 'admin'}`}>
                    {request.status}
                  </span>
                  <small className="muted small-note">
                    {new Date(request.createdAtMs).toLocaleString()} · {request.requester}
                  </small>
                </div>
                <p>{request.reason || 'No reason given.'}</p>
                {last && (
                  <p className="muted small-note">
                    Last decision: {last.decision} by {last.admin}
                    {last.note ? ` — ${last.note}` : ''}
                  </p>
                )}
                {request.status === 'pending' ? (
                  <div className="it-ops-request-actions">
                    <input
                      value={notes[request.id] || ''}
                      onChange={(event) => setNotes((current) => ({ ...current, [request.id]: event.target.value }))}
                      placeholder="Optional note for the teacher"
                      aria-label={`Note for ${request.testTitle || request.testId}`}
                      maxLength={300}
                    />
                    <Button
                      type="button"
                      onClick={() => void decide(request.id, 'approved')}
                      disabled={!canDecide || busyId === request.id}
                    >
                      Approve
                    </Button>
                    <Button
                      type="button"
                      variant="quiet"
                      onClick={() => void decide(request.id, 'denied')}
                      disabled={!canDecide || busyId === request.id}
                    >
                      Decline
                    </Button>
                  </div>
                ) : (
                  <p className="muted small-note">Final for that administrator. Another administrator can still change it.</p>
                )}
              </li>
            );
          })}
        </ul>
      )}

      <ProtectedLinkPanel
        title="Protected workspace links"
        links={protectedLinks}
        onMint={async (request) => {
          const result = await mintProtectedLink(request);
          if (!result.ok || !result.data) throw new Error(result.error || 'Could not create the link.');
          await loadProtectedLinks();
          return result.data;
        }}
        onRevoke={async (linkId) => {
          const result = await revokeProtectedLink(linkId);
          if (!result.ok) throw new Error(result.error || 'Could not revoke the link.');
          await loadProtectedLinks();
        }}
        onResetSeat={async (linkId) => {
          const result = await resetProtectedLinkSeat(linkId);
          if (!result.ok) throw new Error(result.error || 'Could not reset the seat.');
          await loadProtectedLinks();
        }}
        onRefresh={loadProtectedLinks}
      />

      <details className="it-ops-technical">
        <summary>
          <LockKeyhole size={14} /> Technical details
        </summary>
        <dl>
          <dt>Export encryption</dt>
          <dd>AES-GCM-256 with a key derived from the teacher's password (PBKDF2-SHA256, 210,000 rounds).</dd>
          <dt>Password storage</dt>
          <dd>None. No password or password hash is written to local storage, the request table or logs.</dd>
          <dt>Locked exports on this device</dt>
          <dd>{Object.keys(local.envelopes).length} locked · {local.requests.length} local request record(s)</dd>
          <dt>Request limits</dt>
          <dd>60-second cooldown, at most 3 requests waiting, one request per test at a time.</dd>
          <dt>Decision rule</dt>
          <dd>An administrator's decision is final for them. A different administrator can supersede it and the history keeps both.</dd>
          <dt>Where requests live</dt>
          <dd>Metadata only (test, requester, reason, status, decision history) in the school database.</dd>
        </dl>
      </details>
    </section>
  );
}
