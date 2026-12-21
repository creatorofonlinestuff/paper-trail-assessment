import test from 'node:test';
import assert from 'node:assert/strict';
import {
  escapeXml,
  exportQtiAssessment,
  findAll,
  importQtiAssessment,
  importQtiItem,
  parseXml,
  type QtiAssessment,
} from './qti';
import {
  LTI_AGS_CLAIM,
  buildAgsScore,
  buildLti13LaunchClaims,
  createAgsGradePassback,
  decodeJwtSegment,
  signJwtRs256,
  verifyJwtRs256,
} from './lti13';

const diagramSvg =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><title>Incline</title><circle cx="5" cy="5" r="4" /></svg>';

const assessment: QtiAssessment = {
  id: 'paper-1',
  title: 'Biology Paper 2',
  metadata: {},
  items: [
    {
      id: 'q1',
      title: 'Osmosis',
      prompt: 'Explain osmosis <carefully> & fully.',
      questionType: 'multiple_choice',
      marks: 4,
      options: ['A < b', 'B & c', 'C'],
      correctOptionIndex: 1,
      stimulus: { title: 'Source A', text: 'A passage with <tags> & ampersands.' },
      diagramSvg,
      diagramSeed: 'abc123',
      rubric: [{ criterion: 'Knowledge', maxMarks: 2, descriptor: 'Describes the gradient' }],
      metadata: { board: 'IB', topic: 'Cells' },
    },
    {
      id: 'q2',
      title: 'Extended',
      prompt: 'Evaluate the method.',
      questionType: 'extended_text',
      marks: 8,
      options: [],
      correctAnswer: 'validity',
      rubric: [],
      metadata: {},
    },
    {
      id: 'q3',
      title: 'Numeric',
      prompt: 'Calculate the rate.',
      questionType: 'numeric',
      marks: 2,
      options: [],
      correctAnswer: '4.5',
      rubric: [],
      metadata: {},
    },
  ],
};

test('QTI 2.1 package export/import round-trips every field', () => {
  const pkg = exportQtiAssessment(assessment);
  assert.match(pkg.manifest, /imsqti_test_xmlv2p1/);
  assert.match(pkg.test, /assessmentItemRef identifier="q1"/);
  assert.equal(Object.keys(pkg.items).length, 3);

  const round = importQtiAssessment(pkg);
  assert.equal(round.id, 'paper-1');
  assert.equal(round.title, 'Biology Paper 2');
  assert.equal(round.metadata.manifestId, 'paper-1');
  assert.equal(round.items.length, 3);

  const [q1, q2, q3] = round.items;
  assert.equal(q1.prompt, 'Explain osmosis <carefully> & fully.');
  assert.deepEqual(q1.options, ['A < b', 'B & c', 'C']);
  assert.equal(q1.correctOptionIndex, 1);
  assert.equal(q1.marks, 4);
  assert.equal(q1.questionType, 'multiple_choice');
  assert.deepEqual(q1.stimulus, { title: 'Source A', text: 'A passage with <tags> & ampersands.' });
  assert.match(q1.diagramSvg || '', /<svg/);
  assert.match(q1.diagramSvg || '', /<circle/);
  assert.equal(q1.diagramSeed, 'abc123');
  assert.deepEqual(q1.rubric, [{ criterion: 'Knowledge', maxMarks: 2, descriptor: 'Describes the gradient' }]);
  assert.deepEqual(q1.metadata, { board: 'IB', topic: 'Cells' });

  assert.equal(q2.questionType, 'extended_text');
  assert.equal(q2.correctAnswer, 'validity');
  assert.equal(q3.questionType, 'numeric');
  assert.equal(q3.correctAnswer, '4.5');
});

test('XML parsing handles entities, CDATA and rejects malformed markup', () => {
  const node = parseXml('<?xml version="1.0"?><root a="1 &amp; 2"><child><![CDATA[a < b & c]]></child><!-- note --><self /></root>');
  assert.equal(node.name, 'root');
  assert.equal(node.attrs.a, '1 & 2');
  assert.equal(findAll(node, 'child')[0].text, 'a < b & c');
  assert.equal(findAll(node, 'self').length, 1);
  assert.equal(escapeXml('<a & b>'), '&lt;a &amp; b&gt;');
  assert.throws(() => parseXml('<root><child></root>'), /Mismatched/);
  assert.throws(() => parseXml('<root>'), /Unclosed/);
  assert.throws(() => parseXml('<a/><b/>'), /exactly one root/);
  assert.throws(() => parseXml('<a><!-- unterminated </a>'), /Unterminated/);
});

test('QTI import validates the root elements', () => {
  assert.throws(() => importQtiItem('<notAnItem />'), /Expected assessmentItem/);
  assert.throws(() => importQtiAssessment({ test: '<wrong />', items: {} }), /Expected assessmentTest/);
  const item = importQtiItem(exportQtiAssessment(assessment).items.q2);
  assert.equal(item.prompt, 'Evaluate the method.');
  assert.equal(item.questionType, 'extended_text');
});

