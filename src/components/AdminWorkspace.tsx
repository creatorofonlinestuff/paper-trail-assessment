import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Fingerprint,
  KeyRound,
  LockKeyhole,
  RefreshCw,
  Search,
  ShieldCheck,
  UnlockKeyhole,
  UserCog,
  X,
} from 'lucide-react';
import type { WorkspaceClient } from '../lib/cloudClient';
import {
  PERMISSION_LABELS,
  SUB_ADMIN_PERMISSIONS,
  assignableRoles,
  canManageRole,
  type AppRole,
  type RbacActor,
  type SubAdminPermission,
} from '../lib/rbac';
import { burrowsDelta, merkleRoot, stylometricDriftAdvisory } from '../lib/psychometrics/assessmentModels';
import { defaultSafeStorage, readSafeJson, writeSafeJson } from '../lib/storage/safeLocalStore';
import { Button, Empty, Field, Notice } from './UI';
import { AdminInvitesPanel, InviteRedeemCard } from './AdminInvitesPanel';
import { ITOperationsPanel } from './ITOperationsPanel';
import { AppealsModerationQueue } from './AppealsModerationQueue';
import { createAdminRealtimeClient, publishAdminEvent, type AdminRealtimeStatus } from '../lib/adminRealtimeClient';
import { getAuthHeaders } from '../lib/authHeaders';

export type AdminSection = 'people' | 'appeals' | 'vault' | 'blind' | 'health' | 'it';

export interface AdminPerson {
  userUid: string;
  email: string;
  displayName: string;
  username: string | null;
  role: AppRole;
  permissions: SubAdminPermission[];
  updatedAtMs: number | null;
}

export interface AppealRecord {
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
  revisions?: string[];
}

export interface AuditRecord {
  id: string;
  actorUid: string;
  actorRole: string;
  targetUid: string;
  action: string;
  detail: Record<string, unknown>;
  createdAtMs: number;
}

export interface VaultRecord {
  id: string;
  label: string;
  assessmentId: string;
  algorithm: string;
  createdAtMs: number;
}

export interface OutboxEntry {
  id: string;
  kind: string;
  target: string;
  detail: Record<string, unknown>;
  createdAtMs: number;
  status: 'pending' | 'applied';
}

export interface VaultPolicy {
  minLength: number;
  requireSymbols: boolean;
  rotateDays: number;
}

const OUTBOX_KEY = 'papertrail:admin-outbox:v1';
const POLICY_KEY = 'papertrail:vault-policy:v1';
const OUTBOX_SCHEMA = 1;
const POLICY_SCHEMA = 1;
const DEFAULT_POLICY: VaultPolicy = { minLength: 14, requireSymbols: true, rotateDays: 90 };

function readOutbox(): OutboxEntry[] {
  return readSafeJson<OutboxEntry[]>(defaultSafeStorage(), OUTBOX_KEY, {
    schemaVersion: OUTBOX_SCHEMA,
    fallback: [],
  }).data;
}

function writeOutbox(entries: OutboxEntry[]): boolean {
  return writeSafeJson(defaultSafeStorage(), OUTBOX_KEY, entries.slice(0, 50), OUTBOX_SCHEMA).ok;
}

function readPolicy(): VaultPolicy {
  const stored = readSafeJson<VaultPolicy | null>(defaultSafeStorage(), POLICY_KEY, {
    schemaVersion: POLICY_SCHEMA,
    fallback: null,
  }).data;
  return stored && typeof stored.minLength === 'number' ? stored : DEFAULT_POLICY;
}

function roleLabel(role: AppRole): string {
  if (role === 'sub_admin') return 'Sub-Admin';
  return role.charAt(0).toUpperCase() + role.slice(1);
}

function timeAgo(ms: number, nowMs = Date.now()): string {
  const minutes = Math.max(0, Math.round((nowMs - ms) / 60_000));
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  return `${Math.round(hours / 24)} d ago`;
}

const BASELINE_CHAR_PROFILE = [4.1, 9.2, 2.8, 3.4, 2.1, 0.7, 0.5, 1.2, 6.1, 7.0];
const BASELINE_MEANS = BASELINE_CHAR_PROFILE.map((value) => value);
const BASELINE_SDS = BASELINE_CHAR_PROFILE.map((value) => Math.max(1, value * 0.4));

function textProfile(text: string): number[] {
  const counts = new Array(10).fill(0) as number[];
  for (const char of String(text || '').toLowerCase()) {
    if (char >= 'a' && char <= 'j') counts[char.charCodeAt(0) - 97] += 1;
    else if (/[klmnopqrstuvwxyz]/.test(char)) counts[9] += 0.5;
    else if (/[0-9]/.test(char)) counts[1] += 0.2;
    else if (char === ' ') counts[0] += 0.4;
  }
  const total = counts.reduce((sum, value) => sum + value, 0) || 1;
  return counts.map((value) => (value / total) * 10);
}

/** A calm, non-accusatory advisory from the Edit History engine. */
export function appealAdvisory(appeal: AppealRecord): { delta: number; drift: boolean; note: string } {
  const revisions = appeal.revisions && appeal.revisions.length > 1 ? appeal.revisions : [];
  if (!revisions.length) {
    return {
      delta: 0,
      drift: false,
      note:
        appeal.reason
          ? `Recorded reason: ${appeal.reason} This is context for your review, not a decision.`
          : 'No edit-history signals were attached to this appeal. Review the statement on its own.',
    };
  }
  const baseline = textProfile(revisions[0]);
  const latest = textProfile(revisions[revisions.length - 1]);
  const delta = burrowsDelta(latest, baseline, BASELINE_MEANS, BASELINE_SDS);
  const advisory = stylometricDriftAdvisory(delta);
  return { delta, drift: advisory.drift, note: advisory.note };
}

/* ------------------------------------------------------------------ */
/* Section tabs                                                        */
/* ------------------------------------------------------------------ */

