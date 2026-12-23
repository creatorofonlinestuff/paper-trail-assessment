import React, { useEffect } from 'react';
import {
  accessiblePortals,
  canAccessPortal,
  portalBadge,
  resolveWorkspaceCapabilities,
  type PortalTabId,
  type WorkspaceIdentity,
} from '../../lib/workspaceAccess';
import { Badge } from '../ui/pt-ui';
import { SmartSuggestionsBar, type StoredNotificationItem } from './SmartSuggestionsBar';

export interface WorkspaceUser extends WorkspaceIdentity {
  userId: string;
  displayName: string;
}

export interface WorkspaceShellProps {
  user: WorkspaceUser;
  activePortal: PortalTabId;
  onChangePortal: (next: PortalTabId) => void;
  notifications: readonly StoredNotificationItem[];
  onMarkAllNotificationsRead: () => void;
  onNavigateNotification: (notification: StoredNotificationItem) => void;
  sandbox?: boolean;
  children: React.ReactNode;
}

const PORTAL_LABELS: Record<PortalTabId, string> = {
  student: 'Student',
  teacher: 'Teacher',
  admin: 'Admin',
  it: 'IT & Technicalities',
};

const ALL_PORTALS: PortalTabId[] = ['student', 'teacher', 'admin', 'it'];

export function WorkspaceShell({
  user,
  activePortal,
  onChangePortal,
  notifications,
  onMarkAllNotificationsRead,
  onNavigateNotification,
  sandbox = false,
  children,
}: WorkspaceShellProps) {
  const capabilities = resolveWorkspaceCapabilities(user);
  const portals = sandbox ? ALL_PORTALS : accessiblePortals(capabilities);

  useEffect(() => {
    if (!sandbox && !canAccessPortal(activePortal, capabilities)) {
      onChangePortal('student');
    }
  }, [activePortal, sandbox, capabilities.isAdmin, capabilities.isItStaff, onChangePortal]);

  return (
    <div className="pt-workspace-shell">
      <header className="pt-workspace-topbar">
        <div className="pt-workspace-brand">
          <span className="pt-workspace-wordmark">Papertrail</span>
          <span className="pt-workspace-tagline">TEA · Curriculum &amp; Assessment</span>
        </div>

        <nav className="pt-workspace-portals" aria-label="Workspace portals">
          {portals.map((portal) => {
            const badge = portalBadge(portal);
            return (
              <button
                key={portal}
                type="button"
                className={`pt-workspace-portal${activePortal === portal ? ' is-active' : ''}`}
                aria-current={activePortal === portal ? 'page' : undefined}
                onClick={() => onChangePortal(portal)}
              >
                {PORTAL_LABELS[portal]}
                {badge && <span className="pt-workspace-portal-badge">{badge}</span>}
              </button>
            );
          })}
        </nav>

        <div className="pt-workspace-user">
          <Badge tone={capabilities.isAdmin ? 'accent' : 'neutral'}>
            {capabilities.isAdmin ? 'Admin' : capabilities.isItStaff ? 'IT staff' : 'Member'}
          </Badge>
          <span>{user.displayName}</span>
        </div>
      </header>

      <SmartSuggestionsBar
        notifications={notifications}
        onMarkAllRead={onMarkAllNotificationsRead}
        onNavigate={onNavigateNotification}
      />

      <main className="pt-workspace-main" aria-label={`${PORTAL_LABELS[activePortal]} portal`}>
        {children}
      </main>
    </div>
  );
}
