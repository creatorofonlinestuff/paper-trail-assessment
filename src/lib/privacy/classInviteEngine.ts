/**
 * Class join-code and roster privacy engine.
 *
 * Three identity modes are supported per class (and can be overridden per
 * assessment):
 *
 * - `anonymous_code`   - a high-entropy, human-readable join code, hashed with a
 *                        per-class salt before it touches storage. No PII is
 *                        required to join.
 * - `institutional_email` - a canonical email inside an allowlisted domain must
 *                        be verified before assessment payloads unlock.
 * - `adaptive_hybrid`  - an anonymous code admits the student immediately and
 *                        binds a cryptographic claim token so the email can be
 *                        verified after submission (or a masked alias can keep
 *                        grading blind until results are released).
 *
 * Roster redaction is a data-level projection: disallowed fields are never
 * copied into the output object, so they cannot leak over the wire as empty
 * strings or CSS-hidden markup.
 */

export const JOIN_CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
export const JOIN_CODE_PREFIX = 'PT';
export const JOIN_CODE_GROUPS = 2;
export const JOIN_CODE_GROUP_SIZE = 4;
export const JOIN_CODE_BODY_LENGTH = JOIN_CODE_GROUPS * JOIN_CODE_GROUP_SIZE;
export const JOIN_CODE_ENTROPY_BITS = Math.floor(JOIN_CODE_BODY_LENGTH * Math.log2(JOIN_CODE_ALPHABET.length));
export const JOIN_CODE_SALT_BYTES = 16;
export const MAX_JOIN_CODE_ATTEMPTS = 8;
/** Crockford-excluded symbols: easy to confuse when read off a slip. */
export const JOIN_CODE_AMBIGUOUS_CHARS = ['0', 'O', '1', 'I', 'L'] as const;

export type IdentityMode = 'anonymous_code' | 'institutional_email' | 'adaptive_hybrid';

export type IdentityCertaintyTier =
  | 'VERIFIED_INSTITUTIONAL'
  | 'CLAIM_BOUND_HYBRID'
  | 'UNVERIFIED_ALIAS'
  | 'COLLISION_OR_REPLAY_FLAGGED';

export type CertaintyFlag =
  | 'MULTI_DEVICE_REDEMPTION'
  | 'REPLAY_SUSPECTED'
  | 'EMAIL_DOMAIN_MISMATCH'
  | 'HYBRID_CLAIM_UNVERIFIED'
  | 'JOIN_CODE_REUSED';

export type RosterViewerRole =
  | 'owner'
  | 'admin'
  | 'teacher'
  | 'coordinator'
  | 'parent'
  | 'student'
  | 'anonymous';

export interface ClassIdentityPolicy {
  mode: IdentityMode;
  emailDomains: string[];
  blindGrading: boolean;
  resultsReleased: boolean;
  hybridClaimWindowMinutes: number;
}

export interface RosterMember {
  uid: string;
  displayName?: string;
  email?: string;
  ipAddress?: string;
  deviceFingerprint?: string;
  sessionFingerprint?: string;
  identityMode: IdentityMode;
  joinCodeHash?: string;
  claimTokenHash?: string;
  claimVerifiedAtMs?: number | null;
  emailVerifiedAtMs?: number | null;
  joinedAtMs?: number;
  submittedAtMs?: number | null;
  resultsReleased?: boolean;
  published?: boolean;
  certaintyFlags?: CertaintyFlag[];
}

export interface CertaintyContext {
  nowMs?: number;
  allowedEmailDomains?: string[];
  /** Join code hash -> session/device fingerprints that redeemed it. */
  joinRedemptionsByCode?: Record<string, string[]>;
  hybridClaimWindowMinutes?: number;
  replayDetected?: boolean;
}

export interface CertaintyAssessment {
  tier: IdentityCertaintyTier;
  flags: CertaintyFlag[];
  requiresReview: boolean;
}

export interface RedactionOptions extends CertaintyContext {
  viewerRole: RosterViewerRole;
  blindGrading?: boolean;
  resultsReleased?: boolean;
}

