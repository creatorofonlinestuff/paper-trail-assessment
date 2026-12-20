import React, { useEffect, useState } from 'react';
import { Copy, KeyRound, Plus, RefreshCw, Ticket, Trash2 } from 'lucide-react';
import type { WorkspaceClient } from '../lib/cloudClient';
import { inviteStatus, type InviteRecord } from '../lib/invites';
import type { AppRole, RbacActor } from '../lib/rbac';
import { Button, Empty, Field, Notice } from './UI';

const STATUS_LABELS: Record<string, string> = {
  pending: 'Ready to use',
  redeemed: 'Redeemed',
  expired: 'Expired',
  revoked: 'Revoked',
};

const ROLE_LABELS: Record<AppRole, string> = {
  owner: 'Owner',
  admin: 'Admin',
  sub_admin: 'Sub-admin',
  member: 'Member',
};

function statusClass(status: string): string {
  if (status === 'pending') return 'role-sub_admin';
  if (status === 'redeemed') return 'role-admin';
  return 'role-member';
}

function formatDate(ms: number | null | undefined): string {
  if (!ms) return 'never';
  return new Date(ms).toLocaleString();
}

/** Invite-a-colleague card used inside the People & roles section. */
export function AdminInvitesPanel({
  workspace,
  actor,
  onChanged,
}: {
  workspace: WorkspaceClient;
  actor: RbacActor;
  onChanged?: () => void;
}) {
  const [invites, setInvites] = useState<InviteRecord[]>([]);
  const [role, setRole] = useState<AppRole>('member');
  const [hours, setHours] = useState('72');
  const [note, setNote] = useState('');
  const [generatedCode, setGeneratedCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [ledger, setLedger] = useState<{ merkleRoot: string; valid: boolean; head: string } | null>(null);
  const [notice, setNotice] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);

  const canInvite = actor.role === 'owner' || actor.role === 'admin' || actor.permissions.includes('can_invite_members');
  const invitableRoles: AppRole[] = actor.role === 'sub_admin' ? ['member'] : ['member', 'sub_admin', 'admin'];

  const load = async () => {
    setLoading(true);
    try {
      const data = await workspace.listAdminInvites();
      setInvites(data.invites || []);
    } catch (error: any) {
      setNotice({ tone: 'error', text: error?.message || 'Could not load invites.' });
    } finally {
      setLoading(false);
    }
    try {
      const proof = await workspace.getAdminAuditLedger();
      setLedger({ merkleRoot: proof.merkleRoot, valid: proof.valid, head: proof.head });
    } catch {
      setLedger(null);
    }
  };

  useEffect(() => {
    if (canInvite) void load();
    else setLoading(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspace, canInvite]);

  const generate = async () => {
    setBusy(true);
    setNotice(null);
    setGeneratedCode('');
    try {
      const result = await workspace.createAdminInvite({
        role,
        expiresInHours: Number(hours) || 72,
        note: note.trim(),
      });
      setGeneratedCode(result.code);
      setNote('');
      if (result.invite) setInvites((current) => [result.invite, ...current]);
      setNotice({ tone: 'success', text: 'Invite created. Share the code once - it is not stored in readable form.' });
    } catch (error: any) {
      setNotice({ tone: 'error', text: error?.message || 'Could not create the invite.' });
    } finally {
      setBusy(false);
    }
  };

  const revoke = async (invite: InviteRecord) => {
    setBusy(true);
    setNotice(null);
    try {
      await workspace.revokeAdminInvite(invite.id);
      setNotice({ tone: 'success', text: 'Invite revoked.' });
      await load();
      onChanged?.();
    } catch (error: any) {
      setNotice({ tone: 'error', text: error?.message || 'Could not revoke the invite.' });
    } finally {
      setBusy(false);
    }
  };

  const copyCode = async () => {
    try {
      await navigator.clipboard.writeText(generatedCode);
      setNotice({ tone: 'success', text: 'Invite code copied.' });
    } catch {
      setNotice({ tone: 'error', text: 'Copy is unavailable here - select the code and copy it manually.' });
    }
  };

  if (!canInvite) return null;

  return (
    <article className="admin-ws-card admin-invites">
      <h3>
        <Ticket size={15} /> Invite codes
      </h3>
      <p className="muted small-note">
        Each code grants one role, once. Redemptions and revocations are written to the Merkle audit ledger.
      </p>

      <div className="admin-invite-form">
        <label>
          <span>Role</span>
          <select value={role} onChange={(event) => setRole(event.target.value as AppRole)}>
            {invitableRoles.map((option) => (
              <option key={option} value={option}>
                {ROLE_LABELS[option]}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span>Expires in hours</span>
          <input
            type="number"
            min={1}
            max={720}
            value={hours}
            onChange={(event) => setHours(event.target.value)}
            aria-label="Invite expiry in hours"
          />
        </label>
        <label className="admin-invite-note">
          <span>Note (optional)</span>
          <input value={note} onChange={(event) => setNote(event.target.value)} maxLength={200} placeholder="e.g. New history teacher" />
        </label>
        <Button type="button" disabled={busy} onClick={() => void generate()}>
          <Plus size={14} /> Generate invite
        </Button>
      </div>

      {generatedCode && (
        <div className="admin-invite-generated">
          <KeyRound size={15} />
          <code className="admin-ws-code">{generatedCode}</code>
          <Button type="button" variant="secondary" onClick={() => void copyCode()}>
            <Copy size={14} /> Copy
          </Button>
        </div>
      )}

      {notice && (
        <Notice tone={notice.tone} onClose={() => setNotice(null)}>
          {notice.text}
        </Notice>
      )}

      <div className="admin-invite-list">
        <div className="admin-invite-list-head">
          <strong>Issued invites</strong>
          {ledger && (
            <span className={`admin-ledger-badge ${ledger.valid ? 'is-valid' : 'is-broken'}`} title={ledger.merkleRoot}>
              {ledger.valid ? 'Merkle ledger verified' : 'Ledger needs review'} · {ledger.merkleRoot.slice(0, 10)}…
            </span>
          )}
          <Button type="button" variant="quiet" onClick={() => void load()} disabled={loading}>
            <RefreshCw size={13} /> Refresh
          </Button>
        </div>
        {loading ? (
          <div className="loading-inline">
            <span className="spinner" /> Loading invites…
          </div>
        ) : invites.length === 0 ? (
          <Empty title="No invites yet" text="Generate a code to invite someone into this workspace." />
        ) : (
          invites.map((invite) => {
            const status = inviteStatus(invite);
            return (
              <div className="admin-invite-row" key={invite.id}>
                <span className={`admin-role-pill ${statusClass(status)}`}>{STATUS_LABELS[status]}</span>
                <div>
                  <strong>{ROLE_LABELS[invite.role]}</strong>
                  <span className="muted small-note">
                    {status === 'redeemed' ? `by ${invite.usedBy}` : `expires ${formatDate(invite.expiresAtMs)}`}
                    {invite.note ? ` · ${invite.note}` : ''}
                  </span>
                </div>
                {status === 'pending' && (
                  <Button type="button" variant="quiet" disabled={busy} onClick={() => void revoke(invite)}>
                    <Trash2 size={13} /> Revoke
                  </Button>
                )}
              </div>
            );
          })
        )}
      </div>
    </article>
  );
}

/** Compact redemption card shown on the access-required screen. */
export function InviteRedeemCard({
  workspace,
  onRedeemed,
}: {
  workspace: WorkspaceClient;
  onRedeemed: () => void;
}) {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);

  const redeem = async () => {
    setBusy(true);
    setMessage(null);
    try {
      await workspace.redeemAdminInvite(code);
      setMessage({ tone: 'success', text: 'Invite redeemed. Loading your new access…' });
      setCode('');
      onRedeemed();
    } catch (error: any) {
      setMessage({ tone: 'error', text: error?.message || 'Could not redeem this invite.' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <article className="admin-ws-card">
      <h3>
        <Ticket size={15} /> Have an invite code?
      </h3>
      <p className="muted small-note">
        An admin may have given you a single-use code. Redeem it here to receive your role.
      </p>
      <div className="admin-ws-unlock">
        <Field label="Invite code">
          <input
            value={code}
            onChange={(event) => setCode(event.target.value.toUpperCase())}
            placeholder="PT-XXXX-XXXX-XXXX"
            autoComplete="off"
            spellCheck={false}
          />
        </Field>
        <Button type="button" disabled={busy || !code.trim()} onClick={() => void redeem()}>
          {busy ? 'Redeeming…' : 'Redeem invite'}
        </Button>
      </div>
      {message && <Notice tone={message.tone}>{message.text}</Notice>}
    </article>
  );
}
