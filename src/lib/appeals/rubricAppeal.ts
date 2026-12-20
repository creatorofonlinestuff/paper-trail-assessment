/**
 * Rubric Re-Evaluation (mark appeal) engine.
 *
 * Pure policy for the student appeal studio and the teacher moderation queue:
 * band thresholds, evidence validation, polite letter composition, the
 * admin-final decision rule, and a Merkle-sealed decision trail.
 */

import {
  AUDIT_GENESIS_HASH,
  auditEntryHash,
  auditMerkleRoot,
  type AuditLedgerEntry,
} from '../auditLedger.ts';

export interface RubricBand {
  label: string;
  minMarks: number;
  maxMarks: number;
  descriptor?: string;
}

export interface RubricCriterionSnapshot {
  criterionId: string;
  name: string;
  awarded: number;
  maxMarks: number;
  bands: RubricBand[];
  feedback?: string;
}

export type AppealEvidenceKind = 'quote' | 'timestamp' | 'rubric_descriptor' | 'working';

export interface AppealEvidence {
  kind: AppealEvidenceKind;
  quote?: string;
  timestampSeconds?: number;
  note?: string;
}

export interface RubricAppealDraft {
  attemptId: string;
  assessmentId: string;
  assessmentTitle?: string;
  questionId: string;
  questionLabel: string;
  questionPrompt?: string;
  criterionId: string;
  criterionName: string;
  awarded: number;
  maxMarks: number;
  claimedBandLabel: string;
  claimedBandMinMarks?: number;
  evidence: AppealEvidence[];
  studentStatement: string;
  studentId: string;
  studentName: string;
}

export type AppealStatus = 'submitted' | 'in_review' | 'accepted' | 'adjusted' | 'explained' | 'declined';

export type AppealDecisionOutcome = 'accepted' | 'adjusted' | 'explained' | 'declined' | 'uphold';

export interface AppealDecision {
  outcome: AppealDecisionOutcome;
  adjustedMarks?: number;
  explanation: string;
  decidedBy: string;
  decidedByRole: 'teacher' | 'admin';
  decidedAtMs: number;
  /** An administrator's decision is final; teachers cannot supersede it. */
  adminFinal?: boolean;
  merkleHash?: string;
}

export interface AppealEvent {
  atMs: number;
  actor: string;
  actorRole: 'student' | 'teacher' | 'admin' | 'system';
  action: string;
  note?: string;
}

export interface RubricAppealRequest extends RubricAppealDraft {
  id: string;
  status: AppealStatus;
  createdAtMs: number;
  updatedAtMs: number;
  decision?: AppealDecision;
  history: AppealEvent[];
  ledgerHash?: string;
}

export interface AppealValidation {
  ok: boolean;
  errors: string[];
  warnings: string[];
  awardedBand: RubricBand | null;
  claimedBand: RubricBand | null;
  marksToClaimedBand: number;
}

const KNOWN_COMMAND_TERMS = [
  'state',
  'define',
  'describe',
  'explain',
  'calculate',
  'determine',
  'compare',
  'contrast',
  'analyse',
  'analyze',
  'evaluate',
  'justify',
  'discuss',
  'suggest',
  'deduce',
  'derive',
  'outline',
  'identify',
];

