import React, { useMemo, useState } from 'react';
import { Copy, KeyRound, LockKeyhole, ShieldCheck, UnlockKeyhole } from 'lucide-react';
import { Button, Field, Notice } from './UI';
import { Sheet } from './ui/pt-ui';
import {
  DEFAULT_EXPORT_POLICY,
  applyExportPolicy,
  canRequestExportAccess,
  estimateExportPasswordStrength,
  generateExportPassword,
  loadLockedExportState,
  lockExport,
  lockedExportMessage,
  queueAccessRequest,
  saveLockedEnvelope,
  unlockExport,
  createExportAccessRequest,
  type ExportPolicy,
  type ExportableQuestion,
  type ExportableTest,
  type LockedExportState,
} from '../lib/security/lockedExport';
import { submitExportAccessRequest } from '../lib/exportAccessClient';

const POLICY_FIELDS: Array<{ key: keyof ExportPolicy; label: string; hint: string }> = [
  { key: 'includeQuestions', label: 'Questions', hint: 'The stems students read' },
  { key: 'includeOptions', label: 'Answer choices', hint: 'Multiple-choice options' },
  { key: 'includeStimuli', label: 'Reading material', hint: 'Sources, passages and stimuli' },
  { key: 'includeMedia', label: 'Images', hint: 'Any attached figures' },
  { key: 'includeAnswerKey', label: 'Answers', hint: 'Answer key and explanation' },
  { key: 'includeRubrics', label: 'Rubric', hint: 'Mark-by-mark criteria' },
  { key: 'includeMarkscheme', label: 'Marking guide', hint: 'The full markscheme' },
  { key: 'includeTeacherNotes', label: 'Teacher notes', hint: 'Private notes' },
  { key: 'includeSettings', label: 'Settings', hint: 'Paper settings' },
  { key: 'includeMetadata', label: 'Details', hint: 'Term, class and other details' },
];

export interface LockedExportDialogProps {
  testId: string;
  title: string;
  subject?: string;
  board?: string;
  grade?: string;
  durationMinutes?: number;
  instructions?: string;
  questions: ExportableQuestion[];
  markscheme?: string;
  teacherNotes?: string;
  settings?: Record<string, unknown>;
  metadata?: Record<string, unknown>;
}

