import React, { useCallback, useEffect, useState } from 'react';
import { Check, Lock, RefreshCw, Shield, Trash2, UserCheck, UserPlus, X } from 'lucide-react';
import { auth } from '../lib/firebase';
import { getInMemoryAuthSession } from '../lib/cloudClient';
import { Button, Field, Notice, Toggle } from './UI';

async function getAuthHeaders(): Promise<Record<string, string>> {
  try {
    const mem = getInMemoryAuthSession();
    if (mem?.token) return { Authorization: `Bearer ${mem.token}` };
    if (auth.currentUser) {
      const token = await auth.currentUser.getIdToken();
      if (token) return { Authorization: `Bearer ${token}` };
    }
  } catch {}
  return {};
}

export function QuotaAccessConsole() {
  const [loading, setLoading] = useState(true);
  const [statusData, setStatusData] = useState<any>(null);
  const [adminData, setAdminData] = useState<any>(null);
  const [notice, setNotice] = useState('');
  const [noticeTone, setNoticeTone] = useState<'info' | 'success' | 'error'>('info');

  // Request higher quota (for standard users)
  const [requestReason, setRequestReason] = useState('');
  const [requestBusy, setRequestBusy] = useState(false);

  // Admin approval form
  const [newEmail, setNewEmail] = useState('');
  const [newLabel, setNewLabel] = useState('Study partner');
  const [newDailyLimit, setNewDailyLimit] = useState('250');
  const [newPerMin, setNewPerMin] = useState('30');
  const [allowMedia, setAllowMedia] = useState(true);
  const [allowAdaptive, setAllowAdaptive] = useState(true);
  const [adminBusy, setAdminBusy] = useState(false);

  // Admin policy draft
  const [strangerCap, setStrangerCap] = useState('40');
  const [standardCap, setStandardCap] = useState('100');
  const [approvedCap, setApprovedCap] = useState('250');
  const [lockStrangers, setLockStrangers] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const headers = await getAuthHeaders();
      const resp = await fetch('/api/ai/quota-status', { headers });
      const data = await resp.json().catch(() => ({}));
      if (resp.ok) {
        setStatusData(data);
        if (data.isAdmin) {
          const aResp = await fetch('/api/admin/quota/overview', { headers });
          const aJson = await aResp.json().catch(() => null);
          if (aResp.ok && aJson) {
            setAdminData(aJson);
            setStrangerCap(String(aJson.policy?.strangerDailyLimit ?? 40));
            setStandardCap(String(aJson.policy?.standardDailyLimit ?? 100));
            setApprovedCap(String(aJson.policy?.defaultApprovedDailyLimit ?? 250));
            setLockStrangers(Boolean(aJson.policy?.lockStrangersCompletely));
          }
        } else {
          setAdminData(null);
        }
      }
    } catch {
      // Keep UI graceful if offline
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSubmitRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    setRequestBusy(true);
    setNotice('');
    try {
      const headers = await getAuthHeaders();
      const resp = await fetch('/api/ai/quota-request', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({ reason: requestReason }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(data?.error || 'Could not submit request.');
      setNotice('Access request sent to the workspace admin.');
      setNoticeTone('success');
      setRequestReason('');
      await load();
    } catch (err: any) {
      setNotice(err?.message || 'Could not submit request.');
      setNoticeTone('error');
    } finally {
      setRequestBusy(false);
    }
  };

  const handleApproveEmail = async (e?: React.FormEvent, overrideEmail?: string) => {
    if (e) e.preventDefault();
    const target = (overrideEmail || newEmail).trim().toLowerCase();
    if (!target) {
      setNotice('Enter an email address to approve.');
      setNoticeTone('error');
      return;
    }
    setAdminBusy(true);
    setNotice('');
    try {
      const headers = await getAuthHeaders();
      const resp = await fetch('/api/admin/quota/approve', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({
          email: target,
          label: overrideEmail ? 'Approved from request' : newLabel,
          dailyLimit: Number(newDailyLimit) || 250,
          perMinuteLimit: Number(newPerMin) || 30,
          allowVideoAndYoutube: allowMedia,
          allowAdaptiveTraining: allowAdaptive,
        }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(data?.error || 'Could not approve email.');
      setNotice(`Approved ${target} for ${data.entry?.dailyLimit ?? newDailyLimit} AI prompts/day.`);
      setNoticeTone('success');
      if (!overrideEmail) setNewEmail('');
      await load();
    } catch (err: any) {
      setNotice(err?.message || 'Approval failed.');
      setNoticeTone('error');
    } finally {
      setAdminBusy(false);
    }
  };

  const handleRevoke = async (email: string) => {
    setAdminBusy(true);
    try {
      const headers = await getAuthHeaders();
      const resp = await fetch(`/api/admin/quota/approve/${encodeURIComponent(email)}`, {
        method: 'DELETE',
        headers,
      });
      if (!resp.ok) throw new Error('Could not revoke access.');
      setNotice(`Revoked elevated quota for ${email}.`);
      setNoticeTone('info');
      await load();
    } catch (err: any) {
      setNotice(err?.message || 'Revoke failed.');
      setNoticeTone('error');
    } finally {
      setAdminBusy(false);
    }
  };

  const handleDecline = async (email: string) => {
    setAdminBusy(true);
    try {
      const headers = await getAuthHeaders();
      await fetch('/api/admin/quota/decline', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({ email }),
      });
      await load();
    } finally {
      setAdminBusy(false);
    }
  };

  const handleReviewAccess = async (email: string, decision: 'approve' | 'decline') => {
    setAdminBusy(true);
    setNotice('');
    try {
      const headers = await getAuthHeaders();
      const resp = await fetch('/api/ai/quota-review', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({ email, decision }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(data?.reason || data?.error || 'Could not review that request.');
      setNotice(decision === 'approve' ? `Granted access for ${email}.` : `Declined ${email}.`);
      setNoticeTone(decision === 'approve' ? 'success' : 'info');
      await load();
    } catch (err: any) {
      setNotice(err?.message || 'Review failed.');
      setNoticeTone('error');
    } finally {
      setAdminBusy(false);
    }
  };

  const handleSavePolicy = async () => {
    setAdminBusy(true);
    setNotice('');
    try {
      const headers = await getAuthHeaders();
      const resp = await fetch('/api/admin/quota/policy', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({
          strangerDailyLimit: Number(strangerCap),
          standardDailyLimit: Number(standardCap),
          defaultApprovedDailyLimit: Number(approvedCap),
          lockStrangersCompletely: lockStrangers,
        }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(data?.error || 'Could not update policy.');
      setNotice('Server-side AI quota policy saved.');
      setNoticeTone('success');
      await load();
    } catch (err: any) {
      setNotice(err?.message || 'Policy update failed.');
      setNoticeTone('error');
    } finally {
      setAdminBusy(false);
    }
  };

  const q = statusData?.quota;
  const usedPct = q && q.dailyLimit > 0 ? Math.min(100, Math.round((q.dailyUsed / q.dailyLimit) * 100)) : 0;
  const tierLabels: Record<string, string> = {
    admin: 'Workspace Owner (Admin)',
    approved: 'Approved High-Quota Member',
    standard: 'Signed-In Standard',
    stranger: 'Unapproved Guest (Restricted)',
  };

  return (
    <section className="section-card quota-console-card">
      <div className="section-heading">
        <div>
          <div className="eyebrow">ENTERPRISE AI ACCESS &amp; QUOTAS</div>
          <h2>Prompt security &amp; approved accounts</h2>
          <p>
            Every AI route enforces verified server-side rate limits. Strangers are strictly capped while approved emails
            receive high daily quotas for video, YouTube, and adaptive exam training.
          </p>
        </div>
        <button type="button" className="icon-button" onClick={() => void load()} aria-label="Refresh quota status">
          <RefreshCw size={15} />
        </button>
      </div>

      {notice && (
        <Notice tone={noticeTone} onClose={() => setNotice('')}>
          {notice}
        </Notice>
      )}

      {loading && !q ? (
        <div className="loading-inline">
          <span className="spinner" /> Checking server quota…
        </div>
      ) : q ? (
        <>
          <div className="quota-meter-box">
            <div className="quota-meter-top">
              <div>
                <strong>{tierLabels[q.tier] || q.tier}</strong>
                <div className="quota-meta-line">
                  <span>{q.email || 'Unauthenticated session'}</span>
                  <span aria-hidden="true">·</span>
                  <span>Resets 00:00 UTC</span>
                  <span aria-hidden="true">·</span>
                  <span>{q.minuteLimit}/min burst cap</span>
                </div>
              </div>
              <div className="quota-numeric-readout">
                <strong>{q.dailyRemaining}</strong>
                <span>of {q.dailyLimit} left today</span>
              </div>
            </div>
            <div className="quota-progress-track" role="progressbar" aria-valuenow={usedPct} aria-valuemin={0} aria-valuemax={100}>
              <div className="quota-progress-fill" style={{ width: `${usedPct}%` }} />
            </div>
          </div>

          {/* Non-admin request flow */}
          {!statusData?.isAdmin && q.tier !== 'approved' && (
            <div className="quota-request-box">
              {statusData?.existingRequest?.status === 'pending' ? (
                <div className="notice info" style={{ marginBottom: 0 }}>
                  <span>
                    Higher-quota request for <strong>{statusData.existingRequest.email}</strong> is pending review by a
                    teacher or administrator.
                  </span>
                </div>
              ) : statusData?.existingRequest?.status === 'declined' ? (
                <div className="notice info" style={{ marginBottom: 0 }}>
                  <span>
                    Access for <strong>{statusData.existingRequest.email}</strong> was declined.
                    {statusData.existingRequest.adminFinal
                      ? ' An administrator made this decision and it is final.'
                      : ' A teacher declined it; an administrator can still reconsider.'}
                  </span>
                </div>
              ) : q.email ? (
                <form onSubmit={handleSubmitRequest} className="quota-request-form">
                  <Field
                    label="Request elevated AI quota"
                    hint="The workspace owner can approve your email for higher daily prompts, YouTube parsing, and adaptive Python training."
                  >
                    <input
                      type="text"
                      value={requestReason}
                      onChange={(e) => setRequestReason(e.target.value)}
                      placeholder="Short note (e.g. IB HL mock exam prep this term)"
                      maxLength={240}
                    />
                  </Field>
                  <Button type="submit" variant="secondary" disabled={requestBusy}>
                    <UserPlus size={14} /> {requestBusy ? 'Sending…' : 'Request approval'}
                  </Button>
                </form>
              ) : (
                <p className="small-help" style={{ margin: 0 }}>
                  <Lock size={12} style={{ display: 'inline', marginRight: 4 }} />
                  Guest sessions are limited to {statusData?.policySummary?.strangerDailyLimit ?? 40} AI prompts/day. Sign
                  in with Google to unlock standard access or request owner approval.
                </p>
              )}
            </div>
          )}

          {/* Teacher review: grant pending access, never override an admin no */}
          {statusData?.reviewerRole === 'teacher' && (
            <div className="quota-admin-panel">
              <div className="divider" />
              <div className="quota-admin-head">
                <Shield size={16} />
                <strong>Teacher access review</strong>
                <span className="muted">· an administrator&apos;s no is final</span>
              </div>
              {((statusData.reviewQueue || []) as any[]).filter((r) => r.status === 'pending').length === 0 ? (
                <p className="simple-empty">No pending access requests right now.</p>
              ) : (
                ((statusData.reviewQueue || []) as any[])
                  .filter((r) => r.status === 'pending')
                  .map((r) => (
                    <div key={r.id} className="quota-list-row">
                      <div>
                        <strong>{r.email}</strong>
                        <small>{r.reason}</small>
                      </div>
                      <div className="quota-row-actions">
                        <Button type="button" disabled={adminBusy} onClick={() => void handleReviewAccess(r.email, 'approve')}>
                          <Check size={13} /> Grant
                        </Button>
                        <Button
                          type="button"
                          variant="secondary"
                          disabled={adminBusy}
                          onClick={() => void handleReviewAccess(r.email, 'decline')}
                        >
                          <X size={13} /> Decline
                        </Button>
                      </div>
                    </div>
                  ))
              )}
              {((statusData.reviewQueue || []) as any[]).filter((r) => r.status === 'declined').length > 0 && (
                <div className="quota-list-block">
                  <div className="eyebrow">RECENT DECLINES</div>
                  {((statusData.reviewQueue || []) as any[])
                    .filter((r) => r.status === 'declined')
                    .slice(0, 4)
                    .map((r) => (
                      <div key={r.id} className="quota-list-row">
                        <div>
                          <strong>{r.email}</strong>
                          <small>
                            Declined by {r.reviewedBy || 'reviewer'}
                            {r.adminFinal ? ' · administrator decision (final)' : ' · teacher decision'}
                          </small>
                        </div>
                        {r.adminFinal ? (
                          <span className="quota-final-pill">
                            <Lock size={11} /> Admin final
                          </span>
                        ) : (
                          <span className="muted small-note">Admin may reopen</span>
                        )}
                      </div>
                    ))}
                </div>
              )}
            </div>
          )}

          {/* Verified Admin Console */}
          {statusData?.isAdmin && adminData && (
            <div className="quota-admin-panel">
              <div className="divider" />
              <div className="quota-admin-head">
                <Shield size={16} />
                <strong>Admin Quota Controls</strong>
                <span className="muted">
                  · {adminData.approved?.length || 0} approved ·{' '}
                  {(adminData.requests || []).filter((r: any) => r.status === 'pending').length} pending
                </span>
              </div>

              {/* Global Policy */}
              <div className="quota-policy-grid">
                <Field label="Stranger daily cap">
                  <input
                    type="number"
                    min={0}
                    max={200}
                    value={strangerCap}
                    onChange={(e) => setStrangerCap(e.target.value)}
                  />
                </Field>
                <Field label="Signed-in default cap">
                  <input
                    type="number"
                    min={0}
                    max={1000}
                    value={standardCap}
                    onChange={(e) => setStandardCap(e.target.value)}
                  />
                </Field>
                <Field label="Approved default cap">
                  <input
                    type="number"
                    min={10}
                    max={10000}
                    value={approvedCap}
                    onChange={(e) => setApprovedCap(e.target.value)}
                  />
                </Field>
              </div>
              <div className="display-contrast-setting">
                <span>
                  <strong>Block unauthenticated strangers completely</strong>
                  <small>Returns HTTP 429 on all AI routes unless the caller is signed in with a verified token.</small>
                </span>
                <Toggle
                  label="Block strangers completely"
                  checked={lockStrangers}
                  onChange={setLockStrangers}
                />
              </div>
              <Button type="button" variant="secondary" disabled={adminBusy} onClick={handleSavePolicy}>
                Save policy limits
              </Button>

              <div className="divider" />

              {/* Approve a new email */}
              <form className="quota-approve-form" onSubmit={(e) => void handleApproveEmail(e)}>
                <div className="eyebrow">APPROVE AN ACCOUNT / EMAIL</div>
                <div className="quota-approve-grid">
                  <Field label="Email address">
                    <input
                      type="email"
                      required
                      value={newEmail}
                      onChange={(e) => setNewEmail(e.target.value)}
                      placeholder="friend@school.edu"
                    />
                  </Field>
                  <Field label="Label / note">
                    <input
                      type="text"
                      value={newLabel}
                      onChange={(e) => setNewLabel(e.target.value)}
                      placeholder="Study partner"
                      maxLength={60}
                    />
                  </Field>
                  <Field label="Daily prompts">
                    <input
                      type="number"
                      min={5}
                      max={20000}
                      value={newDailyLimit}
                      onChange={(e) => setNewDailyLimit(e.target.value)}
                    />
                  </Field>
                  <Field label="Per-min burst">
                    <input
                      type="number"
                      min={2}
                      max={240}
                      value={newPerMin}
                      onChange={(e) => setNewPerMin(e.target.value)}
                    />
                  </Field>
                </div>
                <div className="quota-approve-checks">
                  <label className="checkline">
                    <input
                      type="checkbox"
                      checked={allowMedia}
                      onChange={(e) => setAllowMedia(e.target.checked)}
                    />
                    YouTube &amp; video parsing
                  </label>
                  <label className="checkline">
                    <input
                      type="checkbox"
                      checked={allowAdaptive}
                      onChange={(e) => setAllowAdaptive(e.target.checked)}
                    />
                    Adaptive Python training
                  </label>
                  <Button type="submit" disabled={adminBusy}>
                    <UserCheck size={14} /> Approve email
                  </Button>
                </div>
              </form>

              {/* Pending Requests */}
              {(adminData.requests || []).filter((r: any) => r.status === 'pending').length > 0 && (
                <div className="quota-list-block">
                  <div className="eyebrow">PENDING ACCESS REQUESTS</div>
                  {(adminData.requests || [])
                    .filter((r: any) => r.status === 'pending')
                    .map((r: any) => (
                      <div key={r.id} className="quota-list-row">
                        <div>
                          <strong>{r.email}</strong>
                          <small>{r.reason}</small>
                        </div>
                        <div className="quota-row-actions">
                          <Button
                            type="button"
                            onClick={() => void handleApproveEmail(undefined, r.email)}
                            disabled={adminBusy}
                          >
                            <Check size={13} /> Approve
                          </Button>
                          <Button
                            type="button"
                            variant="secondary"
                            onClick={() => void handleDecline(r.email)}
                            disabled={adminBusy}
                          >
                            <X size={13} /> Decline
                          </Button>
                        </div>
                      </div>
                    ))}
                </div>
              )}

              {/* Approved Emails List */}
              <div className="quota-list-block">
                <div className="eyebrow">APPROVED HIGH-QUOTA ACCOUNTS ({adminData.approved?.length || 0})</div>
                {!(adminData.approved || []).length ? (
                  <p className="simple-empty">No extra emails approved yet. Add teammates above anytime.</p>
                ) : (
                  (adminData.approved || []).map((entry: any) => (
                    <div key={entry.email} className="quota-list-row">
                      <div>
                        <strong>{entry.email}</strong>
                        <small>
                          {entry.label} · {entry.dailyLimit}/day · {entry.perMinuteLimit}/min
                        </small>
                      </div>
                      <button
                        type="button"
                        className="icon-button danger-ink"
                        aria-label={`Revoke ${entry.email}`}
                        onClick={() => void handleRevoke(entry.email)}
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  ))
                )}
              </div>

              {/* Recent Security Audit Log */}
              {(adminData.auditLog || []).length > 0 && (
                <div className="quota-list-block">
                  <div className="eyebrow">RECENT AI SECURITY AUDIT (IPS HASHED)</div>
                  <div className="quota-audit-scroll">
                    <table className="quota-audit-table">
                      <thead>
                        <tr>
                          <th>Actor</th>
                          <th>Tier</th>
                          <th>Route</th>
                          <th>Usage</th>
                          <th>Status</th>
                        </tr>
                      </thead>
                      <tbody>
                        {(adminData.auditLog || []).slice(0, 12).map((row: any) => (
                          <tr key={row.id}>
                            <td>
                              <code>{row.actorKey}</code>
                            </td>
                            <td>{row.tier}</td>
                            <td>{row.endpoint}</td>
                            <td style={{ fontVariantNumeric: 'tabular-nums' }}>
                              {row.dailyUsed}/{row.dailyLimit}
                            </td>
                            <td className={row.allowed ? 'status-label open' : 'status-label time_up'}>
                              {row.allowed ? 'Allowed' : 'Blocked'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          )}
        </>
      ) : null}
    </section>
  );
}