export function commandTermOf(text?: string): string {
  const lower = String(text || '').toLowerCase();
  for (const term of KNOWN_COMMAND_TERMS) {
    if (new RegExp(`\\b${term}\\b`).test(lower)) return term;
  }
  return 'respond';
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** Sorts bands and guarantees a gapless partition of 0..maxMarks. */
export function normalizeBands(bands: RubricBand[], maxMarks: number): RubricBand[] {
  const max = Math.max(0, Number(maxMarks) || 0);
  const cleaned = bands
    .map((band) => ({
      label: String(band.label || '').trim() || 'Band',
      minMarks: clamp(Number(band.minMarks) || 0, 0, max),
      maxMarks: clamp(Number(band.maxMarks) || 0, 0, max),
      descriptor: band.descriptor,
    }))
    .filter((band) => band.maxMarks > band.minMarks)
    .sort((left, right) => left.minMarks - right.minMarks);
  if (!cleaned.length) return [];
  const out: RubricBand[] = [];
  for (let index = 0; index < cleaned.length; index++) {
    const band = cleaned[index];
    const next = cleaned[index + 1];
    out.push({
      ...band,
      minMarks: index === 0 ? 0 : band.minMarks,
      maxMarks: next ? Math.min(band.maxMarks, next.minMarks) : max,
    });
  }
  return out.filter((band) => band.maxMarks >= band.minMarks);
}

/** Inclusive upper bound: a mark equal to a band ceiling stays in that band. */
export function bandForMarks(marks: number, bands: RubricBand[]): RubricBand | null {
  const value = Number(marks);
  if (!Number.isFinite(value)) return null;
  for (const band of bands) {
    if (value >= band.minMarks && value <= band.maxMarks) return band;
  }
  return bands.length && value > bands[bands.length - 1].maxMarks ? bands[bands.length - 1] : null;
}

export function bandThresholdSummary(bands: RubricBand[], maxMarks: number): string[] {
  const max = Math.max(1, Number(maxMarks) || 1);
  return bands.map(
    (band) =>
      `${band.label}: ${band.minMarks}–${band.maxMarks}/${maxMarks} marks (${Math.round((band.minMarks / max) * 100)}–${Math.round(
        (band.maxMarks / max) * 100,
      )}%)`,
  );
}

export function summarizeCriterionGap(criterion: RubricCriterionSnapshot) {
  const bands = normalizeBands(criterion.bands, criterion.maxMarks);
  const awardedBand = bandForMarks(criterion.awarded, bands);
  const nextBand = bands.find((band) => band.minMarks > criterion.awarded) || null;
  return {
    criterionId: criterion.criterionId,
    name: criterion.name,
    awarded: criterion.awarded,
    maxMarks: criterion.maxMarks,
    percent: criterion.maxMarks > 0 ? Math.round((criterion.awarded / criterion.maxMarks) * 100) : 0,
    awardedBand,
    nextBand,
    marksToNextBand: nextBand ? Math.max(0, nextBand.minMarks - criterion.awarded) : 0,
    gapNote: nextBand
      ? `${Math.max(0, nextBand.minMarks - criterion.awarded)} more mark(s) would reach ${nextBand.label}.`
      : 'Already in the top band.',
  };
}

export function validateAppealDraft(draft: Partial<RubricAppealDraft>, criterion?: RubricCriterionSnapshot): AppealValidation {
  const errors: string[] = [];
  const warnings: string[] = [];
  const required: Array<keyof RubricAppealDraft> = [
    'attemptId',
    'questionId',
    'criterionId',
    'studentId',
    'claimedBandLabel',
  ];
  for (const key of required) {
    if (!String(draft[key] || '').trim()) errors.push(`Missing ${key}.`);
  }

  const statement = String(draft.studentStatement || '').trim();
  if (statement.length < 40) errors.push('Write at least 40 characters so the teacher can understand your reasoning.');
  if (statement.length > 1200) errors.push('Keep the request under 1200 characters. Put long evidence in the evidence fields.');

  const evidence = Array.isArray(draft.evidence) ? draft.evidence : [];
  const usable = evidence.filter(
    (item) =>
      (item.kind === 'quote' && String(item.quote || '').trim().length >= 8) ||
      (item.kind === 'timestamp' && Number.isFinite(Number(item.timestampSeconds))) ||
      (item.kind === 'rubric_descriptor' && String(item.note || item.quote || '').trim().length >= 8) ||
      (item.kind === 'working' && String(item.quote || item.note || '').trim().length >= 8),
  );
  if (!usable.length) errors.push('Attach at least one piece of evidence: a quote, a timestamp, or a rubric descriptor.');

  let awardedBand: RubricBand | null = null;
  let claimedBand: RubricBand | null = null;
  if (criterion) {
    const bands = normalizeBands(criterion.bands, criterion.maxMarks);
    awardedBand = bandForMarks(criterion.awarded, bands);
    claimedBand = bands.find((band) => band.label === draft.claimedBandLabel) || null;
    if (!claimedBand) errors.push('Choose a band that exists on this criterion.');
    else if (claimedBand.maxMarks < criterion.awarded) {
      errors.push('The requested band is below your current marks. Appeals can only ask for a re-read upward.');
    } else if (claimedBand.minMarks <= criterion.awarded) {
      warnings.push('You are already inside the requested band; the appeal should focus on the descriptor, not the number.');
    }
  }

  const toneFlags = detectToneFlags(statement);
  if (toneFlags.some((flag) => flag.id === 'demand' || flag.id === 'blame')) {
    warnings.push('The statement includes blaming or demanding wording. The studio can soften it before sending.');
  }
  if (toneFlags.some((flag) => flag.id === 'caps')) {
    warnings.push('All-caps text reads as shouting. Consider the polite rewrite.');
  }

  return {
    ok: errors.length === 0,
    errors,
    warnings,
    awardedBand,
    claimedBand,
    marksToClaimedBand: claimedBand && criterion ? Math.max(0, claimedBand.minMarks - criterion.awarded) : 0,
  };
}

export interface ToneFlag {
  id: 'demand' | 'blame' | 'sarcasm' | 'caps' | 'threat';
  match: string;
  suggestion: string;
}

const TONE_RULES: Array<{ id: ToneFlag['id']; pattern: RegExp; suggestion: string }> = [
  { id: 'demand', pattern: /\b(give me|i demand|you must|you have to|immediately)\b/i, suggestion: 'Ask, don\'t demand: "could you re-read…"' },
  { id: 'blame', pattern: /\b(unfair|incompetent|you clearly|you obviously|you failed|lazy)\b/i, suggestion: 'Describe the rubric gap instead of the person.' },
  { id: 'sarcasm', pattern: /(\?{2,}|!\?|\bthanks a lot\b|\bwow\b)/i, suggestion: 'Drop sarcasm; keep the evidence.' },
  { id: 'threat', pattern: /\b(report you|parents will|lawyer|sue|consequences)\b/i, suggestion: 'Remove threats; they do not change the rubric.' },
  { id: 'caps', pattern: /\b(?:[A-Z]{2,}\s+){1,}[A-Z]{2,}\b|\b[A-Z]{6,}\b/, suggestion: 'Lowercase the shouting words.' },
];

export function detectToneFlags(text: string): ToneFlag[] {
  const value = String(text || '');
  const flags: ToneFlag[] = [];
  for (const rule of TONE_RULES) {
    const match = value.match(rule.pattern);
    if (match) flags.push({ id: rule.id, match: match[0], suggestion: rule.suggestion });
  }
  const letters = value.replace(/[^A-Za-z]/g, '');
  const upper = letters.replace(/[^A-Z]/g, '');
  if (!flags.some((flag) => flag.id === 'caps') && letters.length >= 8 && upper.length / letters.length > 0.5) {
    flags.push({
      id: 'caps',
      match: `${Math.round((upper.length / letters.length) * 100)}% capitals`,
      suggestion: 'Lowercase the shouting words.',
    });
  }
  return flags;
}

/** Deterministic, conservative rewrite that keeps the student's evidence. */
export function polishStudentStatement(text: string): string {
  let value = String(text || '').replace(/\s+/g, ' ').trim();
  const replacements: Array<[RegExp, string]> = [
    [/\byou gave me\b/gi, 'I was awarded'],
    [/\bi demand\b/gi, 'I would like to ask for'],
    [/\bgive me\b/gi, 'could you consider'],
    [/\bunfair\b/gi, 'difficult to reconcile with the rubric'],
    [/\byou clearly\b/gi, 'I believe'],
    [/\byou obviously\b/gi, 'I understand'],
    [/\bthanks a lot\b/gi, 'thank you for reading this'],
    [/!+/g, '.'],
    [/\?{2,}/g, '?'],
  ];
  for (const [pattern, replacement] of replacements) value = value.replace(pattern, replacement);
  const letters = value.replace(/[^A-Za-z]/g, '');
  const upper = letters.replace(/[^A-Z]/g, '');
  if (letters.length > 20 && upper.length / letters.length > 0.4) {
    value = value.toLowerCase().replace(/(^|[.!?]\s+)([a-z])/g, (_all, lead: string, first: string) => lead + first.toUpperCase());
  }
  return value.slice(0, 1200);
}

export interface AppealLetterContext {
  assessmentTitle?: string;
  teacherName?: string;
  submittedAt?: string;
}

/** Structured, polite, evidence-first letter ready to route to the queue. */
export function composeAppealLetter(draft: RubricAppealDraft, criterion?: RubricCriterionSnapshot, context: AppealLetterContext = {}): string {
  const bands = criterion ? normalizeBands(criterion.bands, criterion.maxMarks) : [];
  const awardedBand = criterion ? bandForMarks(criterion.awarded, bands) : null;
  const claimedBand = bands.find((band) => band.label === draft.claimedBandLabel) || null;
  const evidenceLines = (draft.evidence || [])
    .map((item, index) => {
      if (item.kind === 'quote' && item.quote) return `${index + 1}. Quote: "${item.quote.trim().slice(0, 260)}"`;
      if (item.kind === 'timestamp') return `${index + 1}. Timestamp: ${Math.max(0, Math.round(Number(item.timestampSeconds || 0)))}s in my response`;
      if (item.kind === 'rubric_descriptor') return `${index + 1}. Rubric descriptor: ${String(item.note || item.quote || '').trim().slice(0, 240)}`;
      return `${index + 1}. Working shown: ${String(item.quote || item.note || '').trim().slice(0, 240)}`;
    })
    .join('\n');

  return [
    `Rubric Re-Evaluation Request`,
    ``,
    `Assessment: ${context.assessmentTitle || draft.assessmentTitle || 'Assessment'}`,
    `Question: ${draft.questionLabel || draft.questionId}`,
    `Criterion: ${draft.criterionName || draft.criterionId}`,
    `Current marks: ${draft.awarded}/${draft.maxMarks}${awardedBand ? ` (${awardedBand.label})` : ''}`,
    `Requested band: ${draft.claimedBandLabel}${claimedBand ? ` (${claimedBand.minMarks}–${claimedBand.maxMarks} marks)` : ''}`,
    draft.questionPrompt ? `Question prompt: ${draft.questionPrompt.slice(0, 220)}` : '',
    ``,
    `My understanding of the gap:`,
    polishStudentStatement(draft.studentStatement),
    ``,
    `Evidence I am pointing to:`,
    evidenceLines || '1. (No evidence attached)',
    ``,
    claimedBand?.descriptor
      ? `Rubric band I believe applies: "${claimedBand.descriptor.slice(0, 320)}"`
      : `Rubric band I believe applies: ${draft.claimedBandLabel}.`,
    ``,
    `Request: Could this criterion be re-read against ${draft.claimedBandLabel}? I am asking for a re-read, not a guaranteed change. Thank you for your time.`,
    context.teacherName ? `Thank you, ${context.teacherName}.` : '',
    `— ${draft.studentName || 'Student'}`,
  ]
    .filter((line) => line !== '')
    .join('\n');
}

let appealCounter = 0;

export function createAppealRequest(
  draft: RubricAppealDraft,
  options: { id?: string; nowMs?: number; criterion?: RubricCriterionSnapshot } = {},
): { ok: boolean; request?: RubricAppealRequest; errors: string[]; warnings: string[] } {
  const validation = validateAppealDraft(draft, options.criterion);
  if (!validation.ok) return { ok: false, errors: validation.errors, warnings: validation.warnings };
  const now = options.nowMs ?? Date.now();
  appealCounter = (appealCounter + 1) % 1_000_000;
  const id = options.id || `appeal_${now.toString(36)}_${appealCounter.toString(36)}`;
  const request: RubricAppealRequest = {
    ...draft,
    id,
    status: 'submitted',
    createdAtMs: now,
    updatedAtMs: now,
    history: [
      {
        atMs: now,
        actor: draft.studentName || 'Student',
        actorRole: 'student',
        action: 'appeal_submitted',
        note: `${draft.evidence.length} evidence item(s) · requested ${draft.claimedBandLabel}`,
      },
    ],
  };
  return { ok: true, request, errors: [], warnings: validation.warnings };
}

export interface ModerationActor {
  uid?: string;
  name: string;
  role: 'teacher' | 'admin';
}

export function applyModerationDecision(
  request: RubricAppealRequest,
  decision: Omit<AppealDecision, 'decidedAtMs' | 'adminFinal' | 'merkleHash'>,
  actor: ModerationActor,
  nowMs = Date.now(),
): { ok: boolean; request?: RubricAppealRequest; error?: string } {
  if (!request?.id) return { ok: false, error: 'Unknown appeal.' };
  const previous = request.decision;
  if (previous?.adminFinal && actor.role !== 'admin') {
    return { ok: false, error: 'An administrator decided this appeal. A teacher cannot supersede that decision.' };
  }
  if (decision.decidedByRole !== actor.role) {
    return { ok: false, error: 'Actor role does not match the decision.' };
  }
  const maxMarks = Math.max(0, Number(request.maxMarks) || 0);
  let adjustedMarks = decision.adjustedMarks;
  if (decision.outcome === 'accepted') {
    adjustedMarks = adjustedMarks ?? Math.max(Number(request.awarded) || 0, Number(request.claimedBandMinMarks) || maxMarks);
  }
  if (decision.outcome === 'adjusted') {
    if (!Number.isFinite(Number(adjustedMarks))) return { ok: false, error: 'An adjusted decision needs a mark.' };
    adjustedMarks = clamp(Number(adjustedMarks), 0, maxMarks);
    if (adjustedMarks === Number(request.awarded)) {
      return { ok: false, error: 'Adjusted marks must differ from the current marks; use "uphold" or "explain" instead.' };
    }
  }
  if ((decision.outcome === 'explained' || decision.outcome === 'declined' || decision.outcome === 'uphold') && adjustedMarks != null) {
    return { ok: false, error: 'Only accepted or adjusted decisions can change marks.' };
  }
  if (!String(decision.explanation || '').trim()) {
    return { ok: false, error: 'Add a short explanation for the student.' };
  }

  const status: AppealStatus =
    decision.outcome === 'accepted'
      ? 'accepted'
      : decision.outcome === 'adjusted'
        ? 'adjusted'
        : decision.outcome === 'explained'
          ? 'explained'
          : decision.outcome === 'declined'
            ? 'declined'
            : 'in_review';

  const sealedDecision: AppealDecision = {
    ...decision,
    adjustedMarks,
    decidedAtMs: nowMs,
    adminFinal: actor.role === 'admin',
  };

  return {
    ok: true,
    request: {
      ...request,
      status,
      updatedAtMs: nowMs,
      decision: sealedDecision,
      history: [
        ...request.history,
        {
          atMs: nowMs,
          actor: actor.name,
          actorRole: actor.role,
          action: `appeal_${decision.outcome}`,
          note: adjustedMarks != null ? `Marks ${request.awarded} → ${adjustedMarks}` : decision.explanation.slice(0, 160),
        },
      ],
    },
  };
}

/** Appends the decision to the Merkle audit ledger and stores its hash. */
export async function sealAppealDecision(
  request: RubricAppealRequest,
  previousHash = AUDIT_GENESIS_HASH,
): Promise<{ request: RubricAppealRequest; ledgerEntry: AuditLedgerEntry; merkleRoot: string } | null> {
  if (!request.decision) return null;
  const ledgerEntry: AuditLedgerEntry = {
    actorUid: request.decision.decidedBy,
    actorRole: request.decision.decidedByRole,
    targetUid: request.studentId,
    action: `rubric_appeal_${request.decision.outcome}`,
    detail: {
      appealId: request.id,
      questionId: request.questionId,
      criterionId: request.criterionId,
      fromMarks: request.awarded,
      toMarks: request.decision.adjustedMarks ?? request.awarded,
    },
    createdAtMs: request.decision.decidedAtMs,
  };
  const entryHash = await auditEntryHash(ledgerEntry, previousHash || AUDIT_GENESIS_HASH);
  const merkleRoot = await auditMerkleRoot([entryHash]);
  return {
    request: {
      ...request,
      ledgerHash: entryHash,
      decision: { ...request.decision, merkleHash: entryHash },
    },
    ledgerEntry: { ...ledgerEntry, prevHash: previousHash, entryHash },
    merkleRoot,
  };
}

export const APPEAL_MESSAGE_PREFIX = '[[PT_APPEAL:v1]]';
export const APPEAL_DECISION_PREFIX = '[[PT_APPEAL_DECISION:v1]]';

export function encodeAppealMessage(request: RubricAppealRequest): string {
  return (
    APPEAL_MESSAGE_PREFIX +
    JSON.stringify({
      id: request.id,
      attemptId: request.attemptId,
      assessmentId: request.assessmentId,
      assessmentTitle: request.assessmentTitle,
      questionId: request.questionId,
      questionLabel: request.questionLabel,
      questionPrompt: request.questionPrompt,
      criterionId: request.criterionId,
      criterionName: request.criterionName,
      awarded: request.awarded,
      maxMarks: request.maxMarks,
      claimedBandLabel: request.claimedBandLabel,
      claimedBandMinMarks: request.claimedBandMinMarks,
      evidence: request.evidence,
      studentStatement: request.studentStatement,
      studentId: request.studentId,
      studentName: request.studentName,
      status: request.status,
      createdAtMs: request.createdAtMs,
      updatedAtMs: request.updatedAtMs,
      history: request.history,
    })
  );
}

export function encodeAppealDecisionMessage(request: RubricAppealRequest): string {
  return (
    APPEAL_DECISION_PREFIX +
    JSON.stringify({
      appealId: request.id,
      status: request.status,
      decision: request.decision,
      updatedAtMs: request.updatedAtMs,
      history: request.history.slice(-1),
    })
  );
}

export interface AppealMessageLike {
  id?: string;
  content: string;
  sender_name?: string;
  sender_role?: string;
  created_at?: string;
}

export function parseAppealMessages(messages: AppealMessageLike[]): RubricAppealRequest[] {
  const byId = new Map<string, RubricAppealRequest>();
  for (const message of messages) {
    const content = String(message.content || '');
    try {
      if (content.startsWith(APPEAL_MESSAGE_PREFIX)) {
        const parsed = JSON.parse(content.slice(APPEAL_MESSAGE_PREFIX.length));
        if (!parsed?.id) continue;
        const existing = byId.get(parsed.id);
        const request: RubricAppealRequest = {
          ...parsed,
          decision: existing?.decision,
          status: existing?.status && existing.status !== 'submitted' ? existing.status : parsed.status || 'submitted',
          history: [...(parsed.history || []), ...(existing?.history?.slice((parsed.history || []).length) || [])],
        };
        byId.set(parsed.id, request);
      } else if (content.startsWith(APPEAL_DECISION_PREFIX)) {
        const parsed = JSON.parse(content.slice(APPEAL_DECISION_PREFIX.length));
        const existing = byId.get(parsed.appealId);
        if (!existing) continue;
        byId.set(parsed.appealId, {
          ...existing,
          status: parsed.status || existing.status,
          decision: parsed.decision || existing.decision,
          updatedAtMs: Number(parsed.updatedAtMs) || existing.updatedAtMs,
          history: [...existing.history, ...(parsed.history || [])],
        });
      }
    } catch {
      // Ignore malformed messages: an appeal never breaks the exam chat.
    }
  }
  return [...byId.values()].sort((left, right) => right.updatedAtMs - left.updatedAtMs);
}

export function summarizeAppealQueue(requests: RubricAppealRequest[]) {
  const pending = requests.filter((request) => request.status === 'submitted');
  const inReview = requests.filter((request) => request.status === 'in_review');
  const decided = requests.filter((request) =>
    ['accepted', 'adjusted', 'explained', 'declined'].includes(request.status),
  );
  const adminFinal = requests.filter((request) => Boolean(request.decision?.adminFinal));
  const waitingMs = pending.map((request) => Math.max(0, Date.now() - request.createdAtMs));
  return {
    total: requests.length,
    pending: pending.length,
    inReview: inReview.length,
    decided: decided.length,
    adminFinal: adminFinal.length,
    averageWaitHours: waitingMs.length
      ? Math.round((waitingMs.reduce((sum, value) => sum + value, 0) / waitingMs.length / 3_600_000) * 10) / 10
      : 0,
    acceptedRate: decided.length
      ? Math.round(
          (decided.filter((request) => request.status === 'accepted' || request.status === 'adjusted').length / decided.length) * 100,
        )
      : 0,
  };
}

/** Deterministic priority score for the teacher queue (higher first). */
export function appealPriority(request: RubricAppealRequest, nowMs = Date.now()): number {
  const ageHours = Math.max(0, nowMs - request.createdAtMs) / 3_600_000;
  const markGap = Math.max(0, Number(request.claimedBandMinMarks || 0) - Number(request.awarded || 0));
  const evidence = Math.min(3, (request.evidence || []).length);
  return Math.round((ageHours * 2 + markGap * 5 + evidence * 3) * 10) / 10;
}

export function sortAppealQueue(requests: RubricAppealRequest[], nowMs = Date.now()): RubricAppealRequest[] {
  return [...requests].sort((left, right) => {
    const leftOpen = ['submitted', 'in_review'].includes(left.status) ? 1 : 0;
    const rightOpen = ['submitted', 'in_review'].includes(right.status) ? 1 : 0;
    if (leftOpen !== rightOpen) return rightOpen - leftOpen;
    return appealPriority(right, nowMs) - appealPriority(left, nowMs);
  });
}
