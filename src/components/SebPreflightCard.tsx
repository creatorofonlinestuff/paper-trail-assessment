import React, { useCallback, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  Download,
  Globe2,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import type { SebPreflightReport } from '../lib/sebPreflight';
import { Button } from './UI';

const PUBLIC_ORIGIN_KEY = 'papertrail:seb-public-origin:v1';
const CONFIG_PASSWORD_KEY = 'papertrail:seb-config-password:v1';

function suggestPublicOrigin(): string {
  if (typeof window === 'undefined') return '';
  try {
    const saved = window.localStorage.getItem(PUBLIC_ORIGIN_KEY);
    if (saved) return saved;
  } catch {}
  const host = window.location.hostname || '';
  if (host.startsWith('ais-dev-')) {
    return `https://${host.replace(/^ais-dev-/, 'ais-pre-')}`;
  }
  return '';
}

function normalizeHttpsOrigin(raw: string): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  try {
    const u = new URL(/^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
    if (u.protocol !== 'https:' && u.hostname !== 'localhost' && u.hostname !== '127.0.0.1') {
      return '';
    }
    return u.origin;
  } catch {
    return '';
  }
}

export function SebPreflightCard({
  code,
  lockdownUrl,
  hasCustomQuitPassword,
  requireHashLock,
  configKeyHash,
  onCopied,
}: {
  code: string;
  lockdownUrl?: string;
  hasCustomQuitPassword: boolean;
  requireHashLock: boolean;
  configKeyHash?: string;
  onCopied?: (msg: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState<(SebPreflightReport & { quitUrl?: string }) | null>(null);
  const [err, setErr] = useState('');
  const [publicOriginInput, setPublicOriginInput] = useState<string>(() => suggestPublicOrigin());
  const [configPassword, setConfigPassword] = useState<string>(() => {
    try {
      return window.localStorage.getItem(CONFIG_PASSWORD_KEY) || '';
    } catch {
      return '';
    }
  });
  const [testingDownload, setTestingDownload] = useState(false);
  const [downloadStatus, setDownloadStatus] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);

  const isDevHost = useMemo(
    () => typeof window !== 'undefined' && /^ais-dev-/i.test(window.location.hostname || ''),
    [],
  );

  const cleanPublicOrigin = useMemo(
    () => normalizeHttpsOrigin(publicOriginInput),
    [publicOriginInput],
  );

  const updatePublicOrigin = (val: string) => {
    setPublicOriginInput(val);
    try {
      if (val.trim()) window.localStorage.setItem(PUBLIC_ORIGIN_KEY, val.trim());
      else window.localStorage.removeItem(PUBLIC_ORIGIN_KEY);
    } catch {}
  };

  const updateConfigPassword = (val: string) => {
    setConfigPassword(val);
    try {
      if (val.trim()) window.localStorage.setItem(CONFIG_PASSWORD_KEY, val.trim());
      else window.localStorage.removeItem(CONFIG_PASSWORD_KEY);
    } catch {}
  };

  const runCheck = useCallback(async () => {
    const clean = String(code || '').trim().toUpperCase();
    if (!clean) {
      setErr('Save the paper first to generate an exam code.');
      return;
    }
    setBusy(true);
    setErr('');
    try {
      const qs = new URLSearchParams({
        customQuit: hasCustomQuitPassword ? '1' : '0',
        requireHash: requireHashLock ? '1' : '0',
        ...(configKeyHash ? { hash: configKeyHash } : {}),
        ...(lockdownUrl ? { lockdownUrl } : {}),
        ...(cleanPublicOrigin ? { publicOrigin: cleanPublicOrigin } : {}),
      });
      const resp = await fetch(`/api/seb/preflight/${encodeURIComponent(clean)}?${qs.toString()}`);
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(data?.error || 'Could not run SEB pre-flight check.');
      setReport(data);
    } catch (e: any) {
      setErr(String(e?.message || 'Could not check SEB readiness right now.'));
    } finally {
      setBusy(false);
    }
  }, [code, lockdownUrl, hasCustomQuitPassword, requireHashLock, configKeyHash, cleanPublicOrigin]);

  const testAndDownloadSeb = async (triggerFileDownload: boolean) => {
    setTestingDownload(true);
    setDownloadStatus(null);
    const clean = String(code || '').trim().toUpperCase();
    const originQs = cleanPublicOrigin
      ? `?publicOrigin=${encodeURIComponent(cleanPublicOrigin)}`
      : '';
    const endpoint = clean
      ? `/api/seb/config/${encodeURIComponent(clean)}${originQs}`
      : `/api/seb/universal.seb${originQs}`;
    const password = configPassword.trim();
    try {
      const resp = await fetch(endpoint, {
        cache: 'no-store',
        headers: password ? { 'X-SEB-Config-Password': password } : undefined,
      });
      if (!resp.ok) {
        const errorText = await resp.text().catch(() => '');
        throw new Error(`HTTP ${resp.status}: ${errorText.slice(0, 120)}`);
      }
      const bytes = new Uint8Array(await resp.arrayBuffer());
      let message = '';
      if (password) {
        const header = new TextDecoder('latin1').decode(bytes.subarray(0, 4));
        if (header !== 'pswd' && header !== 'pwcc') {
          throw new Error('Response was not a password-encrypted .seb payload.');
        }
        message = `Verified password-encrypted .seb payload (${bytes.length} bytes). Safe Exam Browser will prompt for your config password on open.`;
      } else {
        const text = new TextDecoder().decode(bytes);
        const isValidPlist = text.includes('<plist') && text.includes('startURL');
        if (!isValidPlist) {
          throw new Error('Response did not contain a valid SEB XML plist (<plist> / startURL).');
        }
        const match = text.match(/<key>startURL<\/key>\s*<string>([^<]+)<\/string>/i);
        const startUrl = match ? match[1] : '';
        message = `Verified valid .seb XML plist (${text.length} bytes).${startUrl ? ` Target: ${startUrl}` : ''}`;
      }
      if (triggerFileDownload) {
        const blob = new Blob([bytes], { type: 'application/seb' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = clean ? `Papertrail_${clean}.seb` : 'Papertrail_Universal_Terminal.seb';
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
      }
      setDownloadStatus({ ok: true, message });
    } catch (e: any) {
      setDownloadStatus({
        ok: false,
        message: String(e?.message || 'Could not verify .seb download.'),
      });
    } finally {
      setTestingDownload(false);
    }
  };

  const copyText = (text: string, label: string) => {
    navigator.clipboard?.writeText(text).catch(() => {});
    onCopied?.(`Copied ${label}.`);
  };

  return (
    <div className="seb-preflight-card">
      <div className="seb-preflight-head">
        <div className="seb-preflight-title">
          <span
            className={`seb-pulse-dot ${
              report?.overall === 'ready'
                ? 'is-ready'
                : report?.overall === 'blocked'
                  ? 'is-blocked'
                  : report?.overall === 'needs_attention'
                    ? 'is-warn'
                    : ''
            }`}
            aria-hidden="true"
          />
          <div>
            <strong>Live SEB Pre-Flight Check</strong>
            <small>
              {report
                ? report.overall === 'ready'
                  ? `Readiness ${report.score}% — Ready for student devices`
                  : report.overall === 'blocked'
                    ? `Readiness ${report.score}% — Fix blocking issue before exam`
                    : `Readiness ${report.score}% — Ready with minor notes`
                : 'Verify HTTPS, public URL, quit password, hash lock & download valid .seb configs.'}
            </small>
          </div>
        </div>
        <div className="seb-head-actions">
          <Button
            type="button"
            variant="secondary"
            onClick={() => testAndDownloadSeb(true)}
            disabled={testingDownload}
            title="Verify the XML plist and download the .seb file using the public URL override"
          >
            <Download size={13} /> {testingDownload ? 'Testing…' : 'Test .seb download'}
          </Button>
          <Button type="button" variant="secondary" onClick={runCheck} disabled={busy}>
            <RefreshCw size={13} className={busy ? 'pt-spin' : ''} />{' '}
            {busy ? 'Checking…' : report ? 'Re-check' : 'Run pre-flight'}
          </Button>
        </div>
      </div>

      <div className="seb-origin-override">
        <label htmlFor="seb-public-origin-input">
          <Globe2 size={13} aria-hidden="true" /> Public App URL override (for student .seb files)
        </label>
        <div className="seb-origin-row">
          <input
            id="seb-public-origin-input"
            type="url"
            placeholder="https://your-shared-app-url.run.app"
            value={publicOriginInput}
            onChange={(e) => updatePublicOrigin(e.target.value)}
          />
          {publicOriginInput && (
            <button
              type="button"
              className="chatbot-subtle-link"
              onClick={() => updatePublicOrigin('')}
            >
              Clear
            </button>
          )}
        </div>
        <small>
          {isDevHost
            ? 'Detected private preview URL (ais-dev-*). We pre-suggested your shared public URL (ais-pre-*) so Safe Exam Browser can load on student devices without sign-in errors.'
            : 'Optional: point exported .seb files at your published HTTPS domain if authoring from a staging or local address.'}
        </small>
      </div>

      <div className="seb-origin-override">
        <label htmlFor="seb-config-password-input">
          <ShieldCheck size={13} aria-hidden="true" /> Config password (optional)
        </label>
        <div className="seb-origin-row">
          <input
            id="seb-config-password-input"
            type="password"
            autoComplete="new-password"
            placeholder="Encrypt downloaded .seb files"
            value={configPassword}
            onChange={(e) => updateConfigPassword(e.target.value)}
          />
          {configPassword && (
            <button type="button" className="chatbot-subtle-link" onClick={() => updateConfigPassword('')}>
              Clear
            </button>
          )}
        </div>
        <small>
          When set, downloaded .seb files are encrypted in SEB&apos;s native password-protected format
          (AES-256-CBC + HMAC-SHA256). Students must enter this password when opening the file in Safe
          Exam Browser.
        </small>
      </div>

      {downloadStatus && (
        <div className={`seb-download-status ${downloadStatus.ok ? 'is-ok' : 'is-err'}`} role="status">
          {downloadStatus.ok ? <CheckCircle2 size={14} /> : <XCircle size={14} />}
          <span>{downloadStatus.message}</span>
        </div>
      )}

      {err && <div className="seb-preflight-err">{err}</div>}

      {report && (
        <div className="seb-preflight-body pt-animate-in">
          <div className="seb-preflight-client-bar">
            <span>
              {report.isSebClient ? (
                <>
                  <ShieldCheck size={13} /> Inside Safe Exam Browser
                  {report.sebVersion ? ` v${report.sebVersion}` : ''}
                </>
              ) : (
                <>
                  <ShieldAlert size={13} /> Viewing in standard browser (expected while authoring)
                </>
              )}
            </span>
            <div className="seb-preflight-copy-row">
              <button
                type="button"
                className="chatbot-subtle-link"
                onClick={() => copyText(report.recommendedStartUrl, 'SEB Start URL')}
              >
                <Copy size={11} /> Start URL
              </button>
              {report.quitUrl && (
                <button
                  type="button"
                  className="chatbot-subtle-link"
                  onClick={() => copyText(report.quitUrl!, 'SEB Quit URL')}
                >
                  <Copy size={11} /> Quit URL
                </button>
              )}
            </div>
          </div>

          <ul className="seb-preflight-list">
            {report.checks.map((chk) => (
              <li key={chk.id} className={`seb-check-row status-${chk.status}`}>
                {chk.status === 'pass' ? (
                  <CheckCircle2 size={14} aria-hidden="true" />
                ) : chk.status === 'warn' ? (
                  <AlertTriangle size={14} aria-hidden="true" />
                ) : (
                  <XCircle size={14} aria-hidden="true" />
                )}
                <div>
                  <strong>{chk.label}</strong>
                  <span>{chk.detail}</span>
                  {chk.suggestion && <em>{chk.suggestion}</em>}
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
