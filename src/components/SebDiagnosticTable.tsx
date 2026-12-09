import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Activity, Check, Copy, RefreshCw, ShieldAlert, Unlock, WifiOff } from 'lucide-react';

export interface SebDiagnosticPayload {
  code?: string;
  timestamp?: string;
  reconstructedUrl?: string;
  configUrl?: string;
  clientHash?: string;
  expectedHash?: string;
  expectedHashPrefix?: string;
  receivedRequestHashPrefix?: string;
  receivedConfigHashPrefix?: string;
  requireHash?: boolean;
  hasSebUserAgent?: boolean;
  hasSebReferer?: boolean;
  hasSebClientHeader?: boolean;
  isDynamicSebTicket?: boolean;
  hint?: string;
}

export interface HeartbeatSnapshot {
  status: 'checking' | 'connected' | 'degraded' | 'offline';
  latencyMs: number | null;
  lastPingAt: string | null;
  pingCount: number;
  serverHost: string;
}

interface SebDiagnosticTableProps {
  assessmentCode: string;
  reason?: string;
  configPath?: string;
  debug?: SebDiagnosticPayload | null;
  canEnableTestingBypass?: boolean;
  onEnableTestingBypass?: () => Promise<void> | void;
  heartbeatIntervalMs?: number;
}

function formatHashDisplay(value?: string): string {
  const clean = String(value || '').trim();
  if (!clean) return 'missing';
  return clean;
}

