export interface SebConfigOptions {
  title: string;
  startUrl: string;
  allowVirtualMachine?: boolean;
  blockScreenSharing?: boolean;
  quitPasswordHash?: string;
  quitUrl?: string;
  showTaskBar?: boolean;
  rejoinLock?: boolean;
  allowTrackedQuit?: boolean;
  browserViewMode?: number;
}

export const DEFAULT_SEB_QUIT_PASSWORD = 'exitseb';

const SEB_SESSION_KEY = 'papertrail:seb-session';

export function clearSebSessionFlag(): void {
  try {
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.removeItem(SEB_SESSION_KEY);
    }
  } catch {
    // Ignore restricted storage
  }
}

export function isLocalhostOrigin(rawUrl: string): boolean {
  try {
    const parsed = new URL(String(rawUrl || '').trim());
    return /^(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])$/i.test(parsed.hostname);
  } catch {
    return false;
  }
}

/**
 * Reliably detects whether the app is currently running inside Safe Exam Browser
 * (native SEB user-agent / JS bridge) or an explicit SEB kiosk route (`?seb=1`).
 * Once detected in a live browser tab, persists to sessionStorage so URL cleanup
 * (history.replaceState removing ?seb_ticket=) never drops the tab out of SEB mode.
 */
export function isRunningInSeb(opts?: { userAgent?: string; search?: string; hasBridge?: boolean }): boolean {
  const isPureTestCall =
    opts?.userAgent !== undefined || opts?.search !== undefined || opts?.hasBridge !== undefined;

  const ua =
    opts?.userAgent !== undefined
      ? opts.userAgent
      : typeof navigator !== 'undefined'
        ? navigator.userAgent || ''
        : '';
  const search =
    opts?.search !== undefined
      ? opts.search
      : typeof window !== 'undefined'
        ? window.location.search || ''
        : '';
  const hasBridge =
    opts?.hasBridge !== undefined
      ? opts.hasBridge
      : typeof window !== 'undefined' && Boolean((window as any).SafeExamBrowser);

  const remember = () => {
    if (isPureTestCall) return;
    try {
      if (typeof sessionStorage !== 'undefined') {
        sessionStorage.setItem(SEB_SESSION_KEY, '1');
      }
    } catch {
      // Ignore storage errors
    }
  };

  if (hasBridge) {
    remember();
    return true;
  }
  if (/\bSEB\b|SafeExamBrowser/i.test(ua)) {
    remember();
    return true;
  }
  try {
    const params = new URLSearchParams(search);
    const flag = params.get('seb');
    if (flag === '0' || flag === 'false') {
      if (!isPureTestCall) clearSebSessionFlag();
      return false;
    }
    if (flag === '1' || flag === 'true' || params.has('seb_token') || params.has('seb_ticket')) {
      remember();
      return true;
    }
  } catch {
    // Ignore malformed query string
  }

  if (!isPureTestCall) {
    try {
      if (typeof sessionStorage !== 'undefined' && sessionStorage.getItem(SEB_SESSION_KEY) === '1') {
        return true;
      }
    } catch {
      // Ignore restricted storage
    }
  }
  return false;
}

const SEB_VERIFIED_RUNTIME_KEY = 'papertrail:seb-verified-runtime';

/**
 * Stricter SEB runtime detector for API security headers (`X-SEB-Client`):
 * only returns true when inside actual Safe Exam Browser (native UA or JS bridge)
 * or a signed server-issued `seb_ticket=pt_...` / `seb_token=pt_...` handoff,
 * preventing plain standard-browser visits to `/?seb=1` from spoofing SEB headers.
 */