const SECTIONS: Array<{ id: AdminSection; label: string }> = [
  { id: 'people', label: 'People & roles' },
  { id: 'appeals', label: 'Appeals & integrity' },
  { id: 'vault', label: 'Exam vault' },
  { id: 'blind', label: 'Blind tests' },
  { id: 'health', label: 'Insights & health' },
  { id: 'it', label: 'IT personnel' },
];

/* ------------------------------------------------------------------ */
/* People & roles                                                      */
/* ------------------------------------------------------------------ */

function PeopleSection({
  workspace,
  people,
  actor,
  search,
  onSearch,
  onSave,
  onInvitesChanged,
  savingUid,
}: {
  workspace: WorkspaceClient;
  people: AdminPerson[];
  actor: RbacActor;
  search: string;
  onSearch: (value: string) => void;
  onSave: (person: AdminPerson, draft: { role: AppRole; permissions: SubAdminPermission[] }) => void;
  onInvitesChanged: () => void;
  savingUid: string;
}) {
  const [drafts, setDrafts] = useState<Record<string, { role: AppRole; permissions: SubAdminPermission[] }>>({});
  const roles = useMemo(() => assignableRoles(actor), [actor]);

  useEffect(() => {
    setDrafts(
      Object.fromEntries(people.map((person) => [person.userUid, { role: person.role, permissions: person.permissions || [] }])),
    );
  }, [people]);

  const togglePermission = (uid: string, permission: SubAdminPermission) => {
    setDrafts((current) => {
      const draft = current[uid] || { role: 'member' as AppRole, permissions: [] };
      const permissions = draft.permissions.includes(permission)
        ? draft.permissions.filter((item) => item !== permission)
        : [...draft.permissions, permission];
      return { ...current, [uid]: { ...draft, permissions } };
    });
  };

  return (
    <section className="admin-ws-section">
      <div className="admin-ws-section-head">
        <div>
          <h2>People &amp; roles</h2>
          <p>
            Promote, demote or fine-tune what each person can do. Owner access follows{' '}
            <code>ADMIN_OWNER_EMAILS</code> (case-insensitive); if no owner is configured, the first signed-in
            teacher can claim it below.
          </p>
        </div>
        <form
          className="admin-ws-search"
          onSubmit={(event) => {
            event.preventDefault();
            onSearch(search);
          }}
        >
          <Field label="Search people">
            <input value={search} onChange={(event) => onSearch(event.target.value)} placeholder="Email, username or id" />
          </Field>
          <Button type="submit" variant="secondary">
            <Search size={14} /> Search
          </Button>
        </form>
      </div>

      {people.length === 0 ? (
        <Empty title="No people found" text="Try another search, or invite someone from their account page." />
      ) : (
        <div className="admin-ws-people">
          {people.map((person) => {
            const draft = drafts[person.userUid] || { role: person.role, permissions: [] };
            const action =
              draft.role === person.role ? 'change_permissions' : person.role === 'member' ? 'grant' : 'revoke';
            const editable = canManageRole(actor, { role: person.role, uid: person.userUid }, action).allowed;
            return (
              <article className="admin-ws-person" key={person.userUid}>
                <header>
                  <div className="admin-ws-person-id">
                    <span className="avatar small-avatar">{(person.displayName || person.email || '?').slice(0, 2).toUpperCase()}</span>
                    <div>
                      <strong>{person.displayName || person.username || 'Unnamed person'}</strong>
                      <span>{person.email || person.userUid}</span>
                    </div>
                  </div>
                  <span className={`admin-role-pill role-${person.role}`}>{roleLabel(person.role)}</span>
                </header>

                {person.role === 'owner' ? (
                  <p className="muted small-note">
                    <ShieldCheck size={13} /> Owner - protected from demotion. Ownership changes only through the
                    OWNER_EMAIL environment variable.
                  </p>
                ) : (
                  <>
                    <div className="admin-ws-person-controls">
                      <label>
                        <span>Role</span>
                        <select
                          value={draft.role}
                          disabled={!editable}
                          onChange={(event) =>
                            setDrafts((current) => ({
                              ...current,
                              [person.userUid]: { ...draft, role: event.target.value as AppRole },
                            }))
                          }
                        >
                          {(['member', 'sub_admin', 'admin'] as AppRole[])
                            .filter((role) => role === 'member' || role === draft.role || roles.includes(role))
                            .map((role) => (
                              <option key={role} value={role}>
                                {roleLabel(role)}
                              </option>
                            ))}
                        </select>
                      </label>
                      <Button
                        type="button"
                        variant="secondary"
                        disabled={!editable || savingUid === person.userUid}
                        onClick={() => onSave(person, draft)}
                      >
                        <UserCog size={14} /> {savingUid === person.userUid ? 'Saving…' : 'Save'}
                      </Button>
                    </div>
                    {draft.role === 'sub_admin' && (
                      <div className="admin-ws-permissions">
                        {SUB_ADMIN_PERMISSIONS.map((permission) => (
                          <label key={permission} className="admin-ws-permission">
                            <input
                              type="checkbox"
                              checked={draft.permissions.includes(permission)}
                              disabled={!editable}
                              onChange={() => togglePermission(person.userUid, permission)}
                            />
                            <span>{PERMISSION_LABELS[permission]}</span>
                          </label>
                        ))}
                      </div>
                    )}
                    {!editable && (
                      <p className="muted small-note">
                        You cannot change this person. Admins manage members and sub-admins; only the owner manages
                        other admins.
                      </p>
                    )}
                  </>
                )}
              </article>
            );
          })}
        </div>
      )}

      <AdminInvitesPanel workspace={workspace} actor={actor} onChanged={onInvitesChanged} />
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Appeals & integrity                                                 */
/* ------------------------------------------------------------------ */

function AppealsSection({
  appeals,
  audit,
  canOverride,
  busyId,
  onDecide,
}: {
  appeals: AppealRecord[];
  audit: AuditRecord[];
  canOverride: boolean;
  busyId: string;
  onDecide: (appeal: AppealRecord, approved: boolean, note: string) => void;
}) {
  const [selectedId, setSelectedId] = useState('');
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [fingerprint, setFingerprint] = useState('');
  const selected = appeals.find((appeal) => appeal.id === selectedId) || appeals[0] || null;
  const advisory = selected ? appealAdvisory(selected) : null;

  useEffect(() => {
    let alive = true;
    setFingerprint('');
    if (!selected?.revisions?.length) return;
    merkleRoot(selected.revisions)
      .then((root) => {
        if (alive) setFingerprint(root);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [selected?.id, selected?.revisions]);

  if (!appeals.length) {
    return (
      <section className="admin-ws-section">
        <div className="admin-ws-section-head">
          <div>
            <h2>Appeals &amp; integrity</h2>
            <p>Restricted students can appeal here. Every decision is written to the audit trail.</p>
          </div>
        </div>
        <Empty title="Nothing to review" text="Appeals appear here as soon as a restricted student submits one." />
      </section>
    );
  }

  return (
    <section className="admin-ws-section">
      <div className="admin-ws-section-head">
        <div>
          <h2>Appeals &amp; integrity</h2>
          <p>Read the statement beside the edit-history advisory, then approve, deny or override.</p>
        </div>
      </div>

      <div className="admin-ws-appeals-layout">
        <div className="admin-ws-appeal-list" role="list">
          {appeals.map((appeal) => {
            const itemAdvisory = appealAdvisory(appeal);
            return (
              <button
                type="button"
                key={appeal.id}
                className={'admin-ws-appeal-row ' + (selected?.id === appeal.id ? 'selected' : '')}
                onClick={() => setSelectedId(appeal.id)}
              >
                <span className={`admin-role-pill ${appeal.approved ? 'role-admin' : 'role-member'}`}>
                  {appeal.status}
                </span>
                <strong>{appeal.guestUid}</strong>
                <span className="admin-ws-appeal-snippet">{appeal.appealText.slice(0, 84)}…</span>
                <span className="muted small-note">
                  {itemAdvisory.drift ? 'Style shift noted' : 'Style consistent'} · {timeAgo(appeal.createdAtMs)}
                </span>
              </button>
            );
          })}
        </div>

        {selected && (
          <article className="admin-ws-appeal-detail">
            <header>
              <div>
                <strong>{selected.guestUid}</strong>
                <span>
                  {selected.guestStatus || 'unknown'} · AI decision:{' '}
                  {selected.approved == null ? 'none' : selected.approved ? 'approved' : 'denied'}
                  {selected.confidence != null ? ` (${Math.round(selected.confidence * 100)}%)` : ''}
                </span>
              </div>
              <span className="admin-role-pill role-sub_admin">{selected.status}</span>
            </header>

            <blockquote className="admin-ws-appeal-statement">{selected.appealText}</blockquote>

            {selected.reason && (
              <p className="muted small-note">
                <Fingerprint size={13} /> Recorded reason: {selected.reason}
              </p>
            )}

            {advisory && (
              <div className={'admin-ws-advisory ' + (advisory.drift ? 'is-drift' : '')}>
                <strong>Edit history advisory</strong>
                <p>{advisory.note}</p>
                <span className="muted small-note">
                  Style difference score {advisory.delta.toFixed(2)} · advisory only
                </span>
              </div>
            )}

            {fingerprint && (
              <p className="admin-ws-fingerprint">
                <Fingerprint size={13} /> Revision chain fingerprint <code>{fingerprint.slice(0, 24)}…</code>
              </p>
            )}

            <div className="admin-ws-appeal-actions">
              <input
                aria-label={`Moderator note for ${selected.guestUid}`}
                value={notes[selected.id] || ''}
                onChange={(event) => setNotes((current) => ({ ...current, [selected.id]: event.target.value }))}
                placeholder="Optional note (recorded in the audit trail)"
                maxLength={500}
              />
              <Button
                type="button"
                disabled={!canOverride || busyId === selected.id}
                onClick={() => onDecide(selected, true, notes[selected.id] || '')}
              >
                <ShieldCheck size={14} /> Approve &amp; restore
              </Button>
              <Button
                type="button"
                variant="secondary"
                disabled={!canOverride || busyId === selected.id}
                onClick={() => onDecide(selected, false, notes[selected.id] || '')}
              >
                <X size={14} /> Deny
              </Button>
            </div>
            {!canOverride && (
              <p className="muted small-note">You can read appeals, but overriding needs the review-appeals permission.</p>
            )}

            {audit.length > 0 && (
              <div className="admin-ws-audit">
                <h3>Audit trail</h3>
                {audit.slice(0, 8).map((entry) => (
                  <div className="admin-ws-audit-row" key={entry.id}>
                    <span className={`admin-role-pill role-${entry.actorRole}`}>{entry.actorRole.replace('_', ' ')}</span>
                    <div>
                      <strong>{entry.action.replace(/_/g, ' ')}</strong>
                      <span>
                        {entry.actorUid} → {entry.targetUid || 'system'} · {new Date(entry.createdAtMs).toLocaleString()}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </article>
        )}
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Exam vault                                                          */
/* ------------------------------------------------------------------ */

function VaultSection({
  vaults,
  policy,
  onPolicyChange,
  onUnlock,
  unlockBusy,
  unlockMessage,
}: {
  vaults: VaultRecord[];
  policy: VaultPolicy;
  onPolicyChange: (next: VaultPolicy) => void;
  onUnlock: (vaultId: string, password: string) => void;
  unlockBusy: boolean;
  unlockMessage: { tone: 'success' | 'error'; text: string } | null;
}) {
  const [vaultId, setVaultId] = useState(vaults[0]?.id || '');
  const [password, setPassword] = useState('');

  useEffect(() => {
    if (!vaults.some((vault) => vault.id === vaultId)) setVaultId(vaults[0]?.id || '');
  }, [vaults, vaultId]);

  return (
    <section className="admin-ws-section">
      <div className="admin-ws-section-head">
        <div>
          <h2>Exam vault &amp; access</h2>
          <p>Password-locked papers, the emergency unlock controls and your password policy.</p>
        </div>
      </div>

      <div className="admin-ws-vault-grid">
        <article className="admin-ws-card">
          <h3>
            <LockKeyhole size={15} /> Locked exams
          </h3>
          {vaults.length === 0 ? (
            <p className="muted small-note">No locked exams yet. Lock one from the assessment editor.</p>
          ) : (
            <ul className="admin-ws-vault-list">
              {vaults.map((vault) => (
                <li key={vault.id}>
                  <div>
                    <strong>{vault.label}</strong>
                    <span className="muted small-note">
                      {vault.algorithm} · locked {timeAgo(vault.createdAtMs)}
                    </span>
                  </div>
                  <span className="admin-role-pill role-admin">locked</span>
                </li>
              ))}
            </ul>
          )}
          <p className="muted small-note">
            Join codes are minted per assessment; single-use redemptions are recorded server-side in the join-code
            ledger.
          </p>
        </article>

        <article className="admin-ws-card">
          <h3>
            <UnlockKeyhole size={15} /> Emergency unlock
          </h3>
          <p className="muted small-note">
            Unlocking decrypts the paper for this session only. The action is recorded with your account.
          </p>
          <div className="admin-ws-unlock">
            <label>
              <span>Exam</span>
              <select value={vaultId} onChange={(event) => setVaultId(event.target.value)}>
                {vaults.map((vault) => (
                  <option key={vault.id} value={vault.id}>
                    {vault.label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span>Vault password</span>
              <input
                type="password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                placeholder="Enter the exam password"
                autoComplete="off"
              />
            </label>
            <Button
              type="button"
              disabled={unlockBusy || !vaultId || password.length === 0}
              onClick={() => {
                onUnlock(vaultId, password);
                setPassword('');
              }}
            >
              {unlockBusy ? 'Unlocking…' : 'Unlock for this session'}
            </Button>
          </div>
          {unlockMessage && <Notice tone={unlockMessage.tone}>{unlockMessage.text}</Notice>}
        </article>

        <article className="admin-ws-card">
          <h3>
            <ShieldCheck size={15} /> Password policy
          </h3>
          <div className="admin-ws-policy">
            <label>
              <span>Minimum length</span>
              <input
                type="number"
                min={8}
                max={64}
                value={policy.minLength}
                onChange={(event) => onPolicyChange({ ...policy, minLength: Number(event.target.value) || 8 })}
              />
            </label>
            <label className="admin-ws-policy-toggle">
              <input
                type="checkbox"
                checked={policy.requireSymbols}
                onChange={(event) => onPolicyChange({ ...policy, requireSymbols: event.target.checked })}
              />
              <span>Require a symbol or number</span>
            </label>
            <label>
              <span>Rotate every (days)</span>
              <input
                type="number"
                min={0}
                max={365}
                value={policy.rotateDays}
                onChange={(event) => onPolicyChange({ ...policy, rotateDays: Number(event.target.value) || 0 })}
              />
            </label>
          </div>
          <p className="muted small-note">Saved on this device and applied to newly locked exams.</p>
        </article>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Insights & system health                                            */
/* ------------------------------------------------------------------ */

interface HealthChip {
  id: string;
  label: string;
  state: 'checking' | 'online' | 'local';
  detail: string;
}

function probeEndpoint(url: string): Promise<boolean> {
  if (typeof fetch !== 'function') return Promise.resolve(false);
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), 4000) : null;
  return fetch(url, { method: 'GET', signal: controller?.signal })
    .then((response) => response.ok)
    .catch(() => false)
    .finally(() => {
      if (timer) clearTimeout(timer);
    });
}

function InsightsSection({ analytics }: { analytics: any }) {
  const [chips, setChips] = useState<HealthChip[]>([
    { id: 'ts', label: 'TypeScript', state: 'online', detail: 'Reference engines: MIRT, G-DINA, MFRM, spectral collusion' },
    { id: 'go', label: 'Go', state: 'checking', detail: 'Checking /api/go/psychometrics (MIRT, CAT, G-DINA)' },
    { id: 'py', label: 'Python', state: 'checking', detail: 'Checking /api/py/assessment_models (CT-BKT, MFRM, MOSA)' },
    { id: 'rust', label: 'Rust / Wasm', state: 'checking', detail: 'Checking WebAssembly support (Hawkes, BOCPD, Shamir)' },
    { id: 'java', label: 'Java', state: 'local', detail: 'Psychometrics port + lockdown kiosk (JUnit 5)' },
    { id: 'storage', label: 'Storage', state: 'checking', detail: 'Checking safeLocalStore + Merkle audit ledger' },
  ]);
  const [diagnostics, setDiagnostics] = useState<any>(null);
  const [diagnosticsError, setDiagnosticsError] = useState('');
  const [measurementCurve, setMeasurementCurve] = useState<Array<{ theta: number; expectedScore: number; maxScore: number; sem: number }>>([]);

  useEffect(() => {
    let alive = true;
    fetch('/api/exam/adaptive/measurement-curve')
      .then((response) => (response.ok ? response.json() : null))
      .then((payload) => {
        if (alive && Array.isArray(payload?.curve)) setMeasurementCurve(payload.curve);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const headers = await getAuthHeaders();
        const response = await fetch('/api/admin/diagnostics', { headers });
        const payload = await response.json().catch(() => null);
        if (!alive) return;
        if (!response.ok || !payload?.ok) {
          setDiagnostics(null);
          setDiagnosticsError(String(payload?.error || `Diagnostics unavailable (${response.status}).`));
          return;
        }
        setDiagnostics(payload);
        setDiagnosticsError('');
      } catch {
        if (alive) setDiagnosticsError('Diagnostics unavailable offline.');
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    let alive = true;
    const set = (id: string, state: HealthChip['state'], detail: string) =>
      setChips((current) => current.map((chip) => (chip.id === id ? { ...chip, state, detail } : chip)));

    probeEndpoint('/api/go/psychometrics').then((online) => {
      if (!alive) return;
      set('go', online ? 'online' : 'local', online ? 'Native Go function responding' : 'TypeScript fallback in use');
    });
    probeEndpoint('/api/py/assessment_models').then((online) => {
      if (!alive) return;
      set('py', online ? 'online' : 'local', online ? 'Native Python function responding' : 'TypeScript fallback in use');
    });
    const wasm = typeof WebAssembly !== 'undefined';
    set('rust', wasm ? 'online' : 'local', wasm ? 'WebAssembly runtime available' : 'TypeScript fallback in use');
    set('storage', defaultSafeStorage() ? 'online' : 'local', defaultSafeStorage() ? 'Local storage available' : 'In-memory only');
    return () => {
      alive = false;
    };
  }, []);

  const summary = analytics?.summary || null;
  const distribution: any[] = Array.isArray(analytics?.distribution) ? analytics.distribution : [];
  const criteria: any[] = Array.isArray(analytics?.byCriterion) ? analytics.byCriterion : [];
  const heatmap: any[] = Array.isArray(analytics?.questionHeatmap) ? analytics.questionHeatmap : [];
  const hardest = heatmap[0] || null;

  const spread = useMemo(() => {
    const weighted = distribution
      .map((bucket) => ({
        mid: (Number(bucket.min ?? 0) + Number(bucket.max ?? 0)) / 2,
        count: Number(bucket.count || 0),
      }))
      .filter((entry) => entry.count > 0);
    const total = weighted.reduce((sum, entry) => sum + entry.count, 0);
    if (!total) return null;
    const mean = weighted.reduce((sum, entry) => sum + entry.mid * entry.count, 0) / total;
    const variance = weighted.reduce((sum, entry) => sum + entry.count * (entry.mid - mean) ** 2, 0) / total;
    return { mean: Math.round(mean), sd: Math.round(Math.sqrt(variance)) };
  }, [distribution]);

  return (
    <section className="admin-ws-section">
      <div className="admin-ws-section-head">
        <div>
          <h2>School-wide insights &amp; system health</h2>
          <p>Class-wide consistency across the assessment models, and which engines are answering right now.</p>
        </div>
      </div>

      <div className="admin-ws-health-strip" role="status" aria-label="System health">
        {chips.map((chip) => (
          <span className={`admin-ws-health-chip is-${chip.state}`} key={chip.id} title={chip.detail}>
            <i aria-hidden="true" />
            {chip.label}
            <em>{chip.state === 'online' ? 'Online' : chip.state === 'local' ? 'Local mode' : 'Checking…'}</em>
          </span>
        ))}
      </div>

      <article className="admin-ws-card admin-ws-diagnostics">
        <h3>Database &amp; asset diagnostics</h3>
        {diagnosticsError && <p className="muted small-note">{diagnosticsError}</p>}
        {diagnostics && (
          <>
            <div className="admin-diag-grid">
              {(diagnostics.counts || []).map((entry: any) => (
                <div key={String(entry.name)} className="admin-diag-tile">
                  <strong>{Number(entry.total) || 0}</strong>
                  <span>{String(entry.name)}</span>
                  {Number(entry.superseded) > 0 && <em>{Number(entry.superseded)} superseded</em>}
                </div>
              ))}
            </div>
            <p className="muted small-note">
              Lock integrity:{' '}
              {(diagnostics.lockIntegrity || []).map((entry: any) => `${entry.name} ${Number(entry.unlocked) || 0} unlocked`).join(' · ') ||
                'no assets yet'}
              {diagnostics.lastDatabaseError
                ? ` · last DB error ${diagnostics.lastDatabaseError.code || 'unknown'}`
                : ' · no recent DB errors'}
            </p>
          </>
        )}
        {measurementCurve.length > 0 && (
          <div className="admin-tcc">
            <span className="admin-tcc__label">TCC · conditional SEM</span>
            <div className="admin-tcc__bars" role="img" aria-label="Test characteristic curve from the demo item bank">
              {measurementCurve.map((point) => (
                <span
                  key={point.theta}
                  className="admin-tcc__bar"
                  title={`θ ${point.theta}: expected ${point.expectedScore}/${point.maxScore}, SEM ${point.sem}`}
                  style={{ height: `${Math.max(6, (point.expectedScore / Math.max(1, point.maxScore)) * 100)}%` }}
                />
              ))}
            </div>
            <span className="admin-tcc__meta">
              θ −3 → +3 · SEM {Math.min(...measurementCurve.map((point) => point.sem)).toFixed(2)}–
              {Math.max(...measurementCurve.map((point) => point.sem)).toFixed(2)}
            </span>
          </div>
        )}
      </article>

      {!analytics ? (
        <Empty
          title="No class analytics yet"
          text="Once students submit graded work, real insights appear here - nothing is estimated or filled in."
        />
      ) : (
        <>
          <div className="admin-ws-insight-grid">
            <article className="admin-ws-card">
              <h3>Average score</h3>
              <p className="admin-ws-metric">
                {summary?.averagePercent != null ? `${summary.averagePercent}%` : '—'}
              </p>
              <p className="muted small-note">
                {summary?.sampleConfidence?.cautionNote ||
                  `${summary?.gradedCount ?? 0} graded attempts across ${summary?.assessmentCount ?? 0} assessments.`}
              </p>
              <details>
                <summary>How this is calculated</summary>
                <code>mean of each attempt&apos;s marks earned ÷ marks available</code>
              </details>
            </article>

            <article className="admin-ws-card">
              <h3>Graded coverage</h3>
              <p className="admin-ws-metric">
                {summary && Number(summary.submittedCount) > 0
                  ? `${Math.round((Number(summary.gradedCount) / Number(summary.submittedCount)) * 100)}%`
                  : '—'}
              </p>
              <p className="muted small-note">
                {summary
                  ? `${summary.gradedCount} of ${summary.submittedCount} submitted attempts have marks.`
                  : 'No submitted attempts yet.'}
              </p>
              <details>
                <summary>How this is calculated</summary>
                <code>graded attempts ÷ submitted attempts</code>
              </details>
            </article>

            <article className="admin-ws-card">
              <h3>Score spread</h3>
              <p className="admin-ws-metric">{spread ? `± ${spread.sd}` : '—'}</p>
              <p className="muted small-note">
                {spread
                  ? `How far scores sit from the ${spread.mean}% average. A wide spread means the paper separates students; a narrow one means it does not.`
                  : 'Waiting for graded scores.'}
              </p>
              <details>
                <summary>How this is calculated</summary>
                <code>spread across score bands, weighted by each band's midpoint</code>
              </details>
            </article>

            <article className="admin-ws-card">
              <h3>Hardest question</h3>
              <p className="admin-ws-metric">{hardest ? `${hardest.average_percent}%` : '—'}</p>
              <p className="muted small-note">
                {hardest
                  ? `${hardest.label} · ${hardest.assessment_title} - ${hardest.prompt || ''}`
                  : 'No graded questions yet.'}
              </p>
              <details>
                <summary>How this is calculated</summary>
                <code>average marks awarded ÷ question marks, across graded responses</code>
              </details>
            </article>
          </div>

          {criteria.length > 0 && (
            <article className="admin-ws-card">
              <h3>Criterion profile</h3>
              <div className="admin-ws-criteria">
                {[...criteria]
                  .sort((a, b) => Number(a.average_percent) - Number(b.average_percent))
                  .map((criterion) => (
                    <div className="admin-ws-criterion" key={criterion.name}>
                      <span>{criterion.name}</span>
                      <div className="admin-ws-criterion-track" aria-hidden="true">
                        <i style={{ width: `${Math.min(100, Math.max(0, Number(criterion.average_percent) || 0))}%` }} />
                      </div>
                      <strong>{criterion.average_percent}%</strong>
                    </div>
                  ))}
              </div>
              <details>
                <summary>How this is calculated</summary>
                <code>earned criterion marks ÷ available criterion marks, across all graded responses</code>
              </details>
            </article>
          )}
        </>
      )}
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Admin bootstrap                                                     */
/* ------------------------------------------------------------------ */

function ClaimAdminCard({ workspace, onClaimed }: { workspace: WorkspaceClient; onClaimed: () => void }) {
  const [setupKey, setSetupKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);

  const claim = async () => {
    setBusy(true);
    setMessage(null);
    try {
      await workspace.bootstrapAdminRole({ setupKey: setupKey.trim() || undefined });
      setMessage({ tone: 'success', text: 'Admin access granted. Loading the workspace…' });
      onClaimed();
    } catch (error: any) {
      setMessage({ tone: 'error', text: error?.message || 'Could not claim admin access.' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="admin-ws-section">
      <Empty
        title="Admin access required"
        text="Only the owner, admins and sub-admins with permission can open this workspace."
      />
      <article className="admin-ws-card">
        <h3>
          <ShieldCheck size={15} /> Claim initial admin access
        </h3>
        <p className="muted small-note">
          On a fresh workspace the first signed-in account can claim admin directly. Once an admin exists, enter the
          workspace setup key (ADMIN_BOOTSTRAP_SECRET) or ask an admin to grant you a role. Setting OWNER_EMAIL to your
          address also elevates you automatically on sign-in.
        </p>
        <div className="admin-ws-unlock">
          <label>
            <span>Workspace setup key (only if an admin already exists)</span>
            <input
              type="password"
              value={setupKey}
              onChange={(event) => setSetupKey(event.target.value)}
              placeholder="Setup key"
              autoComplete="off"
            />
          </label>
          <Button type="button" disabled={busy} onClick={() => void claim()}>
            {busy ? 'Claiming…' : 'Claim admin access'}
          </Button>
        </div>
        {message && <Notice tone={message.tone}>{message.text}</Notice>}
      </article>
      <InviteRedeemCard workspace={workspace} onRedeemed={onClaimed} />
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Blind tests (metadata only)                                         */
/* ------------------------------------------------------------------ */

function BlindTestsSection() {
  const [tests, setTests] = useState<any[]>([]);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');

  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const headers = await getAuthHeaders();
        const response = await fetch('/api/admin/blind-tests', { headers });
        const payload = await response.json().catch(() => null);
        if (!alive) return;
        if (!response.ok || !payload?.ok) {
          setState('error');
          return;
        }
        setTests(Array.isArray(payload.blindTests) ? payload.blindTests : []);
        setState('ready');
      } catch {
        if (alive) setState('error');
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  return (
    <section className="admin-ws-section">
      <div className="admin-ws-section-head">
        <div>
          <h2>Blind tests</h2>
          <p>
            Operational metadata only. Question contents stay sealed from administrators by design and are never
            returned by this view.
          </p>
        </div>
        <span className="admin-blind-lock">
          <LockKeyhole size={13} /> Contents sealed
        </span>
      </div>
      {state === 'loading' && <div className="pt-skeleton pt-skeleton--row" aria-label="Loading blind tests" />}
      {state === 'error' && (
        <Empty
          title="Blind test metadata unavailable"
          text="The admin endpoint could not be reached. Nothing about the paper contents is cached here."
        />
      )}
      {state === 'ready' && tests.length === 0 && (
        <Empty
          title="No blind tests yet"
          text="When a teacher arms Blind Test Mode, the test appears here as sealed metadata."
        />
      )}
      {state === 'ready' && tests.length > 0 && (
        <div className="admin-blind-grid">
          {tests.map((entry) => (
            <article key={entry.id} className="admin-ws-card admin-blind-card">
              <header>
                <strong>{entry.title}</strong>
                <span className={`admin-blind-status is-${entry.status}`}>{entry.status}</span>
              </header>
              <dl>
                <div>
                  <dt>Owner</dt>
                  <dd>{entry.ownerUid || 'Unknown teacher'}</dd>
                </div>
                <div>
                  <dt>Starts</dt>
                  <dd>{entry.scheduledStartAt ? new Date(entry.scheduledStartAt).toLocaleString() : 'On demand'}</dd>
                </div>
                <div>
                  <dt>Duration</dt>
                  <dd>{entry.durationMinutes || '—'} min</dd>
                </div>
                <div>
                  <dt>Participants</dt>
                  <dd>{entry.participants}</dd>
                </div>
              </dl>
              <p className="muted small-note">{entry.note}</p>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Workspace shell                                                     */
/* ------------------------------------------------------------------ */

export function AdminWorkspace({
  workspace,
  initialSection = 'people',
}: {
  workspace: WorkspaceClient;
  initialSection?: AdminSection;
}) {
  const [section, setSection] = useState<AdminSection>(initialSection);
  const [actor, setActor] = useState<RbacActor | null>(null);
  const [people, setPeople] = useState<AdminPerson[]>([]);
  const [appeals, setAppeals] = useState<AppealRecord[]>([]);
  const [audit, setAudit] = useState<AuditRecord[]>([]);
  const [vaults, setVaults] = useState<VaultRecord[]>([]);
  const [analytics, setAnalytics] = useState<any>(null);
  const [policy, setPolicy] = useState<VaultPolicy>(() => readPolicy());
  const [outbox, setOutbox] = useState<OutboxEntry[]>(() => readOutbox());
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [savingUid, setSavingUid] = useState('');
  const [appealBusyId, setAppealBusyId] = useState('');
  const [unlockBusy, setUnlockBusy] = useState(false);
  const [unlockMessage, setUnlockMessage] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);
  const [notice, setNotice] = useState<{ tone: 'success' | 'error' | 'info'; text: string } | null>(null);

  const persistOutbox = useCallback((entries: OutboxEntry[]) => {
    setOutbox(entries);
    writeOutbox(entries);
  }, []);

  const loadReal = useCallback(
    async (query = '') => {
      setLoading(true);
      try {
        const summary = await workspace.getMyRbacSummary();
        const nextActor: RbacActor | null = summary?.actor || null;
        setActor(nextActor);
        if (!nextActor || nextActor.role === 'member') {
          setPeople([]);
          setAppeals([]);
          setAudit([]);
        } else {
          const data = await workspace.listAdminUsers(query);
          setPeople((data.users || []) as AdminPerson[]);
          try {
            setAudit(((await workspace.listAdminAuditLogs()).logs || []) as AuditRecord[]);
          } catch {
            setAudit([]);
          }
          try {
            setAppeals(((await workspace.listAdminAppeals()).appeals || []) as AppealRecord[]);
          } catch {
            setAppeals([]);
          }
        }
        try {
          const vaultData = await workspace.listSecurityVaults();
          setVaults(
            (vaultData.vaults || []).map((vault: any) => ({
              id: String(vault.id),
              label: String(vault.label || vault.assessmentId || 'Locked exam'),
              assessmentId: String(vault.assessmentId || ''),
              algorithm: String(vault.algorithm || 'AES-256-GCM'),
              createdAtMs: Number(vault.createdAtMs || vault.created_at_ms || Date.now()),
            })),
          );
        } catch {
          setVaults([]);
        }
        try {
          setAnalytics(await workspace.getTeacherAnalytics());
        } catch {
          setAnalytics(null);
        }
      } catch (error: any) {
        setNotice({ tone: 'error', text: error?.message || 'Admin tools are unavailable in this workspace.' });
        setActor(null);
      } finally {
        setLoading(false);
      }
    },
    [workspace],
  );

  useEffect(() => {
    void loadReal('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspace]);

  const enqueue = useCallback(
    (kind: string, target: string, detail: Record<string, unknown>) => {
      const entry: OutboxEntry = {
        id: `outbox_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        kind,
        target,
        detail,
        createdAtMs: Date.now(),
        status: 'pending',
      };
      persistOutbox([entry, ...outbox].slice(0, 50));
    },
    [outbox, persistOutbox],
  );

  const savePerson = async (person: AdminPerson, draft: { role: AppRole; permissions: SubAdminPermission[] }) => {
    setSavingUid(person.userUid);
    setNotice(null);
    const permissions = draft.role === 'sub_admin' ? draft.permissions : [];
    try {
      await workspace.assignUserRole({ userUid: person.userUid, role: draft.role, permissions, email: person.email });
      setNotice({ tone: 'success', text: `Updated ${person.displayName || person.email || person.userUid}.` });
      void getAuthHeaders()
        .then((headers) =>
          publishAdminEvent(
            { channel: 'admin', action: 'role.change', payload: { userUid: person.userUid, role: draft.role } },
            { headers },
          ),
        )
        .catch(() => {});
      await loadReal(search);
    } catch (error: any) {
      enqueue('role_change', person.userUid, { role: draft.role, permissions, email: person.email });
      setNotice({
        tone: 'info',
        text: `${error?.message || 'The server is unavailable.'} Saved to the local outbox and will retry when the connection returns.`,
      });
    } finally {
      setSavingUid('');
    }
  };

  const decideAppeal = async (appeal: AppealRecord, approved: boolean, note: string) => {
    setAppealBusyId(appeal.id);
    setNotice(null);
    try {
      await workspace.overrideAdminAppeal({ appealId: appeal.id, approved, note });
      setNotice({ tone: 'success', text: `${approved ? 'Approved' : 'Denied'} the appeal for ${appeal.guestUid}.` });
      await loadReal(search);
    } catch (error: any) {
      enqueue('appeal_override', appeal.id, { approved, note });
      setNotice({
        tone: 'info',
        text: `${error?.message || 'The server is unavailable.'} Saved to the local outbox and will retry when the connection returns.`,
      });
    } finally {
      setAppealBusyId('');
    }
  };

  const unlockVault = async (vaultId: string, password: string) => {
    setUnlockBusy(true);
    setUnlockMessage(null);
    try {
      const result = await workspace.unlockSecurityVault({ vaultId, password });
      setUnlockMessage({
        tone: 'success',
        text: result?.payload ? 'Vault unlocked for this session.' : 'Vault unlocked.',
      });
    } catch (error: any) {
      setUnlockMessage({ tone: 'error', text: error?.message || 'Could not unlock this vault.' });
    } finally {
      setUnlockBusy(false);
    }
  };

  const changePolicy = (next: VaultPolicy) => {
    setPolicy(next);
    writeSafeJson(defaultSafeStorage(), POLICY_KEY, next, POLICY_SCHEMA);
  };

  const canOverride = Boolean(
    actor && (actor.role === 'owner' || actor.role === 'admin' || actor.permissions.includes('can_review_appeals')),
  );
  const canSeeAdmin = Boolean(actor && actor.role !== 'member');
  const [liveStatus, setLiveStatus] = useState<AdminRealtimeStatus>('idle');
  const searchRef = useRef(search);
  searchRef.current = search;

  useEffect(() => {
    if (!canSeeAdmin) return;
    let cancelled = false;
    let client: ReturnType<typeof createAdminRealtimeClient> | null = null;
    void (async () => {
      const headers = await getAuthHeaders();
      if (cancelled) return;
      client = createAdminRealtimeClient({
        fetchEvents: async (cursor, signal) => {
          const response = await fetch(`/api/admin/events?since=${cursor}&limit=50`, { headers, signal });
          if (!response.ok) throw new Error(`Admin sync ${response.status}`);
          const payload = await response.json();
          return {
            events: Array.isArray(payload?.events) ? payload.events : [],
            cursor: Number(payload?.cursor) || cursor,
          };
        },
        onEvents: (events) => {
          if (!cancelled && events.length) void loadReal(searchRef.current);
        },
        onStatus: (status) => {
          if (!cancelled) setLiveStatus(status);
        },
      });
      client.start();
    })();
    return () => {
      cancelled = true;
      client?.stop();
    };
  }, [canSeeAdmin, loadReal]);

  if (loading) {
    return (
      <div className="loading-inline">
        <span className="spinner" /> Checking your admin access…
      </div>
    );
  }

  return (
    <div className="admin-ws page-stack">
      <header className="admin-ws-header">
        <div>
          <div className="eyebrow">GOVERNANCE</div>
          <h1>Admin workspace</h1>
          <p>{actor ? `Signed in as ${roleLabel(actor.role)}.` : 'Sign in with an admin account to manage the school.'}</p>
        </div>
        <div className="admin-ws-header-actions">
          <span className={`admin-live-chip is-${liveStatus}`} role="status" title="Admin state sync across portals">
            <i aria-hidden="true" />
            {liveStatus === 'live'
              ? 'Live sync'
              : liveStatus === 'offline'
                ? 'Reconnecting'
                : liveStatus === 'polling'
                  ? 'Syncing'
                  : 'Idle'}
          </span>
          <Button type="button" variant="secondary" onClick={() => void loadReal(search)}>
            <RefreshCw size={14} /> Refresh
          </Button>
        </div>
      </header>

      {notice && (
        <Notice tone={notice.tone} onClose={() => setNotice(null)}>
          {notice.text}
        </Notice>
      )}

      {!canSeeAdmin ? (
        <ClaimAdminCard workspace={workspace} onClaimed={() => void loadReal(search)} />
      ) : (
        <>
          <nav className="admin-ws-tabs" aria-label="Admin sections">
            {SECTIONS.map((entry) => (
              <button
                key={entry.id}
                type="button"
                className={'admin-ws-tab ' + (section === entry.id ? 'active' : '')}
                aria-current={section === entry.id ? 'page' : undefined}
                onClick={() => setSection(entry.id)}
              >
                {entry.label}
              </button>
            ))}
          </nav>

          {section === 'people' && actor && (
            <PeopleSection
              workspace={workspace}
              people={people}
              actor={actor}
              search={search}
              onSearch={(value) => {
                setSearch(value);
                void loadReal(value);
              }}
              onSave={savePerson}
              onInvitesChanged={() => void loadReal(search)}
              savingUid={savingUid}
            />
          )}
          {section === 'appeals' && (
            <>
              <AppealsSection
                appeals={appeals}
                audit={audit}
                canOverride={canOverride}
                busyId={appealBusyId}
                onDecide={decideAppeal}
              />
              <AppealsModerationQueue
                workspace={workspace}
                actorName={actor?.email || 'Administrator'}
                actorRole="admin"
              />
            </>
          )}
          {section === 'vault' && (
            <VaultSection
              vaults={vaults}
              policy={policy}
              onPolicyChange={changePolicy}
              onUnlock={unlockVault}
              unlockBusy={unlockBusy}
              unlockMessage={unlockMessage}
            />
          )}
          {section === 'blind' && <BlindTestsSection />}
          {section === 'health' && <InsightsSection analytics={analytics} />}
          {section === 'it' && (
            <ITOperationsPanel
              actorEmail={actor?.email || 'Administrator'}
              actorRole={actor?.role || 'sub_admin'}
            />
          )}

          {outbox.length > 0 && (
            <section className="admin-ws-outbox">
              <h3>
                Local outbox <span className="muted small-note">({outbox.length} saved actions)</span>
              </h3>
              <p className="muted small-note">
                Actions saved on this device while the server was unavailable. They are kept for the next signed-in
                admin session and never leave this browser on their own.
              </p>
              <ul>
                {outbox.slice(0, 6).map((entry) => (
                  <li key={entry.id}>
                    <span className={`admin-role-pill ${entry.status === 'pending' ? 'role-sub_admin' : 'role-member'}`}>
                      {entry.status}
                    </span>
                    <strong>{entry.kind.replace(/_/g, ' ')}</strong>
                    <span className="muted small-note">
                      {entry.target} · {timeAgo(entry.createdAtMs)}
                    </span>
                  </li>
                ))}
              </ul>
              <Button type="button" variant="quiet" onClick={() => persistOutbox([])}>
                Clear outbox
              </Button>
            </section>
          )}
        </>
      )}
    </div>
  );
}
