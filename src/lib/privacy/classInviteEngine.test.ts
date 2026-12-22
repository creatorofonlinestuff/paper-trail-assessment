import test from 'node:test';
import assert from 'node:assert/strict';
import {
  JOIN_CODE_ALPHABET,
  JOIN_CODE_BODY_LENGTH,
  JOIN_CODE_ENTROPY_BITS,
  applyBulkRelease,
  assessIdentityCertainty,
  assignCandidatePseudonyms,
  bindHybridClaim,
  buildIdentityPolicy,
  canonicalizeEmail,
  constantTimeEqualHex,
  createJoinCodeSalt,
  emailDomain,
  findAmbiguousJoinCharacters,
  formatJoinCodeInput,
  generateJoinCode,
  hashJoinCode,
  isEmailDomainAllowed,
  isWellFormedJoinCode,
  normalizeEmailDomains,
  normalizeJoinCode,
  previewBulkRelease,
  redactRosterForRole,
  reserveUniqueJoinCode,
  sanitizeInviteText,
  summarizeCertainty,
  verifyHybridClaim,
  type ClassIdentityPolicy,
  type RosterMember,
} from './classInviteEngine.ts';

const NOW = 1_700_000_000_000;
const bytes = (values: number[]) => new Uint8Array(values);

const policy: ClassIdentityPolicy = buildIdentityPolicy({
  mode: 'adaptive_hybrid',
  emailDomains: ['school.edu'],
  blindGrading: true,
  hybridClaimWindowMinutes: 60,
});

function member(overrides: Partial<RosterMember> = {}): RosterMember {
  return {
    uid: 'uid_1',
    displayName: 'Avery Chen',
    email: 'Avery.Chen@School.edu',
    ipAddress: '203.0.113.9',
    deviceFingerprint: 'device-a',
    sessionFingerprint: 'session-a',
    identityMode: 'adaptive_hybrid',
    joinedAtMs: NOW - 3_600_000,
    submittedAtMs: NOW - 1_800_000,
    resultsReleased: false,
    published: true,
    ...overrides,
  };
}

test('join codes use the unambiguous alphabet and never emit 0/O/1/I/L', () => {
  const code = generateJoinCode((length) => bytes(Array.from({ length }, (_, index) => index)));
  assert.match(code, /^PT-[2-9A-HJKMNP-Z]{4}-[2-9A-HJKMNP-Z]{4}$/);
  assert.equal(JOIN_CODE_BODY_LENGTH, 8);
  assert.equal(JOIN_CODE_ENTROPY_BITS, 39);
  assert.equal(JOIN_CODE_ALPHABET.length, 31);
  for (const banned of ['0', 'O', '1', 'I', 'L']) assert.ok(!JOIN_CODE_ALPHABET.includes(banned));
  const body = code.replace(/PT-|-/g, '');
  for (const char of body) assert.ok(JOIN_CODE_ALPHABET.includes(char));
  assert.equal(generateJoinCode((length) => bytes(Array.from({ length }, (_, index) => index))), code);
});

test('join code generation is unbiased: out-of-range bytes are rejected', () => {
  const code = generateJoinCode(() => bytes([255, 0, 255, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]));
  assert.equal(code, 'PT-2345-6789');
});

test('join codes normalize formatting and reject ambiguous symbols', () => {
  assert.equal(normalizeJoinCode('pt abcd efgh'), 'PT-ABCD-EFGH');
  assert.equal(normalizeJoinCode('ABCDEFGH'), 'PT-ABCD-EFGH');
  assert.equal(normalizeJoinCode(''), '');
  assert.equal(isWellFormedJoinCode('PT-ABCD-EFGH'), true);
  assert.equal(isWellFormedJoinCode('PT-ABCD-EFG'), false);
  assert.equal(isWellFormedJoinCode('PT-ABCD-EFG0'), false);
  assert.equal(isWellFormedJoinCode('PT-ABCD-EFGI'), false);
});

test('salted hashing is stable across formatting, salt-bound and hides the code', async () => {
  const first = await hashJoinCode('PT-ABCD-EFGH', 'salt-one');
  assert.equal(first, await hashJoinCode('pt abcd efgh', 'salt-one'));
  assert.notEqual(first, await hashJoinCode('PT-ABCD-EFGH', 'salt-two'));
  assert.notEqual(first, await hashJoinCode('PT-ABCD-EFGJ', 'salt-one'));
  assert.equal(first.length, 64);
  assert.match(first, /^[0-9a-f]{64}$/);
  assert.ok(!first.includes('abcd'));
});

