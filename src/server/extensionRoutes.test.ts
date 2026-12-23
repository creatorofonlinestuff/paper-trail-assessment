import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createExtensionApi,
  extractBearerToken,
  hashExtensionToken,
  type ExtensionQuery,
} from './extensionRoutes';

const RAW_TOKEN = `pt_ext_${'A'.repeat(32)}`;
const AUTH = `Bearer ${RAW_TOKEN}`;
const SUBJECT_ID = '11111111-1111-4111-8111-111111111111';
const TERM_ID = '22222222-2222-4222-8222-222222222222';
const TOPIC_ID = '33333333-3333-4333-8333-333333333333';

interface FakeOptions {
  tokenRow?: Record<string, any> | null;
  topicScope?: Record<string, any> | null;
  termScope?: Record<string, any> | null;
}

function fakeQuery(options: FakeOptions = {}): { query: ExtensionQuery; calls: Array<{ text: string; params?: unknown[] }> } {
  const calls: Array<{ text: string; params?: unknown[] }> = [];
  const query: ExtensionQuery = async (text, params) => {
    calls.push({ text, params });
    if (/FROM extension_api_tokens WHERE token_hash/.test(text)) {
      return {
        rows:
          options.tokenRow === null
            ? []
            : [
                options.tokenRow ?? {
                  id: 'token-1',
                  user_uid: 'user-1',
                  scopes_json: ['clip:write', 'notifications:read', 'drill:read'],
                  revoked_at: null,
                },
              ],
      };
    }
    if (/UPDATE extension_api_tokens SET last_used_at/.test(text)) return { rows: [] };
    if (/FROM subjects WHERE owner_uid/.test(text)) {
      return { rows: [{ id: SUBJECT_ID, name: 'Physics', curriculum: 'IB MYP' }] };
    }
    if (/FROM academic_terms WHERE owner_uid/.test(text)) {
      return { rows: [{ id: TERM_ID, subject_id: SUBJECT_ID, term_number: 1, title: 'Term 1', is_active: true }] };
    }
    if (/FROM curriculum_topics WHERE owner_uid/.test(text)) {
      return { rows: [{ id: TOPIC_ID, term_id: TERM_ID, title: 'Waves', sequence_order: 1 }] };
    }
    if (/FROM user_notifications WHERE recipient_uid/.test(text)) {
      return {
        rows: [
          { id: 'n1', portal_target: 'student', title: 'Boost Waves', body: 'Mastery 31%', action_href: '/student/study' },
        ],
      };
    }
    if (/SELECT c.id FROM curriculum_topics c/.test(text)) {
      return { rows: options.topicScope === null ? [] : [options.topicScope ?? { id: TOPIC_ID }] };
    }
    if (/INSERT INTO unit_plan_resources/.test(text)) return { rows: [{ id: 'res-1' }] };
    if (/SELECT id FROM academic_terms WHERE id = /.test(text)) {
      return { rows: options.termScope === null ? [] : [options.termScope ?? { id: TERM_ID }] };
    }
    if (/SELECT id FROM curriculum_topics WHERE id = /.test(text)) return { rows: [{ id: TOPIC_ID }] };
    if (/INSERT INTO portfolio_artifacts/.test(text)) return { rows: [{ id: 'art-1' }] };
    if (/FROM item_calibration_params/.test(text)) {
      return {
        rows: [
          {
            item_id: 'q1',
            topic: 'Waves',
            prompt_text: 'What is a wave?',
            options_json: ['A disturbance', 'A particle', 'A force'],
            a1: 1.4,
            a2: 0.5,
            d: -0.9,
            c: 0.25,
            correct_option_index: 0,
            exposure_rate: 0.4,
            ets_dif_grade: 'C',
          },
        ],
      };
    }
    if (/INSERT INTO extension_api_tokens/.test(text)) {
      return {
        rows: [
          {
            id: 'token-new',
            label: 'Chrome',
            token_prefix: 'pt_ext_AAAAA',
            scopes_json: ['clip:write', 'notifications:read', 'drill:read'],
            created_at: new Date('2026-12-24T00:00:00Z'),
          },
        ],
      };
    }
    if (/FROM extension_api_tokens\s+WHERE user_uid/.test(text)) {
      return {
        rows: [
          {
            id: 'token-1',
            label: 'Laptop',
            token_prefix: 'pt_ext_AAAAA',
            scopes_json: ['clip:write'],
            last_used_at: null,
            created_at: new Date('2026-12-24T00:00:00Z'),
          },
        ],
      };
    }
    if (/UPDATE extension_api_tokens SET revoked_at/.test(text)) return { rows: [{ id: 'token-1' }] };
    return { rows: [] };
  };
  return { query, calls };
}

