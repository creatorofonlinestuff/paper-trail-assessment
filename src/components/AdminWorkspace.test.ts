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
    listAdminAuditLogs: async () => ({ logs: [] }),
    listAdminAppeals: async () => ({ appeals: [] }),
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
    assignUserRole: async () => ({ assignment: {} }),
    overrideAdminAppeal: async () => ({ ok: true }),
    unlockSecurityVault: async () => ({ ok: true }),
    ...overrides,
  } as any;
}

test('demo preview opens the full admin workspace without RBAC access', async () => {
  const { dom, render, waitFor, cleanup } = await setupDom();
  const { AdminWorkspace } = await import('./AdminWorkspace');
  try {
    const view = render(React.createElement(AdminWorkspace, { workspace: mockWorkspace(actor('member')), demo: true }));
    await waitFor(() => assert.match(view.container.textContent || '', /Admin workspace/));
    const text = view.container.textContent || '';
    assert.match(text, /Demo preview/);
    assert.match(text, /Amara Osei/);
    assert.match(text, /People & roles/);
    assert.match(text, /Appeals & integrity/);
    assert.match(text, /Exam vault/);
    assert.match(text, /Insights & health/);
  } finally {
    cleanup();
    teardownDom(dom);
  }
});

test('demo appeals show the calm edit-history advisory and audit trail', async () => {
  const { dom, render, waitFor, cleanup, fireEvent } = await setupDom();
  const { AdminWorkspace } = await import('./AdminWorkspace');
  try {
    const view = render(React.createElement(AdminWorkspace, { workspace: mockWorkspace(actor('member')), demo: true }));
    const appealsTab = await waitFor(() => {
      const button = [...view.container.querySelectorAll('button')].find((entry) => /Appeals & integrity/.test(entry.textContent || ''));
      assert.ok(button);
      return button as HTMLButtonElement;
    });
    fireEvent.click(appealsTab);
    await waitFor(() => assert.match(view.container.textContent || '', /Edit history advisory/));
    const text = view.container.textContent || '';
    assert.match(text, /advisory note for teacher review, not an accusation|consistent with earlier work/i);
    assert.match(text, /Audit trail/);
    assert.match(text, /Approve & restore/);
    assert.match(text, /Deny/);
  } finally {
    cleanup();
    teardownDom(dom);
  }
});

test('member without demo sees the access screen and no admin data', async () => {
  const { dom, render, waitFor, cleanup } = await setupDom();
  const { AdminWorkspace } = await import('./AdminWorkspace');
  try {
    const view = render(React.createElement(AdminWorkspace, { workspace: mockWorkspace(actor('member')) }));
    await waitFor(() => assert.match(view.container.textContent || '', /Admin access required/));
    assert.equal((view.container.textContent || '').includes('Ada Admin'), false);
  } finally {
    cleanup();
    teardownDom(dom);
  }
});

test('admin sees people, vaults and the system health strip', async () => {
  const { dom, render, waitFor, cleanup, fireEvent } = await setupDom();
  const { AdminWorkspace } = await import('./AdminWorkspace');
  try {
    const view = render(React.createElement(AdminWorkspace, { workspace: mockWorkspace(actor('admin')) }));
    await waitFor(() => assert.match(view.container.textContent || '', /Ada Admin/));
    const vaultTab = [...view.container.querySelectorAll('button')].find((entry) => /Exam vault/.test(entry.textContent || '')) as HTMLButtonElement;
    fireEvent.click(vaultTab);
    await waitFor(() => assert.match(view.container.textContent || '', /Biology Midterm/));
    assert.match(view.container.textContent || '', /AES-256-GCM/);
    assert.equal((view.container.textContent || '').includes('PT-7K2M-QD9X'), false);

    const healthTab = [...view.container.querySelectorAll('button')].find((entry) => /Insights & health/.test(entry.textContent || '')) as HTMLButtonElement;
    fireEvent.click(healthTab);
    await waitFor(() => assert.match(view.container.textContent || '', /system health/i));
    const text = view.container.textContent || '';
    for (const engine of ['TypeScript', 'Go', 'Python', 'Rust / Wasm', 'Java', 'Storage']) {
      assert.match(text, new RegExp(engine.replace('/', '\\/')));
    }
    assert.match(text, /How this is calculated/);
    assert.match(text, /Average score/);
    assert.match(text, /71%/);
    assert.match(text, /Criterion A/);
    assert.equal(text.includes('Test consistency'), false);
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

test('demo role changes persist through safeLocalStore', async () => {
  const { dom, render, waitFor, cleanup, fireEvent } = await setupDom();
  const { AdminWorkspace } = await import('./AdminWorkspace');
  try {
    const view = render(React.createElement(AdminWorkspace, { workspace: mockWorkspace(actor('member')), demo: true }));
    await waitFor(() => assert.match(view.container.textContent || '', /Theo Marsh/));
    const select = view.container.querySelector('select') as HTMLSelectElement;
    fireEvent.change(select, { target: { value: 'sub_admin' } });
    const save = [...view.container.querySelectorAll('button')].find((entry) => /Save/.test(entry.textContent || '')) as HTMLButtonElement;
    fireEvent.click(save);
    await waitFor(() => assert.match(view.container.textContent || '', /Preview updated/));
    const stored = dom.window.localStorage.getItem('papertrail:admin-demo:v1') || '';
    assert.match(stored, /sub_admin/);
  } finally {
    cleanup();
    teardownDom(dom);
  }
});