test('salt generation is hex and collision retries stop at the first free code', async () => {
  assert.match(createJoinCodeSalt(() => bytes([0, 1, 2, 3])), /^00010203/);
  let seed = 0;
  const randomBytes = (length: number) => {
    const value = seed++;
    return bytes(Array.from({ length }, (_, index) => (value * 37 + index * 11) % 256));
  };
  const taken = new Set<string>();
  let checks = 0;
  const result = await reserveUniqueJoinCode({
    salt: 'salt',
    randomBytes,
    isTaken: (codeHash) => {
      checks++;
      if (checks === 1) {
        taken.add(codeHash);
        return true;
      }
      return taken.has(codeHash);
    },
  });
  assert.equal(result.attempts, 2);
  assert.equal(taken.has(result.codeHash), false);

  await assert.rejects(
    reserveUniqueJoinCode({ salt: 'salt', randomBytes, isTaken: () => true, maxAttempts: 3 }),
    /Unable to allocate a unique join code/,
  );
});

test('email canonicalization and domain allowlisting cover exact and subdomains', () => {
  assert.equal(canonicalizeEmail('  Avery.Chen@School.EDU '), 'avery.chen@school.edu');
  assert.equal(canonicalizeEmail('not-an-email'), '');
  assert.equal(emailDomain('avery.chen@students.school.edu'), 'students.school.edu');
  assert.deepEqual(normalizeEmailDomains(['@School.edu', 'https://school.edu/', 'school.edu', 'bad']), [
    'school.edu',
  ]);
  assert.equal(isEmailDomainAllowed('avery@school.edu', ['school.edu']), true);
  assert.equal(isEmailDomainAllowed('avery@students.school.edu', ['school.edu']), true);
  assert.equal(isEmailDomainAllowed('avery@other.edu', ['school.edu']), false);
  assert.equal(isEmailDomainAllowed('avery@evil-school.edu', ['school.edu']), false);
});

test('identity policy normalizes modes and clamps the hybrid window', () => {
  assert.equal(buildIdentityPolicy({ mode: 'EMAIL' }).mode, 'institutional_email');
  assert.equal(buildIdentityPolicy({ mode: 'hybrid' }).mode, 'adaptive_hybrid');
  assert.equal(buildIdentityPolicy({ mode: 'nonsense' }).mode, 'anonymous_code');
  assert.deepEqual(buildIdentityPolicy({ mode: 'institutional_email', emailDomains: '@school.edu' }).emailDomains, [
    'school.edu',
  ]);
  assert.deepEqual(buildIdentityPolicy({ mode: 'anonymous_code', emailDomains: 'school.edu' }).emailDomains, []);
  assert.equal(buildIdentityPolicy({ hybridClaimWindowMinutes: 1 }).hybridClaimWindowMinutes, 5);
  assert.equal(buildIdentityPolicy({ hybridClaimWindowMinutes: 99_999 }).hybridClaimWindowMinutes, 43_200);
  assert.equal(buildIdentityPolicy({}).hybridClaimWindowMinutes, 60);
});

test('hybrid claims bind a token and verify against the policy domain', async () => {
  const claim = await bindHybridClaim({
    claimToken: 'claim-token-123',
    codeHash: 'code-hash',
    email: 'Avery@School.edu',
    nowMs: NOW,
  });
  assert.equal(claim.boundEmail, 'avery@school.edu');
  assert.equal(claim.verifiedAtMs, null);
  assert.equal(claim.claimTokenHash.length, 64);

  const wrongDomain = verifyHybridClaim(claim, { email: 'avery@other.edu', policy, nowMs: NOW + 1 });
  assert.equal(wrongDomain.ok, false);
  assert.match(wrongDomain.reason, /domain/i);

  const differentEmail = verifyHybridClaim(claim, { email: 'avery@school.edu', policy, nowMs: NOW + 1 });
  assert.equal(differentEmail.ok, true);
  assert.equal(differentEmail.claim.verifiedAtMs, NOW + 1);

  const rebound = await bindHybridClaim({ claimToken: 'claim-token-123', codeHash: 'code-hash', nowMs: NOW });
  assert.equal(rebound.boundEmail, '');
  assert.equal(verifyHybridClaim(rebound, { email: 'other@school.edu', policy }).ok, true);
  await assert.rejects(bindHybridClaim({ claimToken: '', codeHash: 'code-hash' }), /claim/i);
});

