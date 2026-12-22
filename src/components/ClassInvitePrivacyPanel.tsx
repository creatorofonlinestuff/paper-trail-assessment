/**
 * Class invite privacy console.
 *
 * Two halves: a deterministic projection preview proving that blind grading
 * and anonymous views never receive PII, and a live console that talks to the
 * real `/api/classes/*` routes (it shows an honest sign-in notice when the
 * session cannot authenticate).
 */

import React, { useMemo, useState } from 'react';
import { Badge, Dialog } from './ui/pt-ui';
import { Button, Field } from './UI';
import { getAuthHeaders } from '../lib/authHeaders';
import { triggerPdfDownload } from '../lib/assessmentPdfExport';
import {
  generateClassRosterSlipsPdf,
  rosterSlipsToCsv,
  type RosterSlipEntry,
} from '../lib/pdf/classRosterSlipPdf';
import {
  redactRosterForRole,
  summarizeCertainty,
  type IdentityMode,
  type IdentityCertaintyTier,
  type RosterMember,
  type RosterViewerRole,
} from '../lib/privacy/classInviteEngine';

const NOW = Date.now();

const SAMPLE_ROSTER: RosterMember[] = [
  {
    uid: 'student-a',
    displayName: 'Avery Chen',
    email: 'avery.chen@school.edu',
    ipAddress: '203.0.113.9',
    deviceFingerprint: 'device-a',
    sessionFingerprint: 'session-a',
    identityMode: 'institutional_email',
    joinCodeHash: 'shared-code',
    emailVerifiedAtMs: NOW - 60_000,
    published: true,
  },
  {
    uid: 'student-b',
    displayName: 'Bilal Osman',
    email: 'bilal.osman@school.edu',
    deviceFingerprint: 'device-b',
    sessionFingerprint: 'session-b',
    identityMode: 'adaptive_hybrid',
    joinCodeHash: 'shared-code',
    claimVerifiedAtMs: NOW - 30_000,
    published: true,
  },
  {
    uid: 'student-c',
    displayName: 'Cora Diaz',
    email: 'cora@other.edu',
    deviceFingerprint: 'device-c',
    sessionFingerprint: 'session-c',
    identityMode: 'anonymous_code',
    joinCodeHash: 'cora-code',
    published: false,
  },
];

const TIER_TONE: Record<IdentityCertaintyTier, 'success' | 'info' | 'warning' | 'danger'> = {
  VERIFIED_INSTITUTIONAL: 'success',
  CLAIM_BOUND_HYBRID: 'info',
  UNVERIFIED_ALIAS: 'warning',
  COLLISION_OR_REPLAY_FLAGGED: 'danger',
};

interface InviteRow {
  id: string;
  classId: string;
  identityMode: IdentityMode;
  emailDomains: string[];
  blindGrading: boolean;
  resultsReleased: boolean;
  maxUses: number;
  usesCount: number;
  remainingUses: number;
  expiresAtMs: number;
  revokedAtMs: number | null;
  createdAtMs: number;
}

interface RedactedRow {
  candidateId: string;
  identityMode: IdentityMode;
  certaintyTier: IdentityCertaintyTier;
  certaintyFlags: string[];
  requiresReview: boolean;
  resultsReleased: boolean;
  published: boolean;
  displayName?: string;
  email?: string;
  ipAddress?: string;
}

interface RosterResponse {
  classId: string;
  viewerRole: RosterViewerRole;
  blind: boolean;
  resultsReleased: boolean;
  roster: RedactedRow[];
  certainty: { flagged: number; tiers: Record<IdentityCertaintyTier, number> };
}

interface ApiError extends Error {
  status?: number;
  payload?: any;
}

async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = {
    'Content-Type': 'application/json',
    ...(await getAuthHeaders()),
    ...((init.headers as Record<string, string>) || {}),
  };
  const response = await fetch(path, { ...init, headers });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(payload?.error || `Request failed (${response.status})`) as ApiError;
    error.status = response.status;
    error.payload = payload;
    throw error;
  }
  return payload as T;
}