test('bearer token extraction only accepts a pt_ext token', () => {
  assert.equal(extractBearerToken(AUTH), RAW_TOKEN);
  assert.equal(extractBearerToken('Bearer pt_session'), null);
  assert.equal(extractBearerToken(`Basic ${RAW_TOKEN}`), null);
  assert.equal(extractBearerToken(`Bearer pt_ext_short`), null);
  assert.equal(extractBearerToken(undefined), null);
});

test('missing, unknown and revoked tokens are rejected', async () => {
  const missing = createExtensionApi({ query: fakeQuery().query });
  assert.equal((await missing.getContext(undefined)).status, 401);

  const unknown = createExtensionApi({ query: fakeQuery({ tokenRow: null }).query });
  assert.equal((await unknown.getContext(AUTH)).status, 401);

  const revoked = createExtensionApi({
    query: fakeQuery({ tokenRow: { id: 't', user_uid: 'u', scopes_json: ['notifications:read'], revoked_at: '2026-01-01' } }).query,
  });
  assert.equal((await revoked.getContext(AUTH)).status, 401);
});

test('a token without the required scope is forbidden', async () => {
  const api = createExtensionApi({
    query: fakeQuery({ tokenRow: { id: 't', user_uid: 'u', scopes_json: ['notifications:read'], revoked_at: null } }).query,
  });
  const out = await api.clipSelection(AUTH, { subjectId: SUBJECT_ID, termId: TERM_ID, selectedText: 'hello' });
  assert.equal(out.status, 403);
});

test('context assembles the Subject -> Term -> Topic tree and unread nudges', async () => {
  const api = createExtensionApi({ query: fakeQuery().query });
  const out = await api.getContext(AUTH);
  assert.equal(out.status, 200);
  const body = out.body as any;
  assert.equal(body.curriculum.length, 1);
  assert.equal(body.curriculum[0].terms[0].topics[0].topicTitle, 'Waves');
  assert.equal(body.notifications[0].title, 'Boost Waves');
});

test('teacher clipping is owner-scoped and rejects a topic outside the token owner', async () => {
  const denied = createExtensionApi({ query: fakeQuery({ topicScope: null }).query });
  const deniedOut = await denied.clipSelection(AUTH, {
    portalRole: 'teacher',
    subjectId: SUBJECT_ID,
    termId: TERM_ID,
    topicId: TOPIC_ID,
    selectedText: 'A useful article',
  });
  assert.equal(deniedOut.status, 403);

  const { query, calls } = fakeQuery();
  const api = createExtensionApi({ query });
  const out = await api.clipSelection(AUTH, {
    portalRole: 'teacher',
    subjectId: SUBJECT_ID,
    termId: TERM_ID,
    topicId: TOPIC_ID,
    selectedText: 'A useful article',
    sourceUrl: 'https://example.com/article',
    title: 'Article',
  });
  assert.equal(out.status, 201);
  assert.equal((out.body as any).id, 'res-1');
  const insert = calls.find((call) => /INSERT INTO unit_plan_resources/.test(call.text))!;
  assert.equal(insert.params![0], 'user-1');
  assert.equal(insert.params![3], TOPIC_ID);
});