export function LockedExportDialog(props: LockedExportDialogProps) {
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<LockedExportState>(() => loadLockedExportState());
  const envelope = state.envelopes[props.testId] || null;
  const [policy, setPolicy] = useState<ExportPolicy>(envelope?.policy || DEFAULT_EXPORT_POLICY);
  const [password, setPassword] = useState('');
  const [hint, setHint] = useState(envelope?.hint || '');
  const [unlockPassword, setUnlockPassword] = useState('');
  const [unlockedText, setUnlockedText] = useState('');
  const [requesterName, setRequesterName] = useState('Teacher');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'info' | 'success' | 'warning' | 'danger'; text: string } | null>(null);

  const test = useMemo<ExportableTest>(
    () => ({
      id: props.testId,
      title: props.title,
      subject: props.subject,
      board: props.board,
      grade: props.grade,
      durationMinutes: props.durationMinutes,
      instructions: props.instructions,
      questions: props.questions,
      markscheme: props.markscheme,
      teacherNotes: props.teacherNotes,
      settings: props.settings,
      metadata: props.metadata,
    }),
    [props],
  );
  const projected = useMemo(() => applyExportPolicy(test, policy), [test, policy]);
  const strength = estimateExportPasswordStrength(password);

  const toast = (tone: 'info' | 'success' | 'warning' | 'danger', text: string) => setNotice({ tone, text });

  const lock = async () => {
    setBusy(true);
    try {
      const nextEnvelope = await lockExport(projected, { password, hint, policy, label: props.title });
      const saved = saveLockedEnvelope(state, props.testId, nextEnvelope);
      setState(saved.state);
      setPassword('');
      setUnlockedText('');
      toast(
        saved.ok ? 'success' : 'warning',
        saved.ok
          ? 'Locked. Keep the password somewhere safe; Papertrail cannot read it back.'
          : 'Locked in memory, but this browser could not save it. Copy the locked file before closing.',
      );
    } catch (error) {
      toast('warning', error instanceof Error ? error.message : 'Could not lock this export.');
    } finally {
      setBusy(false);
    }
  };

  const unlock = async () => {
    if (!envelope) return;
    setBusy(true);
    const result = await unlockExport(envelope, unlockPassword);
    setBusy(false);
    if (!result.ok) {
      toast('warning', lockedExportMessage('wrong-password'));
      return;
    }
    setUnlockedText(JSON.stringify(result.data, null, 2));
    toast('success', 'Unlocked for this session. Nothing was saved in plain text.');
  };

  const copy = async (text: string, what: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast('success', `${what} copied.`);
    } catch {
      toast('warning', `Could not copy ${what.toLowerCase()} automatically. Select it and copy manually.`);
    }
  };

  const requestHelp = async () => {
    setBusy(true);
    const gate = canRequestExportAccess(state.requests, { testId: props.testId });
    if (!gate.allowed) {
      setBusy(false);
      toast('info', gate.message);
      return;
    }
    const local = createExportAccessRequest({
      testId: props.testId,
      testTitle: props.title,
      requester: requesterName,
      reason,
    });
    const queued = queueAccessRequest(state, local);
    setState(queued.state);
    const result = await submitExportAccessRequest({
      testId: props.testId,
      testTitle: props.title,
      requesterName,
      reason,
    });
    setBusy(false);
    toast(
      result.ok ? 'success' : 'warning',
      result.ok
        ? 'Request sent. An administrator will review it; your password is never stored on the server.'
        : result.error || 'The request is saved on this device and will be sent when the server is reachable.',
    );
  };

  return (
    <>
      <Button type="button" variant="secondary" onClick={() => setOpen(true)}>
        <LockKeyhole size={14} /> Locked export
        {envelope && <span className="pt-tab-count">locked</span>}
      </Button>
      <Sheet open={open} onClose={() => setOpen(false)} title="Locked export & access help">
        {notice && (
          <Notice tone={notice.tone} onClose={() => setNotice(null)}>
            {notice.text}
          </Notice>
        )}

        <div className="locked-export-grid">
          <section>
            <h3>
              <LockKeyhole size={15} /> {envelope ? 'This test is locked' : 'Lock this test'}
            </h3>
            <p className="muted small-note">
              The selected parts are encrypted in your browser. The password is never sent to or stored by Papertrail.
            </p>
            <div className="locked-export-policy">
              {POLICY_FIELDS.map((field) => (
                <label key={field.key}>
                  <input
                    type="checkbox"
                    checked={policy[field.key]}
                    onChange={(event) => setPolicy((current) => ({ ...current, [field.key]: event.target.checked }))}
                  />
                  <span>
                    {field.label}
                    <small>{field.hint}</small>
                  </span>
                </label>
              ))}
            </div>

            <Field label="Export password" hint={`${strength.label}${strength.bits ? ` · about ${strength.bits} bits` : ''}`}>
              <div className="locked-export-password-row">
                <input
                  type="password"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  autoComplete="new-password"
                  placeholder="At least 8 characters"
                  minLength={8}
                />
                <Button type="button" variant="quiet" onClick={() => setPassword(generateExportPassword())}>
                  <KeyRound size={14} /> Generate
                </Button>
              </div>
            </Field>
            {password && (
              <p className="locked-export-generated">
                <code>{password}</code>
                <button type="button" className="text-button" onClick={() => void copy(password, 'Password')}>
                  <Copy size={12} /> Copy
                </button>
              </p>
            )}

            <Field label="Hint (optional)" hint="Never write the password itself here.">
              <input value={hint} onChange={(event) => setHint(event.target.value)} maxLength={120} placeholder="e.g. The one from the staff meeting" />
            </Field>

            <div className="locked-export-actions">
              <Button type="button" onClick={() => void lock()} disabled={busy || password.length < 8}>
                <LockKeyhole size={14} /> {envelope ? 'Replace locked export' : 'Lock export'}
              </Button>
              {envelope && (
                <Button type="button" variant="secondary" onClick={() => void copy(JSON.stringify(envelope), 'Locked file')}>
                  <Copy size={14} /> Copy locked file
                </Button>
              )}
            </div>
            <p className="muted small-note">
              Allowed in this export: {POLICY_FIELDS.filter((field) => policy[field.key]).map((field) => field.label).join(', ') || 'nothing'}
            </p>
          </section>

          <section>
            <h3>
              <UnlockKeyhole size={15} /> Open a locked export
            </h3>
            {envelope ? (
              <>
                <Field label="Password" hint={envelope.hint ? `Hint: ${envelope.hint}` : 'Ask the person who locked it.'}>
                  <input
                    type="password"
                    value={unlockPassword}
                    onChange={(event) => setUnlockPassword(event.target.value)}
                    autoComplete="off"
                  />
                </Field>
                <div className="locked-export-actions">
                  <Button type="button" onClick={() => void unlock()} disabled={busy || !unlockPassword}>
                    <UnlockKeyhole size={14} /> Unlock for this session
                  </Button>
                  {unlockedText && (
                    <Button type="button" variant="secondary" onClick={() => void copy(unlockedText, 'Export contents')}>
                      <Copy size={14} /> Copy contents
                    </Button>
                  )}
                </div>
                {unlockedText && <pre className="locked-export-preview">{unlockedText.slice(0, 4000)}</pre>}
              </>
            ) : (
              <p className="simple-empty">Nothing is locked on this device for this test yet.</p>
            )}

            <h3>
              <ShieldCheck size={15} /> Lost the password?
            </h3>
            <p className="muted small-note">
              Ask an administrator for a replacement. The request contains no password, only the test and your reason.
            </p>
            <Field label="Your name">
              <input value={requesterName} onChange={(event) => setRequesterName(event.target.value)} maxLength={80} />
            </Field>
            <Field label="What happened?">
              <input
                value={reason}
                onChange={(event) => setReason(event.target.value)}
                maxLength={400}
                placeholder="e.g. I changed devices and no longer have the password."
              />
            </Field>
            <Button type="button" variant="secondary" onClick={() => void requestHelp()} disabled={busy}>
              Send a request to an administrator
            </Button>
          </section>
        </div>
      </Sheet>
    </>
  );
}
