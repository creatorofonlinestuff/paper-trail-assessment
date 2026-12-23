import React, { useState } from 'react';
import { ChevronDown, ShieldAlert, ShieldCheck } from 'lucide-react';
import { Badge } from '../ui/pt-ui';
import {
  flightIntegrityLabel,
  type FlightIntegritySummary,
} from '../../lib/flightRecorder/integritySummary';

export interface FlightIntegrityBadgeProps {
  integrity: FlightIntegritySummary;
  onRefresh?: () => void;
}

function toneFor(status: FlightIntegritySummary['status']): 'success' | 'warning' | 'danger' | 'neutral' {
  if (status === 'VERIFIED') return 'success';
  if (status === 'DIVERGENT') return 'warning';
  if (status === 'TAMPERED') return 'danger';
  return 'neutral';
}

export function FlightIntegrityBadge({ integrity, onRefresh }: FlightIntegrityBadgeProps) {
  const [open, setOpen] = useState(false);
  return (
    <div className="pt-flight-badge">
      <button
        type="button"
        className="pt-flight-badge-pill"
        aria-expanded={open}
        aria-controls="flight-integrity-drawer"
        onClick={() => setOpen((value) => !value)}
      >
        {integrity.status === 'TAMPERED' ? <ShieldAlert size={14} /> : <ShieldCheck size={14} />}
        <Badge tone={toneFor(integrity.status)}>{integrity.status}</Badge>
        <span>{flightIntegrityLabel(integrity)}</span>
        {integrity.pasteBurstCount > 0 && (
          <span className="pt-flight-badge-flag">
            {integrity.pasteBurstCount} paste burst{integrity.pasteBurstCount === 1 ? '' : 's'}
          </span>
        )}
        <ChevronDown size={14} aria-hidden="true" />
      </button>

      {open && (
        <div
          id="flight-integrity-drawer"
          className="pt-flight-badge-drawer"
          role="region"
          aria-label="Attempt integrity details"
        >
          <dl>
            <div>
              <dt>Status</dt>
              <dd>{integrity.status}</dd>
            </div>
            <div>
              <dt>Events</dt>
              <dd>{integrity.eventCount}</dd>
            </div>
            <div>
              <dt>Paste bursts</dt>
              <dd>{integrity.pasteBurstCount}</dd>
            </div>
            <div>
              <dt>Background switches</dt>
              <dd>{integrity.blurCount}</dd>
            </div>
            <div>
              <dt>Verified</dt>
              <dd>{integrity.verifiedAtIso ? new Date(integrity.verifiedAtIso).toLocaleString() : 'Not yet'}</dd>
            </div>
            <div>
              <dt>Chain head</dt>
              <dd>
                <code>{integrity.headHash ? integrity.headHash.slice(0, 16) : 'None'}</code>
              </dd>
            </div>
          </dl>
          {onRefresh && (
            <button type="button" className="pt-secondary-button" onClick={onRefresh}>
              Refresh
            </button>
          )}
        </div>
      )}
    </div>
  );
}
