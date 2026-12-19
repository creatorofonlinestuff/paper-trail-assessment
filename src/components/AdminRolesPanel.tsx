import React, { useEffect, useMemo, useState } from 'react';
import { RefreshCw, Search, ShieldCheck, UserCog } from 'lucide-react';
import type { WorkspaceClient } from '../lib/cloudClient';
import {
  PERMISSION_LABELS,
  ROLE_RANK,
  SUB_ADMIN_PERMISSIONS,
  assignableRoles,
  canManageRole,
  type AppRole,
  type RbacActor,
  type SubAdminPermission,
} from '../lib/rbac';
import { Button, Empty, Field, Notice } from './UI';

interface AdminUser {
  userUid: string;
  email: string;
  displayName: string;
  username: string | null;
  role: AppRole;
  permissions: SubAdminPermission[];
  updatedAtMs: number | null;
}

interface AuditLog {
  id: string;
  actorUid: string;
  actorRole: string;
  targetUid: string;
  action: string;
  detail: Record<string, unknown>;
  createdAtMs: number;
}

interface AdminAppeal {
  id: string;
  guestUid: string;
  appealText: string;
  approved: boolean | null;
  confidence: number | null;
  reason: string;
  status: string;
  temporaryPassHours: number | null;
  createdAtMs: number;
  guestStatus?: string;
}

const ROLE_OPTIONS: Array<{ value: AppRole; label: string }> = [
  { value: 'member', label: 'Member' },
  { value: 'sub_admin', label: 'Sub-Admin' },
  { value: 'admin', label: 'Admin' },
];

