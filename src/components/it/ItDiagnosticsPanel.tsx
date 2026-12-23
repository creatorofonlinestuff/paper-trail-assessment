import React, { useState } from 'react';
import { Badge, StatTile, TBody, TD, TH, THead, TR, Table } from '../ui/pt-ui';

export interface SystemHealthSnapshot {
  ok: boolean;
  database: 'ready' | 'degraded' | 'offline';
  engine: string;
  schemaVersion: number;
  activeProviders: readonly string[];
  calibrationQueueDepth: number;
  lastCheckedIso: string;
}

export interface ExtensionTokenSummary {
  id: string;
  label: string;
  tokenPrefix: string;
  scopes: readonly string[];
  lastUsedAtIso: string | null;
  createdAtIso: string;
}

export interface ItDiagnosticsPanelProps {
  health: SystemHealthSnapshot;
  tokens: readonly ExtensionTokenSummary[];
  onRefreshHealth: () => Promise<void> | void;
  onMintExtensionToken: (label: string) => Promise<{ rawToken: string; record: ExtensionTokenSummary }>;
  onRevokeExtensionToken: (tokenId: string) => Promise<void> | void;
  onExportDiagnosticsJson: () => void;
  protectedLinks?: React.ReactNode;
}

export function ItDiagnosticsPanel({
  health,
  tokens,
  onRefreshHealth,
  onMintExtensionToken,
  onRevokeExtensionToken,
  onExportDiagnosticsJson,
  protectedLinks,
}: ItDiagnosticsPanelProps) {
  const [tokenLabel, setTokenLabel] = useState('Chrome MV3 Companion');
  const [mintedSecret, setMintedSecret] = useState<string | null>(null);
  const [isMinting, setIsMinting] = useState(false);
  const [copied, setCopied] = useState(false);

  async function handleMint(event: React.FormEvent) {
    event.preventDefault();
    setIsMinting(true);
    setCopied(false);
    try {
      const created = await onMintExtensionToken(tokenLabel.trim() || 'Chrome Extension');
      setMintedSecret(created.rawToken);
    } finally {
      setIsMinting(false);
    }
  }

  async function copySecret() {
    if (!mintedSecret || typeof navigator === 'undefined' || !navigator.clipboard) return;
    await navigator.clipboard.writeText(mintedSecret);
    setCopied(true);
  }

  const healthTone = health.ok ? 'success' : health.database === 'offline' ? 'danger' : 'warning';

  return (
    <section className="pt-it-console" aria-labelledby="it-console-heading">
      <header className="pt-it-console-head">
        <div>
          <div className="eyebrow">RESERVED CAPABILITY · IT / ADMIN</div>
          <h1 id="it-console-heading">IT &amp; Technicalities</h1>
          <p>
            Database health, saved-data version, calibration telemetry, and the Chrome extension token bridge.
          </p>
        </div>
        <div className="pt-it-console-actions">
          <button type="button" className="pt-secondary-button" onClick={() => void onRefreshHealth()}>
            Run health probe
          </button>
          <button type="button" className="pt-primary-button" onClick={onExportDiagnosticsJson}>
            Export diagnostics JSON
          </button>
        </div>
      </header>

      <div className="pt-stat-grid">
        <StatTile
          label="Database"
          value={`${health.engine} · ${health.database}`}
          hint={health.ok ? 'Healthy' : 'Attention required'}
          tone={health.ok ? 'success' : health.database === 'offline' ? 'danger' : 'warning'}
        />
        <StatTile
          label="Data version"
          value={`v${health.schemaVersion}`}
          hint="Curriculum terms, adaptive bank, portfolios"
          tone="accent"
        />
        <StatTile
          label="Calibration queue"
          value={`${health.calibrationQueueDepth} pending`}
          hint="2D MIRT drift and ETS DIF audit worker"
        />
        <StatTile
          label="AI providers"
          value={health.activeProviders.length ? health.activeProviders.join(', ') : 'Deterministic fallback'}
          hint={`Checked ${health.lastCheckedIso}`}
        />
      </div>

      <div className="pt-schema-audit">
        <div>
          <h2>Database structure audit</h2>
          <p>
            Tracked database version · expected <code>v{health.schemaVersion}</code>
          </p>
        </div>
        <Badge tone={healthTone}>{health.schemaVersion >= 15 ? 'Up to date' : 'Migration required'}</Badge>
      </div>

      <div className="pt-token-manager">
        <div className="pt-token-manager-head">
          <div>
            <h2>Chrome extension API tokens</h2>
            <p>
              Tokens are stored as SHA-256 hashes and scoped to your user ID for the{' '}
              <code>/api/ext/v1/</code> bridge.
            </p>
          </div>
          <Badge tone="info">{tokens.length} active</Badge>
        </div>

        <form className="pt-token-form" onSubmit={handleMint}>
          <label htmlFor="extension-token-label">Token label</label>
          <input
            id="extension-token-label"
            value={tokenLabel}
            maxLength={64}
            onChange={(event) => setTokenLabel(event.target.value)}
          />
          <button type="submit" className="pt-primary-button" disabled={isMinting}>
            {isMinting ? 'Generating…' : 'Generate token'}
          </button>
        </form>

        {mintedSecret && (
          <div className="pt-token-reveal" role="status">
            <p>Copy this token now. It is not shown again.</p>
            <code>{mintedSecret}</code>
            <button type="button" className="pt-secondary-button" onClick={() => void copySecret()}>
              {copied ? 'Copied' : 'Copy token'}
            </button>
          </div>
        )}

        {tokens.length > 0 && (
          <Table>
            <THead>
              <TR>
                <TH>Label</TH>
                <TH>Prefix</TH>
                <TH>Scopes</TH>
                <TH>Last used</TH>
                <TH>Action</TH>
              </TR>
            </THead>
            <TBody>
              {tokens.map((token) => (
                <TR key={token.id}>
                  <TD>{token.label}</TD>
                  <TD>
                    <code>{token.tokenPrefix}…</code>
                  </TD>
                  <TD>{token.scopes.join(', ')}</TD>
                  <TD>{token.lastUsedAtIso ?? 'Never'}</TD>
                  <TD>
                    <button
                      type="button"
                      className="pt-danger-button"
                      onClick={() => void onRevokeExtensionToken(token.id)}
                    >
                      Revoke
                    </button>
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
        )}
      </div>

      {protectedLinks}
    </section>
  );
}