export function SebDiagnosticTable({
  assessmentCode,
  reason,
  configPath,
  debug,
  canEnableTestingBypass = false,
  onEnableTestingBypass,
  heartbeatIntervalMs = 5000,
}: SebDiagnosticTableProps) {
  const [copiedKey, setCopiedKey] = useState<string>('');
  const [bypassBusy, setBypassBusy] = useState(false);
  const [heartbeat, setHeartbeat] = useState<HeartbeatSnapshot>({
    status: 'checking',
    latencyMs: null,
    lastPingAt: null,
    pingCount: 0,
    serverHost: typeof window !== 'undefined' ? window.location.host : '',
  });
  const timerRef = useRef<number | null>(null);

  const isHashMismatch =
    debug?.code === 'URL_HASH_MISMATCH' ||
    debug?.code === 'MISSING_REQUEST_HASH' ||
    /hash mismatch|missing requesthash/i.test(String(reason || ''));

  const resolvedConfigUrl =
    debug?.configUrl ||
    (typeof window !== 'undefined' && configPath
      ? `${window.location.origin}${configPath}`
      : configPath || `/api/seb/config/${encodeURIComponent(assessmentCode || 'TEST')}`);

  const clientHash = formatHashDisplay(
    debug?.clientHash || debug?.receivedRequestHashPrefix || debug?.receivedConfigHashPrefix || 'missing',
  );
  const expectedHash = formatHashDisplay(debug?.expectedHash || debug?.expectedHashPrefix || 'not-configured');

  const sendPing = useCallback(async () => {
    const started = typeof performance !== 'undefined' ? performance.now() : Date.now();
    try {
      const url = `/api/seb/ping?code=${encodeURIComponent(assessmentCode || '')}&t=${Date.now()}`;
      const resp = await fetch(url, { method: 'GET', cache: 'no-store' });
      const elapsed = Math.max(1, Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - started));
      const data = await resp.json().catch(() => ({}));
      const stamp = new Date().toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      });
      setHeartbeat((prev) => ({
        status: resp.ok && data?.ok ? (elapsed > 1500 ? 'degraded' : 'connected') : 'degraded',
        latencyMs: elapsed,
        lastPingAt: stamp,
        pingCount: prev.pingCount + 1,
        serverHost: String(data?.host || prev.serverHost || ''),
      }));
    } catch {
      const stamp = new Date().toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      });
      setHeartbeat((prev) => ({
        status: 'offline',
        latencyMs: null,
        lastPingAt: stamp,
        pingCount: prev.pingCount + 1,
        serverHost: prev.serverHost,
      }));
    }
  }, [assessmentCode]);

  useEffect(() => {
    void sendPing();
    timerRef.current = window.setInterval(() => {
      void sendPing();
    }, heartbeatIntervalMs);
    return () => {
      if (timerRef.current !== null) {
        window.clearInterval(timerRef.current);
      }
    };
  }, [sendPing, heartbeatIntervalMs]);

  const copyValue = (key: string, text: string) => {
    if (typeof navigator === 'undefined' || !navigator.clipboard) return;
    navigator.clipboard
      .writeText(text)
      .then(() => {
        setCopiedKey(key);
        window.setTimeout(() => setCopiedKey((cur) => (cur === key ? '' : cur)), 1600);
      })
      .catch(() => {});
  };

  const copyFullReport = () => {
    const payload = {
      assessmentCode,
      errorCode: debug?.code || 'SEB_FORBIDDEN',
      reason: reason || '',
      'client-hash': clientHash,
      'expected-hash': expectedHash,
      'config-url': resolvedConfigUrl,
      verifiedUrl: debug?.reconstructedUrl || '',
      signals: {
        userAgentSeb: Boolean(debug?.hasSebUserAgent),
        bridgeHeader: Boolean(debug?.hasSebClientHeader),
        refererSeb: Boolean(debug?.hasSebReferer),
        strictHash: Boolean(debug?.requireHash),
        dynamicTicket: Boolean(debug?.isDynamicSebTicket),
      },
      heartbeat,
      capturedAt: debug?.timestamp || new Date().toISOString(),
    };
    copyValue('report', JSON.stringify(payload, null, 2));
  };

  return (
    <div
      className={`seb-diag-wrap ${isHashMismatch ? 'seb-diag-wrap--mismatch' : ''}`}
      data-testid="seb-diagnostic-table"
    >
      <div className="seb-diag-head">
        <div className="seb-diag-title">
          <ShieldAlert size={14} aria-hidden="true" />
          <span>SEB Handshake Diagnostics · {debug?.code || 'SEB_FORBIDDEN'}</span>
        </div>
        <div className="seb-diag-head-actions">
          <span
            className={`seb-heartbeat-pill seb-heartbeat--${heartbeat.status}`}
            title="Live server PING every 5 seconds"
            data-testid="seb-heartbeat-status"
          >
            {heartbeat.status === 'offline' ? (
              <WifiOff size={12} aria-hidden="true" />
            ) : (
              <Activity size={12} aria-hidden="true" />
            )}
            {heartbeat.status === 'connected'
              ? `PING OK · ${heartbeat.latencyMs}ms`
              : heartbeat.status === 'degraded'
                ? `SLOW · ${heartbeat.latencyMs ?? '—'}ms`
                : heartbeat.status === 'offline'
                  ? 'PING OFFLINE'
                  : 'PINGING…'}
          </span>
          <button
            type="button"
            className="seb-diag-icon-btn"
            onClick={() => void sendPing()}
            title="Send PING now"
            aria-label="Send diagnostic ping now"
          >
            <RefreshCw size={12} />
          </button>
          <button
            type="button"
            className="seb-diag-icon-btn"
            onClick={copyFullReport}
            title="Copy diagnostic JSON report"
            aria-label="Copy diagnostic report"
          >
            {copiedKey === 'report' ? <Check size={12} /> : <Copy size={12} />}
            <span>{copiedKey === 'report' ? 'Copied' : 'Copy log'}</span>
          </button>
        </div>
      </div>

      {reason && (
        <p className="seb-debug-reason">
          <strong>Reason:</strong> {reason}
        </p>
      )}

      <div className="seb-diag-table-scroll">
        <table
          className={`seb-diag-table ${isHashMismatch ? 'seb-diag-table--pulse' : ''}`}
          aria-label="Safe Exam Browser handshake diagnostic logs"
        >
          <thead>
            <tr>
              <th scope="col">Field</th>
              <th scope="col">Captured value</th>
              <th scope="col">Status</th>
            </tr>
          </thead>
          <tbody>
            <tr className={isHashMismatch ? 'seb-hash-row--mismatch' : undefined}>
              <td><code>client-hash</code></td>
              <td className={`seb-hash-cell ${isHashMismatch ? 'seb-hash-cell--mismatch' : ''}`}>
                <code>{clientHash}</code>
                {clientHash !== 'missing' && (
                  <button
                    type="button"
                    className="seb-copy-inline"
                    aria-label="Copy client-hash"
                    onClick={() => copyValue('client-hash', clientHash)}
                  >
                    {copiedKey === 'client-hash' ? <Check size={11} /> : <Copy size={11} />}
                  </button>
                )}
              </td>
              <td>
                <span className={`seb-diag-badge ${isHashMismatch ? 'error' : 'ok'}`}>
                  {isHashMismatch ? 'MISMATCH' : 'RECEIVED'}
                </span>
              </td>
            </tr>
            <tr>
              <td><code>expected-hash</code></td>
              <td className="seb-hash-cell">
                <code>{expectedHash}</code>
                {expectedHash !== 'not-configured' && expectedHash !== 'none' && (
                  <button
                    type="button"
                    className="seb-copy-inline"
                    aria-label="Copy expected-hash"
                    onClick={() => copyValue('expected-hash', expectedHash)}
                  >
                    {copiedKey === 'expected-hash' ? <Check size={11} /> : <Copy size={11} />}
                  </button>
                )}
              </td>
              <td>
                <span className="seb-diag-badge neutral">
                  {debug?.requireHash ? 'STRICT ON' : 'FALLBACK'}
                </span>
              </td>
            </tr>
            <tr>
              <td><code>config-url</code></td>
              <td className="seb-hash-cell">
                <code>{resolvedConfigUrl}</code>
                <button
                  type="button"
                  className="seb-copy-inline"
                  aria-label="Copy config-url"
                  onClick={() => copyValue('config-url', resolvedConfigUrl)}
                >
                  {copiedKey === 'config-url' ? <Check size={11} /> : <Copy size={11} />}
                </button>
              </td>
              <td>
                <span className="seb-diag-badge neutral">PLIST</span>
              </td>
            </tr>
            {debug?.reconstructedUrl && (
              <tr>
                <td><code>verified-url</code></td>
                <td className="seb-hash-cell"><code>{debug.reconstructedUrl}</code></td>
                <td>
                  <span className="seb-diag-badge neutral">HTTPS</span>
                </td>
              </tr>
            )}
            <tr>
              <td><code>heartbeat</code></td>
              <td className="seb-hash-cell">
                <span>
                  {heartbeat.status === 'connected'
                    ? `Active session · #${heartbeat.pingCount} · ${heartbeat.latencyMs}ms · ${heartbeat.lastPingAt || 'now'}`
                    : heartbeat.status === 'offline'
                      ? `Unreachable · #${heartbeat.pingCount} · ${heartbeat.lastPingAt || 'now'}`
                      : `Checking connectivity (${Math.round(heartbeatIntervalMs / 1000)}s interval)…`}
                  {heartbeat.serverHost ? ` · ${heartbeat.serverHost}` : ''}
                </span>
              </td>
              <td>
                <span
                  className={`seb-diag-badge ${
                    heartbeat.status === 'connected'
                      ? 'ok'
                      : heartbeat.status === 'offline'
                        ? 'error'
                        : 'warn'
                  }`}
                >
                  {heartbeat.status === 'connected'
                    ? 'LIVE'
                    : heartbeat.status === 'offline'
                      ? 'OFFLINE'
                      : 'PING'}
                </span>
              </td>
            </tr>
            <tr>
              <td><code>signals</code></td>
              <td className="seb-hash-cell">
                <span>
                  UA:{debug?.hasSebUserAgent ? 'yes' : 'no'} · Bridge:{debug?.hasSebClientHeader ? 'yes' : 'no'} ·
                  Referer:{debug?.hasSebReferer ? 'yes' : 'no'} · Ticket:{debug?.isDynamicSebTicket ? 'yes' : 'no'}
                </span>
              </td>
              <td>
                <span className={`seb-diag-badge ${debug?.hasSebUserAgent ? 'ok' : 'warn'}`}>
                  {debug?.hasSebUserAgent ? 'SEB UA' : 'BROWSER'}
                </span>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      {debug?.hint && (
        <p className="seb-diag-hint">{debug.hint}</p>
      )}

      {canEnableTestingBypass && onEnableTestingBypass && (
        <div className="seb-diag-bypass-row">
          <button
            type="button"
            className="button secondary small"
            disabled={bypassBusy}
            onClick={async () => {
              setBypassBusy(true);
              try {
                await onEnableTestingBypass();
              } finally {
                setBypassBusy(false);
              }
            }}
          >
            <Unlock size={13} />{' '}
            {bypassBusy ? 'Enabling bypass…' : 'Teacher Bypass: Allow Standard Browser & Retry'}
          </button>
        </div>
      )}
    </div>
  );
}