test('certainty tiers transition from alias to claim-bound to verified institutional', () => {
  const alias = assessIdentityCertainty(member({ submittedAtMs: null }), { nowMs: NOW });
  assert.equal(alias.tier, 'UNVERIFIED_ALIAS');
  assert.equal(alias.requiresReview, false);

  const claimBound = assessIdentityCertainty(member({ submittedAtMs: null, claimVerifiedAtMs: NOW }), {
    nowMs: NOW,
  });
  assert.equal(claimBound.tier, 'CLAIM_BOUND_HYBRID');

  const verified = assessIdentityCertainty(
    member({ submittedAtMs: null, claimVerifiedAtMs: NOW, emailVerifiedAtMs: NOW }),
    { nowMs: NOW, allowedEmailDomains: ['school.edu'] },
  );
  assert.equal(verified.tier, 'VERIFIED_INSTITUTIONAL');
});

test('certainty flags catch replay, multi-device redemption, domain mismatch and overdue claims', () => {
  const replay = assessIdentityCertainty(
    member({ joinCodeHash: 'hash-1', submittedAtMs: null }),
    { nowMs: NOW, joinRedemptionsByCode: { 'hash-1': ['device-a', 'device-b'] } },
  );
  assert.equal(replay.tier, 'COLLISION_OR_REPLAY_FLAGGED');
  assert.ok(replay.flags.includes('MULTI_DEVICE_REDEMPTION'));

  const explicitReplay = assessIdentityCertainty(member({ submittedAtMs: null }), {
    nowMs: NOW,
    replayDetected: true,
  });
  assert.equal(explicitReplay.tier, 'COLLISION_OR_REPLAY_FLAGGED');
  assert.ok(explicitReplay.flags.includes('REPLAY_SUSPECTED'));

  const mismatch = assessIdentityCertainty(
    member({ submittedAtMs: null, emailVerifiedAtMs: NOW }),
    { nowMs: NOW, allowedEmailDomains: ['other.edu'] },
  );
  assert.equal(mismatch.tier, 'UNVERIFIED_ALIAS');
  assert.ok(mismatch.flags.includes('EMAIL_DOMAIN_MISMATCH'));

  const overdue = assessIdentityCertainty(member({ submittedAtMs: NOW - 2 * 3_600_000 }), {
    nowMs: NOW,
    hybridClaimWindowMinutes: 60,
  });
  assert.ok(overdue.flags.includes('HYBRID_CLAIM_UNVERIFIED'));
  assert.equal(overdue.requiresReview, true);
});