export function ClassInvitePrivacyPanel() {
  const [previewRole, setPreviewRole] = useState<RosterViewerRole>('teacher');
  const [blind, setBlind] = useState(true);
  const [released, setReleased] = useState(false);

  const [classId, setClassId] = useState('biology-y10');
  const [mode, setMode] = useState<IdentityMode>('adaptive_hybrid');
  const [domains, setDomains] = useState('school.edu');
  const [blindGrading, setBlindGrading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [joinCode, setJoinCode] = useState('');
  const [mintedCodes, setMintedCodes] = useState<RosterSlipEntry[]>([]);
  const [batchCount, setBatchCount] = useState(1);
  const [exporting, setExporting] = useState(false);
  const [invites, setInvites] = useState<InviteRow[]>([]);
  const [roster, setRoster] = useState<RosterResponse | null>(null);
  const [withheld, setWithheld] = useState<Record<string, boolean>>({});
  const [releasePreview, setReleasePreview] = useState<any>(null);

  const projection = useMemo(() => {
    const allowedEmailDomains = ['school.edu'];
    const joinRedemptionsByCode = { 'shared-code': ['session-a', 'session-b'] };
    const rows = redactRosterForRole(SAMPLE_ROSTER, {
      viewerRole: previewRole,
      blindGrading: blind,
      resultsReleased: released,
      allowedEmailDomains,
      joinRedemptionsByCode,
      nowMs: NOW,
    });
    return { rows, summary: summarizeCertainty(rows) };
  }, [previewRole, blind, released]);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (cause) {
      const failure = cause as ApiError;
      if (failure.status === 401 || failure.status === 403) {
        setError(`${failure.message} Sign in as a teacher to use the live console; the projection preview above works offline.`);
      } else {
        setError(failure.message || 'Something went wrong.');
      }
    } finally {
      setBusy(false);
    }
  }

  const createInvite = () =>
    run(async () => {
      setJoinCode('');
      setMintedCodes([]);
      setReleasePreview(null);
      const payload = await api<{ invite: InviteRow; invites: InviteRow[]; joinCode?: string; codes: string[] }>(
        '/api/classes/invites',
        {
          method: 'POST',
          body: JSON.stringify({
            classId,
            mode,
            emailDomains: domains,
            blindGrading,
            maxUses: 1,
            expiresInHours: 72,
            count: batchCount,
          }),
        },
      );
      const minted: RosterSlipEntry[] = payload.codes.map((entryCode, index) => ({
        classId,
        code: entryCode,
        identityMode: payload.invites[index]?.identityMode ?? mode,
        expiresAtMs: payload.invites[index]?.expiresAtMs ?? Date.now() + 72 * 3_600_000,
        emailDomains: payload.invites[index]?.emailDomains ?? [],
      }));
      setMintedCodes(minted);
      if (payload.joinCode) setJoinCode(payload.joinCode);
      setInvites((current) => [...payload.invites, ...current.filter((row) => !payload.invites.some((next) => next.id === row.id))]);
      setNotice(
        `${minted.length} invite(s) created. Codes are shown once; only salted hashes are stored. Export the slips now if you need them.`,
      );
    });

  const downloadSlips = async () => {
    if (mintedCodes.length === 0) return;
    setExporting(true);
    try {
      const { bytes, filename } = await generateClassRosterSlipsPdf(mintedCodes, {
        joinUrl: typeof window !== 'undefined' ? window.location.host : undefined,
      });
      triggerPdfDownload(bytes, filename);
    } catch (cause) {
      setError((cause as Error).message || 'Could not render the invite slips.');
    } finally {
      setExporting(false);
    }
  };

  const downloadCsv = () => {
    if (mintedCodes.length === 0) return;
    const blob = new Blob([rosterSlipsToCsv(mintedCodes)], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `papertrail-invite-codes-${mintedCodes.length}.csv`;
    anchor.click();
    URL.revokeObjectURL(url);
  };

  const loadInvites = () =>
    run(async () => {
      const payload = await api<{ invites: InviteRow[] }>(`/api/classes/invites?classId=${encodeURIComponent(classId)}`);
      setInvites(payload.invites);
      setNotice(`${payload.invites.length} invite(s) loaded.`);
    });

  const revoke = (id: string) =>
    run(async () => {
      await api(`/api/classes/invites/${encodeURIComponent(id)}/revoke`, {
        method: 'POST',
        body: JSON.stringify({ classId }),
      });
      setInvites((current) => current.map((row) => (row.id === id ? { ...row, revokedAtMs: Date.now() } : row)));
      setNotice('Invite revoked.');
    });

  const loadRoster = () =>
    run(async () => {
      const payload = await api<RosterResponse>(`/api/classes/${encodeURIComponent(classId)}/roster`);
      setRoster(payload);
      setReleasePreview(null);
      setNotice(`Roster loaded for ${payload.viewerRole} view${payload.blind ? ' (blind)' : ''}.`);
    });

  const releaseResults = (confirm: boolean) =>
    run(async () => {
      const withheldCandidateIds = Object.entries(withheld)
        .filter(([, value]) => value)
        .map(([candidateId]) => candidateId);
      try {
        const payload = await api<any>(`/api/classes/${encodeURIComponent(classId)}/release-results`, {
          method: 'POST',
          body: JSON.stringify({ withheldCandidateIds, confirm }),
        });
        setReleasePreview(null);
        setNotice(`Released ${payload.released} result(s); ${payload.withheld} withheld.`);
        await loadRoster();
      } catch (cause) {
        const failure = cause as ApiError;
        if (failure.status === 409) {
          setReleasePreview(failure.payload?.preview || null);
          setError('Certainty warnings need an explicit confirmation before release.');
          return;
        }
        throw cause;
      }
    });

  return (
    <div className="page-stack">
      <section className="section-card">
        <div className="section-heading">
          <div>
            <div className="eyebrow">DATA-LEVEL PROJECTION</div>
            <h2>Roster privacy preview</h2>
            <p>
              Disallowed fields are never copied into the projected rows, so blind grading and student views
              cannot leak PII even through empty strings or hidden markup.
            </p>
          </div>
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center', marginBottom: 12 }}>
          <Field label="Viewer">
            <select value={previewRole} onChange={(event) => setPreviewRole(event.target.value as RosterViewerRole)}>
              {(['teacher', 'admin', 'coordinator', 'student', 'anonymous'] as RosterViewerRole[]).map((role) => (
                <option key={role} value={role}>
                  {role}
                </option>
              ))}
            </select>
          </Field>
          <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
            <input type="checkbox" checked={blind} onChange={(event) => setBlind(event.target.checked)} />
            Blind grading
          </label>
          <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
            <input type="checkbox" checked={released} onChange={(event) => setReleased(event.target.checked)} />
            Results released
          </label>
          <Badge tone={projection.summary.flagged ? 'warning' : 'success'}>
            {projection.summary.flagged} flagged
          </Badge>
        </div>
        <table className="data-table" style={{ width: '100%' }}>
          <thead>
            <tr>
              <th>Candidate</th>
              <th>Certainty</th>
              <th>Flags</th>
              <th>Name</th>
              <th>Email</th>
              <th>IP</th>
              <th>Released</th>
            </tr>
          </thead>
          <tbody>
            {projection.rows.map((row) => (
              <tr key={row.candidateId}>
                <td>{row.candidateId}</td>
                <td>
                  <Badge tone={TIER_TONE[row.certaintyTier]}>{row.certaintyTier.replace(/_/g, ' ')}</Badge>
                </td>
                <td>{row.certaintyFlags.join(', ') || '—'}</td>
                <td>{row.displayName ?? <em>redacted</em>}</td>
                <td>{row.email ?? <em>redacted</em>}</td>
                <td>{row.ipAddress ?? <em>redacted</em>}</td>
                <td>{row.resultsReleased ? 'yes' : 'no'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className="section-card">
        <div className="section-heading">
          <div>
            <div className="eyebrow">LIVE CLASS CONSOLE</div>
            <h2>Invites, roster and phased release</h2>
            <p>Talks to the real class routes; nothing is simulated when a session is available.</p>
          </div>
        </div>
        <div style={{ display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))' }}>
          <Field label="Class ID">
            <input value={classId} onChange={(event) => setClassId(event.target.value)} />
          </Field>
          <Field label="Identity mode">
            <select value={mode} onChange={(event) => setMode(event.target.value as IdentityMode)}>
              <option value="anonymous_code">anonymous_code</option>
              <option value="institutional_email">institutional_email</option>
              <option value="adaptive_hybrid">adaptive_hybrid</option>
            </select>
          </Field>
          <Field label="Allowed domains" hint="Comma separated; ignored for anonymous codes.">
            <input value={domains} onChange={(event) => setDomains(event.target.value)} />
          </Field>
          <label style={{ display: 'flex', gap: 6, alignItems: 'center', alignSelf: 'end' }}>
            <input type="checkbox" checked={blindGrading} onChange={(event) => setBlindGrading(event.target.checked)} />
            Blind grading
          </label>
          <Field label="Codes to mint" hint="1-50 single-use codes; exported once.">
            <input
              type="number"
              min={1}
              max={50}
              value={batchCount}
              onChange={(event) => setBatchCount(Math.min(50, Math.max(1, Math.round(Number(event.target.value) || 1))))}
            />
          </Field>
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 12 }}>
          <Button onClick={createInvite} disabled={busy}>
            Create invite{batchCount > 1 ? ` batch (${batchCount})` : ''}
          </Button>
          <Button variant="secondary" onClick={downloadSlips} disabled={busy || exporting || mintedCodes.length === 0}>
            {exporting ? 'Rendering…' : 'Download slips (PDF)'}
          </Button>
          <Button variant="secondary" onClick={downloadCsv} disabled={busy || mintedCodes.length === 0}>
            Export codes (CSV)
          </Button>
          <Button variant="secondary" onClick={loadInvites} disabled={busy}>
            Load invites
          </Button>
          <Button variant="secondary" onClick={loadRoster} disabled={busy}>
            Load roster
          </Button>
          <Button variant="secondary" onClick={() => releaseResults(false)} disabled={busy || !roster}>
            Release results…
          </Button>
        </div>

        {joinCode && (
          <p className="inline-note">
            Join code (shown once): <strong style={{ letterSpacing: '0.08em' }}>{joinCode}</strong>
          </p>
        )}
        {mintedCodes.length > 0 && (
          <p className="inline-note" role="status">
            {mintedCodes.length} code(s) held in memory for this session only:{' '}
            <strong style={{ letterSpacing: '0.06em' }}>
              {mintedCodes
                .slice(0, 4)
                .map((entry) => entry.code)
                .join('  ')}
              {mintedCodes.length > 4 ? '  …' : ''}
            </strong>
          </p>
        )}
        {notice && <p className="inline-note">{notice}</p>}
        {error && <p className="inline-note is-warn">{error}</p>}

        {releasePreview && (
          <Dialog open onClose={() => setReleasePreview(null)} title="Confirm bulk release" size="md">
              <p>
                <strong>{releasePreview.toRelease}</strong> paper(s) are eligible and{' '}
                <strong>{releasePreview.withheld}</strong> stay withheld. Withheld papers keep{' '}
                <code>published: false</code> and are never shown to students.
              </p>
              {(releasePreview.warnings || []).length > 0 && (
                <>
                  <strong>Certainty warnings</strong>
                  <ul>
                    {(releasePreview.warnings || []).map((warning: any) => (
                      <li key={warning.candidateId}>
                        {warning.candidateId}: {warning.tier} · {(warning.flags || []).join(', ') || 'no flags'}
                      </li>
                    ))}
                  </ul>
                </>
              )}
              {Object.values(withheld).some(Boolean) && (
                <>
                  <strong>Deliberately withheld</strong>
                  <ul>
                    {Object.entries(withheld)
                      .filter(([, value]) => value)
                      .map(([candidateId]) => (
                        <li key={candidateId}>{candidateId}</li>
                      ))}
                  </ul>
                </>
              )}
              <div className="modal-actions">
                <Button variant="secondary" onClick={() => setReleasePreview(null)} disabled={busy}>
                  Cancel
                </Button>
                <Button onClick={() => releaseResults(true)} disabled={busy}>
                  {busy ? 'Releasing…' : 'Confirm release'}
                </Button>
              </div>
          </Dialog>
        )}

        {invites.length > 0 && (
          <table className="data-table" style={{ width: '100%', marginTop: 12 }}>
            <thead>
              <tr>
                <th>Class</th>
                <th>Mode</th>
                <th>Uses</th>
                <th>Blind</th>
                <th>Expires</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {invites.map((invite) => (
                <tr key={invite.id}>
                  <td>{invite.classId}</td>
                  <td>{invite.identityMode}</td>
                  <td>
                    {invite.usesCount} / {invite.maxUses}
                  </td>
                  <td>{invite.blindGrading ? 'yes' : 'no'}</td>
                  <td>{new Date(invite.expiresAtMs).toLocaleDateString()}</td>
                  <td>
                    {invite.revokedAtMs ? (
                      <Badge tone="warning">revoked</Badge>
                    ) : (
                      <Button variant="secondary" onClick={() => revoke(invite.id)} disabled={busy}>
                        Revoke
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

        {roster && (
          <div style={{ marginTop: 16 }}>
            <p>
              <Badge tone={roster.blind ? 'warning' : 'success'}>{roster.blind ? 'blind' : 'identified'}</Badge>{' '}
              {roster.certainty.flagged} flagged submission(s)
            </p>
            <table className="data-table" style={{ width: '100%' }}>
              <thead>
                <tr>
                  <th>Candidate</th>
                  <th>Certainty</th>
                  <th>Flags</th>
                  <th>Name</th>
                  <th>Email</th>
                  <th>Withhold</th>
                </tr>
              </thead>
              <tbody>
                {roster.roster.map((row) => (
                  <tr key={row.candidateId}>
                    <td>{row.candidateId}</td>
                    <td>
                      <Badge tone={TIER_TONE[row.certaintyTier]}>{row.certaintyTier.replace(/_/g, ' ')}</Badge>
                    </td>
                    <td>{row.certaintyFlags.join(', ') || '—'}</td>
                    <td>{row.displayName ?? <em>redacted</em>}</td>
                    <td>{row.email ?? <em>redacted</em>}</td>
                    <td>
                      <input
                        type="checkbox"
                        checked={Boolean(withheld[row.candidateId])}
                        onChange={(event) =>
                          setWithheld((current) => ({ ...current, [row.candidateId]: event.target.checked }))
                        }
                        aria-label={`Withhold ${row.candidateId}`}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
