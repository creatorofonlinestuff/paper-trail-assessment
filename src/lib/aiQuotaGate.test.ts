import test from 'node:test';
import assert from 'node:assert/strict';
import { AiQuotaManager, validateSafeYouTubeUrl } from './aiQuotaGate';

test('AiQuotaManager enforces strict limits on strangers and grants high limits to approved & admin accounts', () => {
  const mgr = new AiQuotaManager({
    adminEmails: ['garvitshimla12@gmail.com'],
    policy: {
      strangerDailyLimit: 2,
      strangerPerMinuteLimit: 5,
      standardDailyLimit: 10,
      defaultApprovedDailyLimit: 120,
    },
  });

  const stranger = { ip: '203.0.113.9', authKind: 'anonymous' as const };
  assert.equal(mgr.consume(stranger, '/api/ai/chat').allowed, true);
  assert.equal(mgr.consume(stranger, '/api/ai/chat').allowed, true);
  const blocked = mgr.consume(stranger, '/api/ai/chat');
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.tier, 'stranger');

  // Admin approves a friend email
  mgr.approveEmail({
    email: 'Friend@School.edu',
    dailyLimit: 300,
    approvedBy: 'garvitshimla12@gmail.com',
  });
  const friend = { uid: 'u1', email: 'friend@school.edu', authKind: 'firebase' as const };
  const friendStatus = mgr.peekStatus(friend);
  assert.equal(friendStatus.tier, 'approved');
  assert.equal(friendStatus.dailyLimit, 300);

  // Admin check
  const admin = { uid: 'a1', email: 'GARVITSHIMLA12@gmail.com', authKind: 'firebase' as const };
  assert.equal(mgr.peekStatus(admin).tier, 'admin');

  // Pending request auto-approves when admin approves email
  const req = mgr.submitAccessRequest({ email: 'peer@ib.org', reason: 'IB mock prep' });
  assert.equal(req.status, 'pending');
  mgr.approveEmail({ email: 'peer@ib.org', approvedBy: 'garvitshimla12@gmail.com' });
  assert.equal(mgr.listRequests().find((r) => r.email === 'peer@ib.org')?.status, 'approved');

  // Audit log hashes stranger IPs instead of storing raw IP
  const logs = mgr.getAuditLog(10);
  assert.ok(logs.some((l) => l.actorKey.startsWith('ip_') && !l.actorKey.includes('203.0.113.9')));
});

test('an administrator denial is final and cannot be superseded by a teacher or a resubmission', () => {
  const mgr = new AiQuotaManager();
  mgr.submitAccessRequest({ email: 'student@school.edu', reason: 'Need more AI prompts' });
  const denied = mgr.reviewAccessRequest({
    email: 'student@school.edu',
    decision: 'decline',
    reviewerRole: 'admin',
    reviewedBy: 'garvitshimla12@gmail.com',
  });
  assert.equal(denied.ok, true);
  assert.equal(denied.request?.adminFinal, true);
  assert.equal(denied.request?.decidedByRole, 'admin');

  const teacherAttempt = mgr.reviewAccessRequest({
    email: 'student@school.edu',
    decision: 'approve',
    reviewerRole: 'teacher',
    reviewedBy: 'teacher@school.edu',
  });
  assert.equal(teacherAttempt.ok, false);
  assert.match(String(teacherAttempt.reason), /cannot supersede/i);
  assert.equal(mgr.listApproved().length, 0);

  const resubmitted = mgr.submitAccessRequest({ email: 'student@school.edu', reason: 'Please reconsider' });
  assert.equal(resubmitted.status, 'declined');
  assert.equal(resubmitted.adminFinal, true);

  const reopened = mgr.reopenAccessRequest('student@school.edu', 'garvitshimla12@gmail.com');
  assert.equal(reopened, true);
  assert.equal(mgr.listRequests()[0].status, 'pending');
  const teacherGrant = mgr.reviewAccessRequest({
    email: 'student@school.edu',
    decision: 'approve',
    reviewerRole: 'teacher',
    reviewedBy: 'teacher@school.edu',
  });
  assert.equal(teacherGrant.ok, true);
  assert.equal(teacherGrant.request?.status, 'approved');
  assert.equal(mgr.peekStatus({ uid: 'u1', email: 'student@school.edu', authKind: 'firebase' }).tier, 'approved');
});

test('a teacher can grant access to a pending request and an admin can still overrule it', () => {
  const mgr = new AiQuotaManager();
  mgr.submitAccessRequest({ email: 'peer@ib.org' });
  const grant = mgr.reviewAccessRequest({
    email: 'peer@ib.org',
    decision: 'approve',
    reviewerRole: 'teacher',
    reviewedBy: 'teacher@school.edu',
  });
  assert.equal(grant.ok, true);
  assert.equal(grant.request?.decidedByRole, 'teacher');
  assert.equal(grant.request?.adminFinal, false);

  const adminNo = mgr.reviewAccessRequest({
    email: 'peer@ib.org',
    decision: 'decline',
    reviewerRole: 'admin',
    reviewedBy: 'garvitshimla12@gmail.com',
  });
  assert.equal(adminNo.ok, true);
  assert.equal(adminNo.request?.adminFinal, true);
  assert.equal(mgr.listApproved().length, 0);
});

test('validateSafeYouTubeUrl allows real YouTube URLs and rejects SSRF targets', () => {
  assert.equal(validateSafeYouTubeUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ').valid, true);
  assert.equal(validateSafeYouTubeUrl('https://youtu.be/dQw4w9WgXcQ').videoId, 'dQw4w9WgXcQ');
  assert.equal(validateSafeYouTubeUrl('http://169.254.169.254/latest/meta-data/').valid, false);
  assert.equal(validateSafeYouTubeUrl('https://evil.com/watch?v=dQw4w9WgXcQ').valid, false);
  assert.equal(validateSafeYouTubeUrl('javascript:alert(1)').valid, false);
});
