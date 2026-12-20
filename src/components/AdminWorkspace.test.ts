import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { JSDOM } from 'jsdom';
import module from 'node:module';
import type { RbacActor } from '../lib/rbac.ts';

// UI.tsx pulls in image assets; Node cannot load binary assets, so stub them.
module.registerHooks({
  load(url, context, nextLoad) {
    if (/\.(jpg|jpeg|png|gif|svg|webp)$/i.test(url)) {
      return { format: 'module', source: 'export default "";', shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});

async function setupDom() {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' });
  const g = globalThis as any;
  g.window = dom.window;
  g.document = dom.window.document;
  Object.defineProperty(g, 'navigator', { value: dom.window.navigator, configurable: true });
  g.HTMLElement = dom.window.HTMLElement;
  g.HTMLInputElement = dom.window.HTMLInputElement;
  g.Node = dom.window.Node;
  g.Event = dom.window.Event;
  g.MouseEvent = dom.window.MouseEvent;
  g.KeyboardEvent = dom.window.KeyboardEvent;
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  g.IS_REACT_ACT_ENVIRONMENT = true;
  const rtl = await import('@testing-library/react');
  return { dom, ...rtl };
}

function teardownDom(dom: JSDOM) {
  dom.window.close();
  const g = globalThis as any;
  for (const key of ['window', 'document', 'navigator', 'HTMLElement', 'HTMLInputElement', 'Node', 'Event', 'MouseEvent', 'KeyboardEvent', 'getComputedStyle', 'IS_REACT_ACT_ENVIRONMENT']) {
    try {
      delete g[key];
    } catch {}
  }
}

function actor(role: RbacActor['role']): RbacActor {
  return {
    uid: `uid_${role}`,
    email: `${role}@school.edu`,
    role,
    permissions: [],
    isOwner: role === 'owner',
  };
}

function mockWorkspace(currentActor: RbacActor, overrides: Record<string, unknown> = {}) {
  return {
    getMyRbacSummary: async () => ({ actor: currentActor }),
    listAdminUsers: async () => ({
      actor: currentActor,
      users: [
        { userUid: 'uid_admin', email: 'admin@school.edu', displayName: 'Ada Admin', username: 'ada', role: 'admin', permissions: [], updatedAtMs: null },
        { userUid: 'uid_member', email: 'member@school.edu', displayName: 'Milo Member', username: null, role: 'member', permissions: [], updatedAtMs: null },
      ],
    }),
    listAdminAuditLogs: async () => ({
      logs: [
        { id: 'log_1', actorUid: 'uid_owner', actorRole: 'owner', targetUid: 'uid_member', action: 'role_changed', detail: {}, createdAtMs: Date.parse('2026-04-01T10:00:00Z') },
      ],
    }),
    listAdminAppeals: async () => ({
      appeals: [
        {
          id: 'appeal_1',
          guestUid: 'guest_abc',
          appealText: 'The browser restarted mid-essay and I lost twelve minutes. Please let me finish.',
          approved: false,
          confidence: 0.9,
          reason: 'Session overlap detected.',
          status: 'decided',
          temporaryPassHours: null,
          createdAtMs: Date.parse('2026-04-01T09:00:00Z'),
          guestStatus: 'restricted',
          revisions: ['Draft at 09:12', 'Draft at 09:26', 'Draft at 09:41 - browser restarted'],
        },
      ],
    }),
    listSecurityVaults: async () => ({
      vaults: [{ id: 'vault_1', label: 'Biology Midterm', assessmentId: 'a1', algorithm: 'AES-256-GCM', createdAtMs: Date.now() }],
    }),
    getTeacherAnalytics: async () => ({
      summary: {
        assessmentCount: 2,
        submittedCount: 8,
        gradedCount: 6,
        averagePercent: 71,
        sampleConfidence: { level: 'emerging', cautionNote: 'Small sample - treat trends as directional.' },
      },
      distribution: [
        { range: '0-39%', min: 0, max: 39, count: 1 },
        { range: '40-54%', min: 40, max: 54, count: 1 },
        { range: '55-69%', min: 55, max: 69, count: 2 },
        { range: '70-84%', min: 70, max: 84, count: 1 },
        { range: '85-100%', min: 85, max: 100, count: 1 },
      ],
      byCriterion: [
        { name: 'Criterion A', average_percent: 64, entries: 6 },
        { name: 'Criterion B', average_percent: 78, entries: 6 },
      ],
      questionHeatmap: [
        { assessment_title: 'Biology Midterm', label: 'Q4', prompt: 'Explain osmosis across the membrane.', average_percent: 38, subject: 'Biology' },
      ],
    }),
    listAdminInvites: async () => ({
      invites: [
        {
          id: 'invite_1',
          role: 'member',
          permissions: [],
          createdBy: 'uid_admin',
          createdAtMs: Date.parse('2026-04-01T08:00:00Z'),
          expiresAtMs: Date.parse('2026-04-04T08:00:00Z'),
          usedBy: null,
          usedAtMs: null,
          revokedAtMs: null,
          note: 'New history teacher',
        },
      ],
    }),
    getAdminAuditLedger: async () => ({
      head: '0'.repeat(64),
      merkleRoot: 'f'.repeat(64),
      valid: true,
      brokenAtIndex: null,
      entries: [],
    }),
    createAdminInvite: async () => ({
      invite: { id: 'invite_2', role: 'member', permissions: [], createdBy: 'uid_admin', createdAtMs: Date.now(), expiresAtMs: Date.now() + 1000, note: '' },
      code: 'PT-ABCD-EFGH-JKMN',
    }),
    revokeAdminInvite: async () => ({ ok: true, inviteId: 'invite_1' }),
    redeemAdminInvite: async () => ({ ok: true, assignment: {} }),
    assignUserRole: async () => ({ assignment: {} }),
    overrideAdminAppeal: async () => ({ ok: true }),
    unlockSecurityVault: async () => ({ ok: true }),
    ...overrides,
  } as any;
}

function tab(container: HTMLElement, pattern: RegExp): HTMLButtonElement {
  const button = [...container.querySelectorAll('button')].find((entry) => pattern.test(entry.textContent || ''));
  assert.ok(button, `expected a button matching ${pattern}`);
  return button as HTMLButtonElement;
}

test('member sees the access screen and no admin data', async () => {
  const { dom, render, waitFor, cleanup } = await setupDom();
  const { AdminWorkspace } = await import('./AdminWorkspace');
  try {
    const view = render(React.createElement(AdminWorkspace, { workspace: mockWorkspace(actor('member')) }));
    await waitFor(() => assert.match(view.container.textContent || '', /Admin access required/));
    assert.equal((view.container.textContent || '').includes('Ada Admin'), false);
    assert.equal((view.container.textContent || '').includes('Demo'), false);
  } finally {
    cleanup();
    teardownDom(dom);
  }
});

test('admin sees real people, vaults and analytics-only insights', async () => {
  const { dom, render, waitFor, cleanup, fireEvent } = await setupDom();
  const { AdminWorkspace } = await import('./AdminWorkspace');
  try {
    const view = render(React.createElement(AdminWorkspace, { workspace: mockWorkspace(actor('admin')) }));
    await waitFor(() => assert.match(view.container.textContent || '', /Ada Admin/));

    fireEvent.click(tab(view.container, /Exam vault/));
    await waitFor(() => assert.match(view.container.textContent || '', /Biology Midterm/));
    assert.match(view.container.textContent || '', /AES-256-GCM/);
    assert.equal((view.container.textContent || '').includes('PT-7K2M-QD9X'), false);

    fireEvent.click(tab(view.container, /Insights & health/));
    await waitFor(() => assert.match(view.container.textContent || '', /system health/i));
    const text = view.container.textContent || '';
    for (const engine of ['TypeScript', 'Go', 'Python', 'Rust / Wasm', 'Java', 'Storage']) {
      assert.match(text, new RegExp(engine.replace('/', '\\/')));
    }
    assert.match(text, /Average score/);
    assert.match(text, /71%/);
    assert.match(text, /Criterion A/);
    assert.match(text, /How this is calculated/);
    assert.equal(text.includes('Test consistency'), false);
  } finally {
    cleanup();
    teardownDom(dom);
  }
});

test('appeals show the calm advisory, audit trail and merkle fingerprint', async () => {
  const { dom, render, waitFor, cleanup, fireEvent } = await setupDom();
  const { AdminWorkspace } = await import('./AdminWorkspace');
  try {
    const view = render(React.createElement(AdminWorkspace, { workspace: mockWorkspace(actor('admin')) }));
    await waitFor(() => assert.match(view.container.textContent || '', /Ada Admin/));
    fireEvent.click(tab(view.container, /Appeals & integrity/));
    await waitFor(() => assert.match(view.container.textContent || '', /Edit history advisory/));
    const text = view.container.textContent || '';
    assert.match(text, /advisory note for teacher review, not an accusation|consistent with earlier work/i);
    assert.match(text, /Audit trail/);
    assert.match(text, /role changed/);
    assert.match(text, /Approve & restore/);
    assert.match(text, /Deny/);
    await waitFor(() => assert.match(view.container.textContent || '', /Revision chain fingerprint/));
  } finally {
    cleanup();
    teardownDom(dom);
  }
});

test('admin generates a single-use invite and sees the Merkle ledger badge', async () => {
  const { dom, render, waitFor, cleanup, fireEvent } = await setupDom();
  const { AdminWorkspace } = await import('./AdminWorkspace');
  try {
    const view = render(React.createElement(AdminWorkspace, { workspace: mockWorkspace(actor('admin')) }));
    await waitFor(() => assert.match(view.container.textContent || '', /New history teacher/));
    assert.match(view.container.textContent || '', /Merkle ledger verified/);
    fireEvent.click(tab(view.container, /Generate invite/));
    await waitFor(() => assert.match(view.container.textContent || '', /PT-ABCD-EFGH-JKMN/));
  } finally {
    cleanup();
    teardownDom(dom);
  }
});

test('an invite never demotes: member sees the redeem card on the access screen', async () => {
  const { dom, render, waitFor, cleanup } = await setupDom();
  const { AdminWorkspace } = await import('./AdminWorkspace');
  try {
    const view = render(React.createElement(AdminWorkspace, { workspace: mockWorkspace(actor('member')) }));
    await waitFor(() => assert.match(view.container.textContent || '', /Have an invite code/));
    assert.match(view.container.textContent || '', /Redeem invite/);
  } finally {
    cleanup();
    teardownDom(dom);
  }
});

test('a failed role change lands in the local outbox instead of being lost', async () => {
  const { dom, render, waitFor, cleanup, fireEvent } = await setupDom();
  const { AdminWorkspace } = await import('./AdminWorkspace');
  try {
    const workspace = mockWorkspace(actor('admin'), {
      assignUserRole: async () => {
        throw new Error('Network unavailable');
      },
    });
    const view = render(React.createElement(AdminWorkspace, { workspace }));
    await waitFor(() => assert.match(view.container.textContent || '', /Milo Member/));
    const saveButtons = [...view.container.querySelectorAll('button')].filter((entry) => /Save/.test(entry.textContent || ''));
    // Ada Admin is protected from peer modification; the member row is editable.
    fireEvent.click(saveButtons[saveButtons.length - 1]);
    await waitFor(() => assert.match(view.container.textContent || '', /local outbox/));
    assert.match(view.container.textContent || '', /Local outbox/);
    const stored = dom.window.localStorage.getItem('papertrail:admin-outbox:v1') || '';
    assert.match(stored, /role_change/);
  } finally {
    cleanup();
    teardownDom(dom);
  }
});