export interface RedactedRosterMember {
  candidateId: string;
  identityMode: IdentityMode;
  certaintyTier: IdentityCertaintyTier;
  certaintyFlags: CertaintyFlag[];
  requiresReview: boolean;
  joinedAtMs?: number;
  submittedAtMs?: number | null;
  resultsReleased: boolean;
  published: boolean;
  uid?: string;
  displayName?: string;
  email?: string;
  ipAddress?: string;
  deviceFingerprint?: string;
  sessionFingerprint?: string;
}

export interface HybridClaim {
  claimTokenHash: string;
  codeHash: string;
  boundEmail: string;
  boundAtMs: number;
  verifiedAtMs: number | null;
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DEFAULT_HYBRID_WINDOW_MINUTES = 60;
const MAX_HYBRID_WINDOW_MINUTES = 60 * 24 * 30;

const VIEWER_POLICY: Record<RosterViewerRole, { identity: boolean; email: boolean; telemetry: boolean }> = {
  owner: { identity: true, email: true, telemetry: true },
  admin: { identity: true, email: true, telemetry: true },
  teacher: { identity: true, email: true, telemetry: false },
  coordinator: { identity: true, email: false, telemetry: false },
  parent: { identity: true, email: false, telemetry: false },
  student: { identity: false, email: false, telemetry: false },
  anonymous: { identity: false, email: false, telemetry: false },
};

/** Strips null bytes and control characters, then bounds the text. */
export function sanitizeInviteText(value: unknown, maxLength = 200): string {
  return String(value ?? '')
    .replace(/\u0000/g, '')
    .replace(/[\u0001-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .trim()
    .slice(0, Math.max(0, maxLength));
}

export function secureRandomBytes(length: number): Uint8Array {
  const bytes = new Uint8Array(Math.max(1, Math.floor(length)));
  crypto.getRandomValues(bytes);
  return bytes;
}

export function bytesToHex(bytes: Uint8Array): string {
  return [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

export function createJoinCodeSalt(randomBytes: (length: number) => Uint8Array = secureRandomBytes): string {
  return bytesToHex(randomBytes(JOIN_CODE_SALT_BYTES));
}

/**
 * Unbiased Crockford-style join code (`PT-XXXX-XXXX`). Rejection sampling
 * keeps every symbol equiprobable; 0/1/I/L/O are never emitted.
 */
export function generateJoinCode(randomBytes: (length: number) => Uint8Array = secureRandomBytes): string {
  const bytes = randomBytes(JOIN_CODE_BODY_LENGTH * 2);
  const chars: string[] = [];
  let cursor = 0;
  while (chars.length < JOIN_CODE_BODY_LENGTH) {
    if (cursor >= bytes.length) throw new Error('Insufficient randomness for a join code.');
    const value = bytes[cursor++];
    const unbiasedCeiling = Math.floor(256 / JOIN_CODE_ALPHABET.length) * JOIN_CODE_ALPHABET.length;
    if (value >= unbiasedCeiling) continue;
    chars.push(JOIN_CODE_ALPHABET[value % JOIN_CODE_ALPHABET.length]);
  }
  return `${JOIN_CODE_PREFIX}-${chars.slice(0, JOIN_CODE_GROUP_SIZE).join('')}-${chars
    .slice(JOIN_CODE_GROUP_SIZE)
    .join('')}`;
}

/** Uppercases, strips separators and re-applies the canonical grouping. */
export function normalizeJoinCode(value: unknown): string {
  const cleaned = String(value ?? '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
  const body = cleaned.startsWith(JOIN_CODE_PREFIX) ? cleaned.slice(JOIN_CODE_PREFIX.length) : cleaned;
  if (!body) return '';
  if (body.length === JOIN_CODE_BODY_LENGTH) {
    return `${JOIN_CODE_PREFIX}-${body.slice(0, JOIN_CODE_GROUP_SIZE)}-${body.slice(JOIN_CODE_GROUP_SIZE)}`;
  }
  return `${JOIN_CODE_PREFIX}-${body}`;
}

export function isWellFormedJoinCode(value: unknown): boolean {
  const normalized = normalizeJoinCode(value);
  const body = normalized.replace(`${JOIN_CODE_PREFIX}-`, '').replace(/-/g, '');
  if (body.length !== JOIN_CODE_BODY_LENGTH) return false;
  return [...body].every((char) => JOIN_CODE_ALPHABET.includes(char));
}

/** Ambiguous symbols the student typed (0/O/1/I/L); rejected before any request. */
export function findAmbiguousJoinCharacters(value: unknown): string[] {
  const seen = new Set<string>();
  for (const char of String(value ?? '').toUpperCase()) {
    if ((JOIN_CODE_AMBIGUOUS_CHARS as readonly string[]).includes(char)) seen.add(char);
  }
  return JOIN_CODE_AMBIGUOUS_CHARS.filter((char) => seen.has(char));
}

/**
 * Live input formatter for the join field: uppercases, drops separators and
 * re-groups as PT-XXXX-XXXX once enough characters exist. Ambiguous symbols are
 * preserved so the UI can point at them instead of silently rewriting them.
 */
export function formatJoinCodeInput(value: unknown, maxBody = JOIN_CODE_BODY_LENGTH): string {
  const cleaned = String(value ?? '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
  const body = (cleaned.startsWith(JOIN_CODE_PREFIX) ? cleaned.slice(JOIN_CODE_PREFIX.length) : cleaned).slice(
    0,
    maxBody,
  );
  if (!body) return '';
  if (body.length <= JOIN_CODE_GROUP_SIZE) return `${JOIN_CODE_PREFIX}-${body}`;
  return `${JOIN_CODE_PREFIX}-${body.slice(0, JOIN_CODE_GROUP_SIZE)}-${body.slice(JOIN_CODE_GROUP_SIZE)}`;
}

/** Constant-time hex digest comparison (length and content). */
export function constantTimeEqualHex(a: unknown, b: unknown): boolean {
  const left = String(a ?? '');
  const right = String(b ?? '');
  const length = Math.max(left.length, right.length);
  let diff = left.length ^ right.length;
  for (let index = 0; index < length; index++) {
    diff |= (left.charCodeAt(index) || 0) ^ (right.charCodeAt(index) || 0);
  }
  return diff === 0;
}

/** Salted SHA-256; the raw code never reaches storage or logs. */
export async function hashJoinCode(code: unknown, salt: string): Promise<string> {
  const material = `papertrail-join:${sanitizeInviteText(salt, 128)}:${normalizeJoinCode(code)}`;
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(material));
  return bytesToHex(new Uint8Array(digest));
}

export async function reserveUniqueJoinCode(input: {
  salt: string;
  isTaken: (codeHash: string) => boolean | Promise<boolean>;
  randomBytes?: (length: number) => Uint8Array;
  maxAttempts?: number;
}): Promise<{ code: string; codeHash: string; attempts: number }> {
  const maxAttempts = Math.max(1, Math.min(32, input.maxAttempts ?? MAX_JOIN_CODE_ATTEMPTS));
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const code = generateJoinCode(input.randomBytes);
    const codeHash = await hashJoinCode(code, input.salt);
    if (!(await input.isTaken(codeHash))) return { code, codeHash, attempts: attempt };
  }
  throw new Error('Unable to allocate a unique join code.');
}

export function normalizeIdentityMode(value: unknown): IdentityMode {
  const normalized = String(value ?? '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (normalized === 'institutional_email' || normalized === 'email') return 'institutional_email';
  if (normalized === 'adaptive_hybrid' || normalized === 'hybrid') return 'adaptive_hybrid';
  return 'anonymous_code';
}

export function canonicalizeEmail(value: unknown): string {
  const email = String(value ?? '').trim().toLowerCase();
  return EMAIL_PATTERN.test(email) && email.length <= 254 ? email : '';
}

export function emailDomain(value: unknown): string {
  const email = canonicalizeEmail(value);
  return email ? email.slice(email.lastIndexOf('@') + 1) : '';
}

export function normalizeEmailDomains(domains: unknown): string[] {
  const source = Array.isArray(domains) ? domains : typeof domains === 'string' ? domains.split(/[,\s]+/) : [];
  const seen = new Set<string>();
  const normalized: string[] = [];
  for (const raw of source) {
    const domain = String(raw ?? '')
      .trim()
      .toLowerCase()
      .replace(/^@+/, '')
      .replace(/^https?:\/\//, '')
      .replace(/\/.*$/, '');
    if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(domain) || seen.has(domain)) continue;
    seen.add(domain);
    normalized.push(domain);
  }
  return normalized.slice(0, 32);
}

/** Exact domain or any subdomain of an allowlisted domain. */
export function isEmailDomainAllowed(email: unknown, domains: unknown): boolean {
  const domain = emailDomain(email);
  if (!domain) return false;
  const allowed = normalizeEmailDomains(domains);
  if (allowed.length === 0) return false;
  return allowed.some((candidate) => domain === candidate || domain.endsWith(`.${candidate}`));
}

export function buildIdentityPolicy(input: {
  mode?: unknown;
  emailDomains?: unknown;
  blindGrading?: unknown;
  resultsReleased?: unknown;
  hybridClaimWindowMinutes?: unknown;
} = {}): ClassIdentityPolicy {
  const mode = normalizeIdentityMode(input.mode);
  const rawWindow = Math.round(Number(input.hybridClaimWindowMinutes));
  const hybridClaimWindowMinutes = Number.isFinite(rawWindow)
    ? Math.min(MAX_HYBRID_WINDOW_MINUTES, Math.max(5, rawWindow))
    : DEFAULT_HYBRID_WINDOW_MINUTES;
  return {
    mode,
    emailDomains: mode === 'anonymous_code' ? [] : normalizeEmailDomains(input.emailDomains),
    blindGrading: Boolean(input.blindGrading),
    resultsReleased: Boolean(input.resultsReleased),
    hybridClaimWindowMinutes,
  };
}

export function policyForAssessment(
  classPolicy: ClassIdentityPolicy,
  override: Partial<Pick<ClassIdentityPolicy, 'mode' | 'emailDomains' | 'blindGrading' | 'resultsReleased'>> = {},
): ClassIdentityPolicy {
  return buildIdentityPolicy({ ...classPolicy, ...override });
}

export async function bindHybridClaim(input: {
  claimToken: unknown;
  codeHash: string;
  email?: unknown;
  nowMs?: number;
}): Promise<HybridClaim> {
  const codeHash = sanitizeInviteText(input.codeHash, 128);
  const claimToken = sanitizeInviteText(input.claimToken, 256);
  if (!codeHash || !claimToken) throw new Error('A hybrid claim needs a code hash and a claim token.');
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(`papertrail-claim:${codeHash}:${claimToken}`),
  );
  return {
    claimTokenHash: bytesToHex(new Uint8Array(digest)),
    codeHash,
    boundEmail: canonicalizeEmail(input.email),
    boundAtMs: input.nowMs ?? Date.now(),
    verifiedAtMs: null,
  };
}

export function verifyHybridClaim(
  claim: HybridClaim,
  input: { email: unknown; policy: ClassIdentityPolicy; nowMs?: number },
): { ok: boolean; reason: string; claim: HybridClaim } {
  const email = canonicalizeEmail(input.email);
  if (!email) return { ok: false, reason: 'A valid institutional email is required.', claim };
  if (input.policy.emailDomains.length > 0 && !isEmailDomainAllowed(email, input.policy.emailDomains)) {
    return { ok: false, reason: 'This email domain is not allowed for the class.', claim };
  }
  if (claim.boundEmail && claim.boundEmail !== email) {
    return { ok: false, reason: 'This claim token is already bound to another email.', claim };
  }
  return {
    ok: true,
    reason: 'Claim verified.',
    claim: { ...claim, boundEmail: email, verifiedAtMs: input.nowMs ?? Date.now() },
  };
}

/** Stable, collision-resolved pseudonyms so blind grading keeps a thread. */
export function assignCandidatePseudonyms(roster: Array<Pick<RosterMember, 'uid'>>, salt = 'papertrail'): Map<string, string> {
  const used = new Set<number>();
  const result = new Map<string, string>();
  const ordered = [...roster].sort((a, b) => a.uid.localeCompare(b.uid));
  for (const member of ordered) {
    let hash = 2166136261;
    for (const char of `${salt}:${member.uid}`) {
      hash ^= char.charCodeAt(0);
      hash = Math.imul(hash, 16777619);
    }
    let slot = Math.abs(hash) % 10000;
    while (used.has(slot)) slot = (slot + 1) % 10000;
    used.add(slot);
    result.set(member.uid, `Candidate #${String(slot).padStart(4, '0')}`);
  }
  return result;
}

export function assessIdentityCertainty(
  member: RosterMember,
  context: CertaintyContext = {},
): CertaintyAssessment {
  const nowMs = context.nowMs ?? Date.now();
  const flags = new Set<CertaintyFlag>(member.certaintyFlags ?? []);

  const redeemedFrom = member.joinCodeHash ? context.joinRedemptionsByCode?.[member.joinCodeHash] : undefined;
  if (redeemedFrom && new Set(redeemedFrom.filter(Boolean)).size > 1) flags.add('MULTI_DEVICE_REDEMPTION');
  if (context.replayDetected) flags.add('REPLAY_SUSPECTED');

  const email = canonicalizeEmail(member.email);
  if (email && context.allowedEmailDomains?.length && !isEmailDomainAllowed(email, context.allowedEmailDomains)) {
    flags.add('EMAIL_DOMAIN_MISMATCH');
  }

  const windowMs = Math.max(5, context.hybridClaimWindowMinutes ?? DEFAULT_HYBRID_WINDOW_MINUTES) * 60_000;
  const claimOverdue =
    member.identityMode === 'adaptive_hybrid' &&
    !member.claimVerifiedAtMs &&
    member.submittedAtMs != null &&
    nowMs - member.submittedAtMs > windowMs;
  if (claimOverdue) flags.add('HYBRID_CLAIM_UNVERIFIED');

  const flagList = [...flags].sort();
  let tier: IdentityCertaintyTier;
  if (flags.has('MULTI_DEVICE_REDEMPTION') || flags.has('REPLAY_SUSPECTED')) {
    tier = 'COLLISION_OR_REPLAY_FLAGGED';
  } else if (member.emailVerifiedAtMs && email && !flags.has('EMAIL_DOMAIN_MISMATCH')) {
    tier = 'VERIFIED_INSTITUTIONAL';
  } else if (member.claimVerifiedAtMs && !flags.has('HYBRID_CLAIM_UNVERIFIED')) {
    tier = 'CLAIM_BOUND_HYBRID';
  } else {
    tier = 'UNVERIFIED_ALIAS';
  }

  return { tier, flags: flagList, requiresReview: flagList.length > 0 };
}

/**
 * Pure projection used by both the repository and the API layer. Only fields
 * permitted for the viewer are copied; everything else is absent by
 * construction.
 */
export function redactRosterForRole(
  roster: RosterMember[],
  options: RedactionOptions,
): RedactedRosterMember[] {
  const viewer = VIEWER_POLICY[options.viewerRole] ?? VIEWER_POLICY.anonymous;
  const classReleased = Boolean(options.resultsReleased);
  const blind = Boolean(options.blindGrading) && !classReleased;
  const pseudonyms = assignCandidatePseudonyms(roster);
  const context: CertaintyContext = {
    nowMs: options.nowMs,
    allowedEmailDomains: options.allowedEmailDomains,
    joinRedemptionsByCode: options.joinRedemptionsByCode,
    hybridClaimWindowMinutes: options.hybridClaimWindowMinutes,
    replayDetected: options.replayDetected,
  };

  return roster.map((member) => {
    const certainty = assessIdentityCertainty(member, context);
    const redacted: RedactedRosterMember = {
      candidateId: pseudonyms.get(member.uid) ?? 'Candidate #0000',
      identityMode: member.identityMode,
      certaintyTier: certainty.tier,
      certaintyFlags: certainty.flags,
      requiresReview: certainty.requiresReview,
      resultsReleased: Boolean(member.resultsReleased),
      published: member.published !== false,
    };
    if (member.joinedAtMs != null) redacted.joinedAtMs = member.joinedAtMs;
    if (member.submittedAtMs != null) redacted.submittedAtMs = member.submittedAtMs;

    const hideIdentity = blind && viewer.identity && options.viewerRole !== 'admin' && options.viewerRole !== 'owner';
    if (viewer.identity && !hideIdentity) {
      redacted.uid = member.uid;
      const name = sanitizeInviteText(member.displayName, 120);
      if (name) redacted.displayName = name;
    }
    if (viewer.email && !hideIdentity) {
      const email = canonicalizeEmail(member.email);
      if (email) redacted.email = email;
    }
    if (viewer.telemetry) {
      const ip = sanitizeInviteText(member.ipAddress, 64);
      const device = sanitizeInviteText(member.deviceFingerprint, 128);
      const session = sanitizeInviteText(member.sessionFingerprint, 128);
      if (ip) redacted.ipAddress = ip;
      if (device) redacted.deviceFingerprint = device;
      if (session) redacted.sessionFingerprint = session;
    }
    return redacted;
  });
}

export interface BulkReleasePreview {
  toRelease: number;
  withheld: number;
  warnings: Array<{ candidateId: string; tier: IdentityCertaintyTier; flags: CertaintyFlag[] }>;
  requiresConfirmation: boolean;
}

export function previewBulkRelease(
  roster: RosterMember[],
  options: { withheldUids?: string[] } & CertaintyContext,
): BulkReleasePreview {
  const withheld = new Set(options.withheldUids ?? []);
  const pseudonyms = assignCandidatePseudonyms(roster);
  const warnings: BulkReleasePreview['warnings'] = [];
  let toRelease = 0;
  let withheldCount = 0;
  for (const member of roster) {
    if (withheld.has(member.uid)) {
      withheldCount++;
      continue;
    }
    toRelease++;
    const certainty = assessIdentityCertainty(member, options);
    if (certainty.requiresReview) {
      warnings.push({
        candidateId: pseudonyms.get(member.uid) ?? 'Candidate #0000',
        tier: certainty.tier,
        flags: certainty.flags,
      });
    }
  }
  return { toRelease, withheld: withheldCount, warnings, requiresConfirmation: warnings.length > 0 };
}

/**
 * Bulk release that can never publish a deliberately withheld paper: withheld
 * entries keep `published: false` and `resultsReleased: false`.
 */
export function applyBulkRelease(
  roster: RosterMember[],
  options: { withheldUids?: string[]; nowMs?: number },
): RosterMember[] {
  const withheld = new Set(options.withheldUids ?? []);
  return roster.map((member) => {
    if (withheld.has(member.uid)) {
      return { ...member, resultsReleased: false, published: false };
    }
    return { ...member, resultsReleased: true };
  });
}

export function summarizeCertainty(rows: Array<Pick<RosterMember, 'certaintyFlags'> & { certaintyTier?: IdentityCertaintyTier }>): {
  tiers: Record<IdentityCertaintyTier, number>;
  flagged: number;
  flags: Partial<Record<CertaintyFlag, number>>;
} {
  const tiers: Record<IdentityCertaintyTier, number> = {
    VERIFIED_INSTITUTIONAL: 0,
    CLAIM_BOUND_HYBRID: 0,
    UNVERIFIED_ALIAS: 0,
    COLLISION_OR_REPLAY_FLAGGED: 0,
  };
  const flags: Partial<Record<CertaintyFlag, number>> = {};
  let flagged = 0;
  for (const row of rows) {
    if (row.certaintyTier) tiers[row.certaintyTier]++;
    const list = row.certaintyFlags ?? [];
    if (list.length > 0) flagged++;
    for (const flag of list) flags[flag] = (flags[flag] ?? 0) + 1;
  }
  return { tiers, flagged, flags };
}