export function isVerifiedSebRuntime(opts?: { userAgent?: string; search?: string; hasBridge?: boolean }): boolean {
  const isPureTestCall =
    opts?.userAgent !== undefined || opts?.search !== undefined || opts?.hasBridge !== undefined;
  const ua =
    opts?.userAgent !== undefined
      ? opts.userAgent
      : typeof navigator !== 'undefined'
        ? navigator.userAgent || ''
        : '';
  const search =
    opts?.search !== undefined
      ? opts.search
      : typeof window !== 'undefined'
        ? window.location.search || ''
        : '';
  const hasBridge =
    opts?.hasBridge !== undefined
      ? opts.hasBridge
      : typeof window !== 'undefined' && Boolean((window as any).SafeExamBrowser);

  const rememberVerified = () => {
    if (isPureTestCall) return;
    try {
      if (typeof sessionStorage !== 'undefined') {
        sessionStorage.setItem(SEB_VERIFIED_RUNTIME_KEY, '1');
      }
    } catch {
      // Ignore restricted storage
    }
  };

  if (hasBridge || /\bSEB\b|SafeExamBrowser/i.test(ua)) {
    rememberVerified();
    return true;
  }
  try {
    const params = new URLSearchParams(search);
    const flag = params.get('seb');
    if (flag === '0' || flag === 'false') {
      if (!isPureTestCall && typeof sessionStorage !== 'undefined') {
        sessionStorage.removeItem(SEB_VERIFIED_RUNTIME_KEY);
      }
      return false;
    }
    const ticket = (params.get('seb_ticket') || params.get('seb_token') || '').trim();
    if (ticket.startsWith('pt_')) {
      rememberVerified();
      return true;
    }
  } catch {
    // Ignore malformed query string
  }
  if (!isPureTestCall) {
    try {
      if (typeof sessionStorage !== 'undefined' && sessionStorage.getItem(SEB_VERIFIED_RUNTIME_KEY) === '1') {
        return true;
      }
    } catch {
      // Ignore restricted storage
    }
  }
  return false;
}

export function buildSebQuitHref(origin: string): string {
  const cleanOrigin = String(origin || '').replace(/\/+$/, '');
  return cleanOrigin ? `${cleanOrigin}/api/seb/quit` : '/api/seb/quit';
}

export async function sha256HexBrowser(input: string): Promise<string> {
  const text = String(input || '');
  if (!text) return '';
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const encoded = new TextEncoder().encode(text);
    const digest = await crypto.subtle.digest('SHA-256', encoded);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  return '';
}

export interface ParsedSebConfig {
  isEncrypted: boolean;
  needsPassword?: boolean;
  startUrl: string;
  allowVirtualMachine: boolean | null;
  allowQuit: boolean | null;
  allowScreenSharing: boolean | null;
  enableUrlFilter: boolean | null;
  browserViewMode: number | null;
  configKeyHash: string;
  summary: string;
}

export function normalizeUrlWithoutFragment(rawUrl: string): string {
  const input = String(rawUrl || '').trim();
  const hashIdx = input.indexOf('#');
  return hashIdx >= 0 ? input.slice(0, hashIdx) : input;
}

export function buildSebLaunchUrl(configHttpUrl: string): string {
  const raw = String(configHttpUrl || '').trim();
  if (!raw) return '';
  if (raw.startsWith('https://')) return `sebs://${raw.slice('https://'.length)}`;
  if (raw.startsWith('http://')) return `seb://${raw.slice('http://'.length)}`;
  return raw;
}