test('blind grading strips identity PII from the data structure itself', () => {
  const roster = [member(), member({ uid: 'uid_2', displayName: 'Bilal Osman', email: 'bilal@school.edu' })];
  const blind = redactRosterForRole(roster, {
    viewerRole: 'teacher',
    blindGrading: true,
    resultsReleased: false,
    nowMs: NOW,
  });
  for (const row of blind) {
    assert.match(row.candidateId, /^Candidate #\d{4}$/);
    assert.equal('displayName' in row, false);
    assert.equal('email' in row, false);
    assert.equal('uid' in row, false);
    assert.equal('ipAddress' in row, false);
    assert.equal('deviceFingerprint' in row, false);
  }
  const serialized = JSON.stringify(blind);
  assert.ok(!serialized.includes('Avery'));
  assert.ok(!serialized.includes('school.edu'));
  assert.ok(!serialized.includes('203.0.113.9'));

  assert.deepEqual(
    assignCandidatePseudonyms(roster),
    assignCandidatePseudonyms([...roster].reverse()),
    'pseudonyms must not depend on input order',
  );
});

test('blind grading lifts on release while anonymous viewers never receive PII', () => {
  const roster = [member()];
  const released = redactRosterForRole(roster, {
    viewerRole: 'teacher',
    blindGrading: true,
    resultsReleased: true,
    nowMs: NOW,
  });
  assert.equal(released[0].displayName, 'Avery Chen');
  assert.equal(released[0].email, 'avery.chen@school.edu');

  const anonymous = redactRosterForRole(roster, { viewerRole: 'anonymous', nowMs: NOW });
  assert.equal('displayName' in anonymous[0], false);
  assert.equal('email' in anonymous[0], false);
  assert.equal('ipAddress' in anonymous[0], false);
});

test('role projection keeps telemetry for admins only', () => {
  const roster = [member()];
  const teacher = redactRosterForRole(roster, { viewerRole: 'teacher', nowMs: NOW });
  assert.equal('ipAddress' in teacher[0], false);
  assert.equal('deviceFingerprint' in teacher[0], false);

  const admin = redactRosterForRole(roster, { viewerRole: 'admin', nowMs: NOW });
  assert.equal(admin[0].ipAddress, '203.0.113.9');
  assert.equal(admin[0].deviceFingerprint, 'device-a');
  assert.equal(admin[0].email, 'avery.chen@school.edu');

  const coordinator = redactRosterForRole(roster, { viewerRole: 'coordinator', nowMs: NOW });
  assert.equal('email' in coordinator[0], false);
  assert.equal('ipAddress' in coordinator[0], false);
});

test('bulk release preserves withheld papers and surfaces certainty warnings first', () => {
  const roster = [
    member({ uid: 'uid_1', submittedAtMs: null }),
    member({ uid: 'uid_2', submittedAtMs: null, joinCodeHash: 'h', published: true }),
    member({ uid: 'uid_3', submittedAtMs: null }),
  ];
  const preview = previewBulkRelease(roster, {
    withheldUids: ['uid_3'],
    nowMs: NOW,
    joinRedemptionsByCode: { h: ['device-a', 'device-b'] },
  });
  assert.equal(preview.toRelease, 2);
  assert.equal(preview.withheld, 1);
  assert.equal(preview.warnings.length, 1);
  assert.equal(preview.warnings[0].tier, 'COLLISION_OR_REPLAY_FLAGGED');
  assert.equal(preview.requiresConfirmation, true);

  const released = applyBulkRelease(roster, { withheldUids: ['uid_3'] });
  assert.equal(released[0].resultsReleased, true);
  assert.equal(released[1].resultsReleased, true);
  assert.equal(released[2].resultsReleased, false);
  assert.equal(released[2].published, false, 'a withheld paper must stay unpublished');
});

test('certainty summary counts tiers and flags without exposing identities', () => {
  const summary = summarizeCertainty([
    { certaintyTier: 'VERIFIED_INSTITUTIONAL', certaintyFlags: [] },
    { certaintyTier: 'COLLISION_OR_REPLAY_FLAGGED', certaintyFlags: ['REPLAY_SUSPECTED'] },
    { certaintyTier: 'UNVERIFIED_ALIAS', certaintyFlags: ['HYBRID_CLAIM_UNVERIFIED'] },
  ]);
  assert.equal(summary.tiers.VERIFIED_INSTITUTIONAL, 1);
  assert.equal(summary.tiers.COLLISION_OR_REPLAY_FLAGGED, 1);
  assert.equal(summary.flagged, 2);
  assert.equal(summary.flags.REPLAY_SUSPECTED, 1);
});

test('invite text sanitization removes null bytes and control characters', () => {
  assert.equal(sanitizeInviteText('  Hello\u0000 Wo\u0007rld  '), 'Hello World');
  assert.equal(sanitizeInviteText('x'.repeat(500), 10), 'x'.repeat(10));
  assert.equal(sanitizeInviteText(null), '');
});

test('join-code input formatting uppercases and groups without inventing symbols', () => {
  assert.equal(formatJoinCodeInput('pt 2222 3333'), 'PT-2222-3333');
  assert.equal(formatJoinCodeInput('2222'), 'PT-2222');
  assert.equal(formatJoinCodeInput('22223333'), 'PT-2222-3333');
  assert.equal(formatJoinCodeInput('PT-ABCD-EFGH'), 'PT-ABCD-EFGH');
  assert.equal(formatJoinCodeInput('!!'), '');
  assert.equal(formatJoinCodeInput('PT-2222-3333-extra').length, 'PT-2222-3333'.length);
});

test('ambiguous Crockford symbols are detected before a request is made', () => {
  assert.deepEqual(findAmbiguousJoinCharacters('PT-0000-1111'), ['0', '1']);
  assert.deepEqual(findAmbiguousJoinCharacters('pt-o0i1l'), ['0', 'O', '1', 'I', 'L']);
  assert.deepEqual(findAmbiguousJoinCharacters('PT-2222-3333'), []);
  assert.deepEqual(findAmbiguousJoinCharacters(null), []);
});

test('constant-time digest comparison matches only equal values', () => {
  assert.equal(constantTimeEqualHex('a'.repeat(64), 'a'.repeat(64)), true);
  assert.equal(constantTimeEqualHex('a'.repeat(64), 'a'.repeat(63) + 'b'), false);
  assert.equal(constantTimeEqualHex('', ''), true);
  assert.equal(constantTimeEqualHex('abc', 'abcd'), false);
  assert.equal(constantTimeEqualHex(null, undefined), true);
});