export function AdminRolesPanel({ workspace }: { workspace: WorkspaceClient }) {
  const [actor, setActor] = useState<RbacActor | null>(null);
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [logs, setLogs] = useState<AuditLog[]>([]);
  const [appeals, setAppeals] = useState<AdminAppeal[]>([]);
  const [appealNotes, setAppealNotes] = useState<Record<string, string>>({});
  const [appealBusyId, setAppealBusyId] = useState('');
  const [auditFilter, setAuditFilter] = useState('');
  const [drafts, setDrafts] = useState<Record<string, { role: AppRole; permissions: SubAdminPermission[] }>>({});
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [savingUid, setSavingUid] = useState('');
  const [notice, setNotice] = useState('');
  const [noticeTone, setNoticeTone] = useState<'success' | 'error'>('success');

  const load = async (query = search) => {
    setLoading(true);
    setNotice('');
    try {
      const summary = await workspace.getMyRbacSummary();
      const nextActor: RbacActor | null = summary.actor || null;
      setActor(nextActor);
      if (!nextActor || nextActor.role === 'member') {
        setUsers([]);
        setLogs([]);
        return;
      }
      const data = await workspace.listAdminUsers(query);
      const list: AdminUser[] = data.users || [];
      setUsers(list);
      setDrafts(
        Object.fromEntries(
          list.map((user) => [user.userUid, { role: user.role, permissions: user.permissions || [] }]),
        ),
      );
      try {
        const audit = await workspace.listAdminAuditLogs();
        setLogs(audit.logs || []);
      } catch {
        setLogs([]);
      }
      try {
        const appealData = await workspace.listAdminAppeals();
        setAppeals(appealData.appeals || []);
      } catch {
        setAppeals([]);
      }
    } catch (error: any) {
      setNotice(error?.message || 'Admin tools are unavailable in this workspace.');
      setNoticeTone('error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspace]);

  const roles = useMemo(() => (actor ? assignableRoles(actor) : []), [actor]);
  const filteredLogs = useMemo(() => {
    const term = auditFilter.trim().toLowerCase();
    if (!term) return logs;
    return logs.filter((log) =>
      `${log.action} ${log.actorUid} ${log.actorRole} ${log.targetUid}`.toLowerCase().includes(term),
    );
  }, [logs, auditFilter]);
  const canSeePanel = Boolean(actor && actor.role !== 'member');

  if (loading && !users.length) {
    return (
      <div className="loading-inline">
        <span className="spinner" /> Checking your admin access…
      </div>
    );
  }

  if (!canSeePanel) {
    return (
      <div className="page-stack">
        {notice && (
          <Notice tone={noticeTone} onClose={() => setNotice('')}>
            {notice}
          </Notice>
        )}
        <Empty
          title="Admin access required"
          text="Only the owner, admins and sub-admins with permission can open this panel."
        />
      </div>
    );
  }

  const togglePermission = (uid: string, permission: SubAdminPermission) => {
    setDrafts((current) => {
      const draft = current[uid] || { role: 'member', permissions: [] };
      const permissions = draft.permissions.includes(permission)
        ? draft.permissions.filter((item) => item !== permission)
        : [...draft.permissions, permission];
      return { ...current, [uid]: { ...draft, permissions } };
    });
  };

  const overrideAppeal = async (appeal: AdminAppeal, approved: boolean) => {
    setAppealBusyId(appeal.id);
    setNotice('');
    try {
      await workspace.overrideAdminAppeal({
        appealId: appeal.id,
        approved,
        note: appealNotes[appeal.id] || '',
      });
      setNotice(
        `${approved ? 'Approved' : 'Denied'} the appeal for ${appeal.guestUid}. The override is recorded in the audit trail.`,
      );
      setNoticeTone('success');
      await load();
    } catch (error: any) {
      setNotice(error?.message || 'Could not override this appeal.');
      setNoticeTone('error');
    } finally {
      setAppealBusyId('');
    }
  };

  const saveUser = async (user: AdminUser) => {    const draft = drafts[user.userUid];
    if (!draft) return;
    setSavingUid(user.userUid);
    setNotice('');
    try {
      await workspace.assignUserRole({
        userUid: user.userUid,
        role: draft.role,
        permissions: draft.role === 'sub_admin' ? draft.permissions : [],
        email: user.email,
      });
      setNotice(`Updated ${user.displayName || user.email || user.userUid}.`);
      setNoticeTone('success');
      await load();
    } catch (error: any) {
      setNotice(error?.message || 'Could not update this role.');
      setNoticeTone('error');
    } finally {
      setSavingUid('');
    }
  };

  return (
    <div className="page-stack admin-roles-panel">
      <div className="page-heading">
        <div>
          <div className="eyebrow">GOVERNANCE</div>
          <h1>Admin &amp; Roles</h1>
          <p>
            Signed in as <strong>{actor?.role.replace('_', ' ')}</strong>. The owner is set by
            environment and cannot be demoted.
          </p>
        </div>
        <Button type="button" variant="secondary" onClick={() => void load()}>
          <RefreshCw size={14} /> Refresh
        </Button>
      </div>

      {notice && (
        <Notice tone={noticeTone} onClose={() => setNotice('')}>
          {notice}
        </Notice>
      )}

      <section className="section-card">
        <div className="section-heading">
          <div>
            <h2>People</h2>
            <p>Search by email, username, display name or user id, then set a role.</p>
          </div>
        </div>
        <form
          className="admin-search-row"
          onSubmit={(event) => {
            event.preventDefault();
            void load(search);
          }}
        >
          <Field label="Search">
            <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="garvit@…" />
          </Field>
          <Button type="submit" variant="secondary">
            <Search size={14} /> Search
          </Button>
        </form>

        <div className="admin-user-list">
          {users.length === 0 ? (
            <Empty title="No users found" text="Try a different search term." />
          ) : (
            users.map((user) => {
              const draft = drafts[user.userUid] || { role: user.role, permissions: [] };
              const action =
                draft.role === user.role
                  ? 'change_permissions'
                  : ROLE_RANK[draft.role] < ROLE_RANK[user.role]
                    ? 'revoke'
                    : 'grant';
              const editable = Boolean(
                actor && canManageRole(actor, { role: user.role, uid: user.userUid }, action).allowed,
              );
              return (
                <article className="admin-user-card" key={user.userUid}>
                  <header>
                    <div className="admin-user-identity">
                      <span className="avatar small-avatar">{(user.displayName || user.email || '?').slice(0, 2).toUpperCase()}</span>
                      <div>
                        <strong>{user.displayName || user.username || 'Unnamed user'}</strong>
                        <span>{user.email || user.userUid}</span>
                      </div>
                    </div>
                    <span className={`admin-role-pill role-${user.role}`}>{user.role.replace('_', ' ')}</span>
                  </header>

                  {user.role === 'owner' ? (
                    <p className="muted small-note">
                      <ShieldCheck size={13} /> Owner - protected from demotion. Change ownership with the
                      OWNER_EMAIL environment variable.
                    </p>
                  ) : (
                    <>
                      <div className="admin-user-controls">
                        <label>
                          <span>Role</span>
                          <select
                            value={draft.role}
                            disabled={!editable}
                            onChange={(event) =>
                              setDrafts((current) => ({
                                ...current,
                                [user.userUid]: { ...draft, role: event.target.value as AppRole },
                              }))
                            }
                          >
                            {ROLE_OPTIONS.filter(
                              (option) => option.value === 'member' || option.value === draft.role || roles.includes(option.value),
                            ).map((option) => (
                              <option key={option.value} value={option.value}>
                                {option.label}
                              </option>
                            ))}
                          </select>
                        </label>
                        <Button
                          type="button"
                          variant="secondary"
                          disabled={!editable || savingUid === user.userUid}
                          onClick={() => void saveUser(user)}
                        >
                          <UserCog size={14} /> {savingUid === user.userUid ? 'Saving…' : 'Save'}
                        </Button>
                      </div>

                      {draft.role === 'sub_admin' && (
                        <div className="admin-permission-grid">
                          {SUB_ADMIN_PERMISSIONS.map((permission) => (
                            <label key={permission} className="admin-permission-item">
                              <input
                                type="checkbox"
                                checked={draft.permissions.includes(permission)}
                                disabled={!editable}
                                onChange={() => togglePermission(user.userUid, permission)}
                              />
                              <span>{PERMISSION_LABELS[permission]}</span>
                            </label>
                          ))}
                        </div>
                      )}
                    </>
                  )}
                </article>
              );
            })
          )}
        </div>
      </section>

      {actor && (actor.role === 'owner' || actor.role === 'admin' || actor.permissions.includes('can_review_appeals')) && (
        <section className="section-card">
          <div className="section-heading">
            <div>
              <h2>Appeals</h2>
              <p>Override an AI restriction decision. Approval restores the guest account immediately.</p>
            </div>
          </div>
          {appeals.length === 0 ? (
            <Empty title="No appeals yet" text="Restricted guests can submit an appeal from their access screen." />
          ) : (
            <div className="admin-appeal-list">
              {appeals.map((appeal) => (
                <article className="admin-appeal-card" key={appeal.id}>
                  <header>
                    <div>
                      <strong>{appeal.guestUid}</strong>
                      <span>
                        {appeal.guestStatus || 'unknown'} · AI decision:{' '}
                        {appeal.approved == null ? 'none' : appeal.approved ? 'approved' : 'denied'}
                        {appeal.confidence != null ? ` (${Math.round(appeal.confidence * 100)}%)` : ''} ·{' '}
                        {new Date(appeal.createdAtMs).toLocaleString()}
                      </span>
                    </div>
                    <span className={`admin-role-pill ${appeal.approved ? 'role-admin' : 'role-member'}`}>
                      {appeal.status}
                    </span>
                  </header>
                  <p className="admin-appeal-text">{appeal.appealText}</p>
                  {appeal.reason && <p className="muted small-note">AI reason: {appeal.reason}</p>}
                  <div className="admin-appeal-actions">
                    <input
                      aria-label={`Moderator note for ${appeal.guestUid}`}
                      value={appealNotes[appeal.id] || ''}
                      onChange={(event) =>
                        setAppealNotes((current) => ({ ...current, [appeal.id]: event.target.value }))
                      }
                      placeholder="Optional moderator note (recorded in the audit trail)"
                      maxLength={500}
                    />
                    <Button
                      type="button"
                      disabled={appealBusyId === appeal.id}
                      onClick={() => void overrideAppeal(appeal, true)}
                    >
                      Approve &amp; restore
                    </Button>
                    <Button
                      type="button"
                      variant="secondary"
                      disabled={appealBusyId === appeal.id}
                      onClick={() => void overrideAppeal(appeal, false)}
                    >
                      Deny
                    </Button>
                  </div>
                </article>
              ))}
            </div>
          )}
        </section>
      )}

      {logs.length > 0 && (
        <section className="section-card">
          <div className="section-heading">
            <div>
              <h2>Audit trail</h2>
              <p>Every role change and restriction is recorded with actor and target.</p>
            </div>
          </div>
          <div className="admin-audit-filter">
            <input
              value={auditFilter}
              onChange={(event) => setAuditFilter(event.target.value)}
              placeholder="Filter by action, actor or target…"
              aria-label="Filter audit logs"
            />
          </div>
          <div className="admin-audit-list">
            {filteredLogs.length === 0 ? (
              <Empty title="No matching audit entries" text="Clear the filter to see the full trail." />
            ) : (
              filteredLogs.map((log) => (
                <div className="admin-audit-row" key={log.id}>
                  <span className={`admin-role-pill role-${log.actorRole}`}>{log.actorRole.replace('_', ' ')}</span>
                  <div>
                    <strong>{log.action.replace(/_/g, ' ')}</strong>
                    <span>
                      {log.actorUid} → {log.targetUid || 'system'} · {new Date(log.createdAtMs).toLocaleString()}
                    </span>
                  </div>
                </div>
              ))
            )}
          </div>
        </section>
      )}
    </div>
  );
}