function escapeXml(value: string): string {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function unescapeXml(value: string): string {
  return String(value || '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

export function generateSebConfigXml(options: SebConfigOptions): string {
  const startUrl = escapeXml(normalizeUrlWithoutFragment(options.startUrl || 'https://example.org'));
  const allowVm = options.allowVirtualMachine ? '<true/>' : '<false/>';
  const blockCapture = options.blockScreenSharing === false ? '<true/>' : '<false/>';
  const rejoinLock = options.rejoinLock !== false;
  const allowQuit = Boolean(options.allowTrackedQuit || options.quitPasswordHash || !rejoinLock);
  const allowQuitXml = allowQuit ? '<true/>' : '<false/>';
  const ignoreExitKeysXml = allowQuit ? '<false/>' : '<true/>';
  const showTaskBarXml = options.showTaskBar === false ? '<false/>' : '<true/>';
  const viewMode = Number.isFinite(Number(options.browserViewMode)) ? Number(options.browserViewMode) : rejoinLock ? 1 : 0;
  const quitLine = options.quitPasswordHash
    ? `  <key>hashedQuitPassword</key>\n  <string>${escapeXml(options.quitPasswordHash)}</string>\n`
    : '';
  const quitUrlLine = options.quitUrl
    ? `  <key>quitURL</key>\n  <string>${escapeXml(normalizeUrlWithoutFragment(options.quitUrl))}</string>\n  <key>quitURLConfirm</key>\n  <false/>\n  <key>quitURLRestart</key>\n  <false/>\n`
    : '';

  return `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>URLFilterEnable</key>
  <false/>
  <key>URLFilterEnableContentFilter</key>
  <false/>
  <key>allowBrowsingBackForward</key>
  <false/>
  <key>allowDeveloperConsole</key>
  <false/>
  <key>allowDictionaryLookup</key>
  <false/>
  <key>allowDownUploads</key>
  <true/>
  <key>allowQuit</key>
  ${allowQuitXml}
  <key>allowScreenSharing</key>
  ${blockCapture}
  <key>allowSpellCheck</key>
  <false/>
  <key>allowSwitchToApplications</key>
  <false/>
  <key>allowVirtualMachine</key>
  ${allowVm}
  <key>browserViewMode</key>
  <integer>${viewMode}</integer>
  <key>browserWindowAllowReload</key>
  <true/>
  <key>enableAppSwitcherCheck</key>
  <true/>
  <key>enableBrowserWindowToolbar</key>
  <false/>
  <key>enableJavaScript</key>
  <true/>
  <key>enablePrintScreen</key>
  ${blockCapture}
  <key>enableRightContextMenu</key>
  <false/>
  <key>examSessionClearCookiesOnEnd</key>
  <false/>
${quitLine}  <key>hideBrowserWindowToolbar</key>
  <true/>
  <key>ignoreExitKeys</key>
  ${ignoreExitKeysXml}
  <key>mainBrowserWindowHeight</key>
  <string>100%</string>
  <key>mainBrowserWindowWidth</key>
  <string>100%</string>
  <key>originatorVersion</key>
  <string>SEB_3.7</string>
${quitUrlLine}  <key>restartExamUseStartURL</key>
  <true/>
  <key>sendBrowserExamKey</key>
  <true/>
  <key>showQuitButton</key>
  ${allowQuitXml}
  <key>showReloadButton</key>
  <true/>
  <key>showTaskBar</key>
  ${showTaskBarXml}
  <key>showTime</key>
  <true/>
  <key>startURL</key>
  <string>${startUrl}</string>
</dict>
</plist>
`;
}

function readPlistString(xml: string, key: string): string {
  const escapedKey = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = xml.match(new RegExp(`<key>\\s*${escapedKey}\\s*</key>\\s*<string>([\\s\\S]*?)</string>`, 'i'));
  return match ? unescapeXml(match[1].trim()) : '';
}

function readPlistBool(xml: string, key: string): boolean | null {
  const escapedKey = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = xml.match(new RegExp(`<key>\\s*${escapedKey}\\s*</key>\\s*<(true|false)\\s*/?>`, 'i'));
  if (!match) return null;
  return match[1].toLowerCase() === 'true';
}

function readPlistInt(xml: string, key: string): number | null {
  const escapedKey = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = xml.match(new RegExp(`<key>\\s*${escapedKey}\\s*</key>\\s*<integer>(-?\\d+)</integer>`, 'i'));
  return match ? Number(match[1]) : null;
}

/**
 * Lightweight XML Plist parser for SEB ConfigKey canonical JSON computation.
 */
export function parsePlistValue(xml: string): Record<string, unknown> | null {
  const clean = String(xml || '')
    .replace(/<\?xml[\s\S]*?\?>/gi, '')
    .replace(/<!DOCTYPE[\s\S]*?>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .trim();

  const tokenRegex = /<\/?(?:plist|dict|array|key|string|integer|real|true|false|data|date)\b[^>]*\/?>/gi;
  const tokens: Array<{ index: number; end: number; tag: string; raw: string; selfClosing: boolean; isClose: boolean }> = [];
  let m: RegExpExecArray | null;
  while ((m = tokenRegex.exec(clean)) !== null) {
    const raw = m[0];
    const isClose = raw.startsWith('</');
    const selfClosing = raw.endsWith('/>');
    const tagMatch = raw.match(/^<\/?([a-z]+)/i);
    const tag = tagMatch ? tagMatch[1].toLowerCase() : '';
    tokens.push({ index: m.index, end: m.index + raw.length, tag, raw, selfClosing, isClose });
  }

  if (!tokens.length) return null;
  let cursor = 0;
  if (tokens[0].tag === 'plist' && !tokens[0].isClose) cursor = 1;

  function parseNode(): unknown {
    if (cursor >= tokens.length) return undefined;
    const tok = tokens[cursor++];
    if (tok.isClose) return undefined;
    if (tok.tag === 'true') return true;
    if (tok.tag === 'false') return false;
    if (tok.tag === 'dict') {
      const obj: Record<string, unknown> = {};
      if (tok.selfClosing) return obj;
      while (cursor < tokens.length) {
        const next = tokens[cursor];
        if (next.isClose && next.tag === 'dict') {
          cursor++;
          break;
        }
        if (next.tag === 'key' && !next.isClose) {
          cursor++;
          let keyName = '';
          if (!next.selfClosing && cursor < tokens.length && tokens[cursor].isClose && tokens[cursor].tag === 'key') {
            keyName = unescapeXml(clean.slice(next.end, tokens[cursor].index).trim());
            cursor++;
          }
          const val = parseNode();
          if (keyName) obj[keyName] = val;
        } else {
          cursor++;
        }
      }
      return obj;
    }
    if (tok.tag === 'array') {
      const arr: unknown[] = [];
      if (tok.selfClosing) return arr;
      while (cursor < tokens.length) {
        const next = tokens[cursor];
        if (next.isClose && next.tag === 'array') {
          cursor++;
          break;
        }
        const item = parseNode();
        if (item !== undefined) arr.push(item);
      }
      return arr;
    }
    if (tok.selfClosing) {
      if (tok.tag === 'integer' || tok.tag === 'real') return 0;
      return '';
    }
    // Scalar text tag: string, integer, real, data, date
    const closeIdx = cursor;
    if (closeIdx < tokens.length && tokens[closeIdx].isClose && tokens[closeIdx].tag === tok.tag) {
      const inner = clean.slice(tok.end, tokens[closeIdx].index);
      cursor++;
      if (tok.tag === 'integer') return Number.parseInt(inner.trim(), 10) || 0;
      if (tok.tag === 'real') return Number.parseFloat(inner.trim()) || 0;
      if (tok.tag === 'data') return inner.replace(/\s+/g, '');
      return unescapeXml(inner);
    }
    return '';
  }

  const root = parseNode();
  return root && typeof root === 'object' && !Array.isArray(root) ? (root as Record<string, unknown>) : null;
}

function canonicalizeSebValue(value: unknown, isRoot = false): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => canonicalizeSebValue(item, false));
  }
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const sortedKeys = Object.keys(record)
      .filter((key) => !(isRoot && key === 'originatorVersion'))
      .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    const out: Record<string, unknown> = {};
    for (const key of sortedKeys) {
      out[key] = canonicalizeSebValue(record[key], false);
    }
    return out;
  }
  return value;
}

