import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { JSDOM } from 'jsdom';
import module from 'node:module';
import { normalizePermissions, type RbacActor } from '../lib/rbac.ts';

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

/**
 * Unmount inside React's act scope before removing the JSDOM globals. Without
 * this, React flushes passive effects after teardown and touches a deleted
 * `window`, which surfaces as asynchronous activity after the test ended.
 */
async function settleDom(
  act: (callback: () => Promise<void>) => Promise<void>,
  cleanup: () => void,
  dom: JSDOM,
) {
  await act(async () => {
    cleanup();
    await Promise.resolve();
  });
  teardownDom(dom);
}

function actor(role: RbacActor['role'], permissions: string[] = []): RbacActor {
  return {
    uid: `uid_${role}`,
    email: `${role}@school.edu`,
    role,
    permissions: normalizePermissions(permissions),
    isOwner: role === 'owner',
  };
}

function mockWorkspace(currentActor: RbacActor, overrides: Record<string, unknown> = {}) {
  return {
    getMyRbacSummary: async () => ({ actor: currentActor }),
    listAdminUsers: async () => ({
      actor: currentActor,
      users: [
        { userUid: 'uid_owner', email: 'owner@school.edu', displayName: 'Owner Person', username: null, role: 'owner', permissions: [], updatedAtMs: null },
        { userUid: 'uid_sub', email: 'sub@school.edu', displayName: 'Sub Person', username: 'sub', role: 'sub_admin', permissions: ['can_review_appeals'], updatedAtMs: null },
        { userUid: 'uid_member', email: 'member@school.edu', displayName: 'Member Person', username: null, role: 'member', permissions: [], updatedAtMs: null },
      ],
    }),
    listAdminAuditLogs: async () => ({
      logs: [
        { id: 'log_1', actorUid: 'uid_owner', actorRole: 'owner', targetUid: 'uid_sub', action: 'role_changed', detail: {}, createdAtMs: Date.parse('2026-04-01T10:00:00Z') },
      ],
    }),
    listAdminAppeals: async () => ({
      appeals: [
        { id: 'appeal_1', guestUid: 'guest_abc', appealText: 'Shared library Wi-Fi', approved: false, confidence: 0.9, reason: 'AI denied', status: 'decided', temporaryPassHours: null, createdAtMs: Date.parse('2026-04-01T09:00:00Z'), guestStatus: 'restricted' },
      ],
    }),
    assignUserRole: async () => ({ assignment: {} }),
    overrideAdminAppeal: async () => ({ ok: true }),
    ...overrides,
  } as any;
}

test('member sees a clean access screen and no admin data', async () => {
  const { dom, render, waitFor, cleanup, act } = await setupDom();
  const { AdminRolesPanel } = await import('./AdminRolesPanel');
  try {
    const view = render(React.createElement(AdminRolesPanel, { workspace: mockWorkspace(actor('member')) }));
    await waitFor(() => assert.match(view.container.textContent || '', /Admin access required/));
    assert.equal((view.container.textContent || '').includes('Appeals'), false);
  } finally {
    await settleDom(act, cleanup, dom);
  }
});

test('sub-admin with partial permissions renders without crashing', async () => {
  const { dom, render, waitFor, cleanup, act } = await setupDom();
  const { AdminRolesPanel } = await import('./AdminRolesPanel');
  try {
    const workspace = mockWorkspace(actor('sub_admin', ['can_review_appeals']), {
      listAdminAuditLogs: async () => {
        throw new Error('Forbidden: missing permission can_view_audit_logs.');
      },
    });
    const view = render(React.createElement(AdminRolesPanel, { workspace }));
    await waitFor(() => assert.match(view.container.textContent || '', /Shared library Wi-Fi/));
    const text = view.container.textContent || '';
    assert.match(text, /Sub Person/);
    assert.match(text, /Appeals/);
    assert.match(text, /Review & override restriction appeals/);
    assert.equal(text.includes('Audit trail'), false);
  } finally {
    await settleDom(act, cleanup, dom);
  }
});

test('admin sees appeals and the audit trail', async () => {
  const { dom, render, waitFor, cleanup, act } = await setupDom();
  const { AdminRolesPanel } = await import('./AdminRolesPanel');
  try {
    const view = render(React.createElement(AdminRolesPanel, { workspace: mockWorkspace(actor('admin')) }));
    await waitFor(() => assert.match(view.container.textContent || '', /Audit trail/));
    const text = view.container.textContent || '';
    assert.match(text, /role changed/);
    assert.match(text, /Approve & restore/);
    assert.match(text, /Deny/);
  } finally {
    await settleDom(act, cleanup, dom);
  }
});

test('owner sees the protected owner row', async () => {
  const { dom, render, waitFor, cleanup, act } = await setupDom();
  const { AdminRolesPanel } = await import('./AdminRolesPanel');
  try {
    const view = render(React.createElement(AdminRolesPanel, { workspace: mockWorkspace(actor('owner')) }));
    await waitFor(() => assert.match(view.container.textContent || '', /Owner - protected from demotion/));
    assert.match(view.container.textContent || '', /Signed in as/);
    assert.match(view.container.textContent || '', /owner/);
  } finally {
    await settleDom(act, cleanup, dom);
  }
});

test('workspace errors render a notice instead of crashing', async () => {
  const { dom, render, waitFor, cleanup, act } = await setupDom();
  const { AdminRolesPanel } = await import('./AdminRolesPanel');
  try {
    const workspace = mockWorkspace(actor('member'), {
      getMyRbacSummary: async () => {
        throw new Error('Network unavailable');
      },
    });
    const view = render(React.createElement(AdminRolesPanel, { workspace }));
    await waitFor(() => assert.match(view.container.textContent || '', /Network unavailable/));
    assert.match(view.container.textContent || '', /Admin access required/);
  } finally {
    await settleDom(act, cleanup, dom);
  }
});