test('student clipping writes a portfolio artifact with a cited source', async () => {
  const { query, calls } = fakeQuery();
  const api = createExtensionApi({ query });
  const out = await api.clipSelection(AUTH, {
    portalRole: 'student',
    subjectId: SUBJECT_ID,
    termId: TERM_ID,
    topicId: TOPIC_ID,
    selectedText: 'Research excerpt',
    sourceUrl: 'https://example.org/research',
    title: 'Research',
  });
  assert.equal(out.status, 201);
  assert.equal((out.body as any).kind, 'student_portfolio_artifact');
  const insert = calls.find((call) => /INSERT INTO portfolio_artifacts/.test(call.text))!;
  assert.equal(insert.params![0], 'user-1');
  assert.match(String(insert.params![6]), /https:\/\/example\.org\/research/);
});

test('student clipping rejects an unknown term and a topic from another term', async () => {
  const unknownTerm = createExtensionApi({ query: fakeQuery({ termScope: null }).query });
  const out = await unknownTerm.clipSelection(AUTH, {
    portalRole: 'student',
    subjectId: SUBJECT_ID,
    termId: TERM_ID,
    selectedText: 'x',
  });
  assert.equal(out.status, 404);

  const badTopic = createExtensionApi({
    query: (async (text: string) =>
      /SELECT id FROM curriculum_topics WHERE id = /.test(text) ? { rows: [] } : fakeQuery().query(text)) as ExtensionQuery,
  });
  const topicOut = await badTopic.clipSelection(AUTH, {
    portalRole: 'student',
    subjectId: SUBJECT_ID,
    termId: TERM_ID,
    topicId: TOPIC_ID,
    selectedText: 'x',
  });
  assert.equal(topicOut.status, 404);
});

test('quick drill returns only student-safe fields', async () => {
  const api = createExtensionApi({ query: fakeQuery().query });
  const out = await api.getQuickDrill(AUTH, { termId: TERM_ID, topicId: TOPIC_ID });
  assert.equal(out.status, 200);
  const [item] = (out.body as any).items;
  assert.deepEqual(Object.keys(item).sort(), ['itemId', 'options', 'promptText', 'topic']);
  assert.equal(item.itemId, 'q1');
  assert.equal(item.options.length, 3);
});

test('minted tokens are returned once and stored only as a SHA-256 hash', async () => {
  const { query, calls } = fakeQuery();
  const api = createExtensionApi({ query, randomBytes: (size) => Buffer.alloc(size, 7) });
  const minted = await api.mintExtensionToken('user-1', '  Chrome  ');
  assert.match(minted.rawToken, /^pt_ext_[A-Za-z0-9_-]{32}$/);
  assert.equal(minted.record.label, 'Chrome');

  const insert = calls.find((call) => /INSERT INTO extension_api_tokens/.test(call.text))!;
  assert.equal(insert.params![0], 'user-1');
  assert.equal(insert.params![2], minted.rawToken.slice(0, 13));
  assert.equal(insert.params![3], hashExtensionToken(minted.rawToken));
  assert.notEqual(insert.params![3], minted.rawToken);
});

test('token listing and revocation stay owner-scoped', async () => {
  const { query, calls } = fakeQuery();
  const api = createExtensionApi({ query });
  const tokens = await api.listExtensionTokens('user-1');
  assert.equal(tokens.length, 1);
  assert.equal(tokens[0].tokenPrefix, 'pt_ext_AAAAA');

  const revoked = await api.revokeExtensionToken('user-1', TOPIC_ID);
  assert.equal(revoked.status, 200);
  const update = calls.find((call) => /UPDATE extension_api_tokens SET revoked_at/.test(call.text))!;
  assert.deepEqual(update.params, [TOPIC_ID, 'user-1']);
});