export function serializeSebPlistForConfigKey(xml: string): string {
  const parsed = parsePlistValue(xml);
  if (!parsed) return '';
  const canonical = canonicalizeSebValue(parsed, true);
  return JSON.stringify(canonical);
}

export function parseSebConfigXml(rawText: string, computedHash = ''): ParsedSebConfig {
  const text = String(rawText || '').trim();
  if (!text) {
    return {
      isEncrypted: false,
      startUrl: '',
      allowVirtualMachine: null,
      allowQuit: null,
      allowScreenSharing: null,
      enableUrlFilter: null,
      browserViewMode: null,
      configKeyHash: '',
      summary: 'Empty .seb file.',
    };
  }

  const looksLikeXml = text.includes('<plist') || text.includes('<dict>') || text.startsWith('<?xml');
  if (!looksLikeXml) {
    return {
      isEncrypted: true,
      needsPassword: true,
      startUrl: '',
      allowVirtualMachine: null,
      allowQuit: null,
      allowScreenSharing: null,
      enableUrlFilter: null,
      browserViewMode: null,
      configKeyHash: computedHash,
      summary:
        'Encrypted/binary .seb file detected. Enter its SEB Settings Password below to extract the Config Key Hash & startURL, or paste your 64-char Browser Exam Key.',
    };
  }

  const startUrl = readPlistString(text, 'startURL');
  const allowVirtualMachine = readPlistBool(text, 'allowVirtualMachine');
  const allowQuit = readPlistBool(text, 'allowQuit');
  const allowScreenSharing = readPlistBool(text, 'allowScreenSharing');
  const enableUrlFilter = readPlistBool(text, 'URLFilterEnable');
  const browserViewMode = readPlistInt(text, 'browserViewMode');

  const parts: string[] = [];
  if (startUrl) parts.push(`Start URL: ${startUrl}`);
  if (allowVirtualMachine === false) parts.push('VM blocked');
  if (allowVirtualMachine === true) parts.push('VM allowed (recommend disabling)');
  if (allowQuit === false) parts.push('Quit locked (rejoin active)');
  if (allowScreenSharing === false) parts.push('Screen capture blocked');
  if (enableUrlFilter) parts.push('URL filter active');
  if (computedHash) parts.push(`ConfigKeyHash ${computedHash.slice(0, 10)}… extracted`);

  return {
    isEncrypted: false,
    startUrl,
    allowVirtualMachine,
    allowQuit,
    allowScreenSharing,
    enableUrlFilter,
    browserViewMode,
    configKeyHash: computedHash,
    summary: parts.length ? parts.join(' · ') : 'Unencrypted XML .seb config loaded.',
  };
}