test('LTI 1.3 launch JWTs sign, verify and reject tampering', async () => {
  const pair = await crypto.subtle.generateKey(
    { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    true,
    ['sign', 'verify'],
  );
  const privateJwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
  const publicJwk = await crypto.subtle.exportKey('jwk', pair.publicKey);
  const claims = buildLti13LaunchClaims({
    issuer: 'https://lms.example',
    clientId: 'client-1',
    deploymentId: 'dep-1',
    subject: 'user-1',
    nowSeconds: 1000,
    nonce: 'nonce-1',
    lineItemUrl: 'https://lms.example/lineitems/7',
    roles: ['Learner'],
  });
  const token = await signJwtRs256(claims, privateJwk, { kid: 'key-1' });
  assert.equal(token.split('.').length, 3);
  const header = decodeJwtSegment(token.split('.')[0]);
  assert.equal(header.alg, 'RS256');
  assert.equal(header.kid, 'key-1');

  const verified = await verifyJwtRs256(token, publicJwk, {
    issuer: 'https://lms.example',
    clientId: 'client-1',
    nowSeconds: 1001,
    nonce: 'nonce-1',
  });
  assert.equal(verified.ok, true);
  assert.equal(verified.claims?.sub, 'user-1');

  const wrongIssuer = await verifyJwtRs256(token, publicJwk, { issuer: 'https://evil.example', clientId: 'client-1', nowSeconds: 1001 });
  assert.match(wrongIssuer.reason || '', /issuer/);
  const wrongAudience = await verifyJwtRs256(token, publicJwk, { issuer: 'https://lms.example', clientId: 'client-2', nowSeconds: 1001 });
  assert.match(wrongAudience.reason || '', /audience/);
  const wrongNonce = await verifyJwtRs256(token, publicJwk, { issuer: 'https://lms.example', clientId: 'client-1', nowSeconds: 1001, nonce: 'other' });
  assert.match(wrongNonce.reason || '', /nonce/);
  const expired = await verifyJwtRs256(token, publicJwk, { issuer: 'https://lms.example', clientId: 'client-1', nowSeconds: 9999 });
  assert.match(expired.reason || '', /expired/);

  const [headerSegment, claimsSegment, signature] = token.split('.');
  const tamperedClaims = { ...claims, sub: 'attacker' };
  const tampered = `${headerSegment}.${Buffer.from(JSON.stringify(tamperedClaims)).toString('base64url')}.${signature}`;
  const tamperedResult = await verifyJwtRs256(tampered, publicJwk, { issuer: 'https://lms.example', clientId: 'client-1', nowSeconds: 1001 });
  assert.match(tamperedResult.reason || '', /signature/);
  assert.equal((await verifyJwtRs256('not-a-jwt', publicJwk, { issuer: 'x', clientId: 'y' })).ok, false);
});

test('AGS grade passback carries a validated, signed score', async () => {
  const pair = await crypto.subtle.generateKey(
    { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    true,
    ['sign', 'verify'],
  );
  const privateJwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
  const publicJwk = await crypto.subtle.exportKey('jwk', pair.publicKey);

  assert.throws(() => buildAgsScore({ userId: 'u1', scoreGiven: 11, scoreMaximum: 10 }), /within/);
  assert.throws(() => buildAgsScore({ userId: 'u1', scoreGiven: 1, scoreMaximum: 0 }), /positive/);
  assert.throws(() => buildAgsScore({ userId: '', scoreGiven: 1, scoreMaximum: 10 }), /userId/);

  const passback = await createAgsGradePassback({
    privateKeyJwk: privateJwk,
    kid: 'key-1',
    issuer: 'https://lms.example',
    audience: 'client-1',
    subject: 'user-1',
    lineItemUrl: 'https://lms.example/lineitems/7',
    score: { userId: 'user-1', scoreGiven: 8, scoreMaximum: 10 },
    nowSeconds: 2000,
  });
  assert.equal(passback.body.gradingProgress, 'FullyGraded');
  assert.equal(passback.body.activityProgress, 'Submitted');
  const claims = decodeJwtSegment(passback.token.split('.')[1]);
  assert.deepEqual((claims as any)[LTI_AGS_CLAIM], {
    lineitem: 'https://lms.example/lineitems/7',
    scope: ['https://purl.imsglobal.org/spec/lti-ags/scope/score'],
  });
  assert.deepEqual((claims as any)['https://purl.imsglobal.org/spec/lti-ags/claim/score'], passback.body);

  const verified = await verifyJwtRs256(passback.token, publicJwk, {
    issuer: 'https://lms.example',
    clientId: 'client-1',
    nowSeconds: 2001,
  });
  assert.equal(verified.ok, true);
});
