import React, { useState } from 'react';
import { Badge } from '../ui/pt-ui';
import type { SmartNotificationDraft } from '../../lib/psychometrics/adaptiveBootstrap';

export interface StoredNotificationItem extends SmartNotificationDraft {
  id: string;
  isRead: boolean;
  createdAtIso: string;
}

export interface SmartSuggestionsBarProps {
  notifications: readonly StoredNotificationItem[];
  onMarkAllRead: () => void;
  onNavigate: (notification: StoredNotificationItem) => void;
  defaultOpen?: boolean;
}

export function SmartSuggestionsBar({
  notifications,
  onMarkAllRead,
  onNavigate,
  defaultOpen = false,
}: SmartSuggestionsBarProps) {
  const [open, setOpen] = useState(defaultOpen);
  const unread = notifications.filter((item) => !item.isRead).length;

  return (
    <section className="pt-smart-suggestions" aria-label="Smart suggestions">
      <div className="pt-smart-suggestions-head">
        <div className="pt-smart-suggestions-title">
          <strong>Smart suggestions</strong>
          <Badge tone={unread > 0 ? 'accent' : 'neutral'}>{unread} unread</Badge>
        </div>
        <div className="pt-smart-suggestions-actions">
          {unread > 0 && (
            <button type="button" className="pt-link-button" onClick={onMarkAllRead}>
              Mark all read
            </button>
          )}
          <button
            type="button"
            className="pt-link-button"
            aria-expanded={open}
            aria-controls="smart-suggestions-list"
            onClick={() => setOpen((value) => !value)}
          >
            {open ? 'Hide' : 'Show'}
          </button>
        </div>
      </div>

      {open && (
        <div id="smart-suggestions-list" className="pt-smart-suggestions-grid">
          {notifications.length === 0 ? (
            <p className="pt-muted">All caught up across your terms, portfolios and grading queues.</p>
          ) : (
            notifications.map((item) => (
              <article key={item.id} className={`pt-suggestion-card${item.isRead ? ' is-read' : ''}`}>
                <div className="pt-suggestion-meta">
                  <Badge tone={item.portalTarget === 'teacher' ? 'info' : 'neutral'}>{item.portalTarget}</Badge>
                  {!item.isRead && <Badge tone="accent">New</Badge>}
                </div>
                <h3>{item.title}</h3>
                <p>{item.body}</p>
                <button type="button" className="pt-link-button" onClick={() => onNavigate(item)}>
                  Open in {item.portalTarget} portal
                </button>
              </article>
            ))
          )}
        </div>
      )}
    </section>
  );
}
