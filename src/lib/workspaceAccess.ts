/**
 * Workspace portal access for the dual-portal shell.
 *
 * Every authenticated user can open both the Student and Teacher portals.
 * Admin is reserved for institution admins; IT is reserved for IT staff and
 * admins. Sandbox overrides are only honoured when the caller explicitly
 * enables sandbox mode.
 */

export type PortalTabId = 'student' | 'teacher' | 'admin' | 'it';

export interface WorkspaceCapabilities {
  isAdmin: boolean;
  isItStaff: boolean;
}

export interface WorkspaceIdentity {
  role?: string | null;
  isAdmin?: boolean | null;
  isItStaff?: boolean | null;
}

const PORTAL_ORDER: PortalTabId[] = ['student', 'teacher', 'admin', 'it'];

export function resolveWorkspaceCapabilities(identity: WorkspaceIdentity): WorkspaceCapabilities {
  const role = String(identity.role ?? '').trim().toLowerCase();
  const isAdmin = Boolean(identity.isAdmin) || role === 'admin' || role === 'owner';
  return {
    isAdmin,
    isItStaff: isAdmin || Boolean(identity.isItStaff),
  };
}

export function canAccessPortal(tab: PortalTabId, capabilities: WorkspaceCapabilities): boolean {
  if (tab === 'admin') return capabilities.isAdmin;
  if (tab === 'it') return capabilities.isItStaff || capabilities.isAdmin;
  return true;
}

export function accessiblePortals(capabilities: WorkspaceCapabilities): PortalTabId[] {
  return PORTAL_ORDER.filter((tab) => canAccessPortal(tab, capabilities));
}

export function resolveInitialPortalTab(input: {
  capabilities: WorkspaceCapabilities;
  requested?: string | null;
  sandbox?: boolean;
  fallback?: PortalTabId;
}): PortalTabId {
  const fallback = input.fallback ?? 'student';
  const requested = String(input.requested ?? '').trim() as PortalTabId;
  const isValid = PORTAL_ORDER.includes(requested);

  if (input.sandbox && isValid) return requested;
  if (isValid && canAccessPortal(requested, input.capabilities)) return requested;
  return fallback;
}

/** Plain-English badge for the reserved tabs. */
export function portalBadge(tab: PortalTabId): string | null {
  if (tab === 'admin') return 'Reserved';
  if (tab === 'it') return 'Tech';
  return null;
}
