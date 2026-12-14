import type { NextFunction, Request, Response } from 'express';
import { computeSebRequestHash, verifySebRequestHash } from '../lib/sebHash.ts';
import { verifyPapertrailToken } from './auth.ts';

export interface SebPaperConfig {
  code?: string | null;
  browserExamKey?: string | null;
  configKeyHash?: string | null;
  requireHash?: boolean | null;
  ownerPreview?: boolean;
  allowStandardBrowser?: boolean | null;
  isDynamicSebTicket?: boolean;
}

export interface SebDebugDetails {
  code:
    | 'MISSING_KEY_CONFIG'
    | 'NOT_SEB_BROWSER'
    | 'MISSING_REQUEST_HASH'
    | 'URL_HASH_MISMATCH';
  timestamp: string;
  reconstructedUrl: string;
  configUrl: string;
  clientHash: string;
  expectedHash: string;
  expectedHashPrefix?: string;
  receivedRequestHashPrefix?: string;
  receivedConfigHashPrefix?: string;
  requireHash: boolean;
  hasSebUserAgent: boolean;
  hasSebReferer: boolean;
  hasSebClientHeader: boolean;
  isDynamicSebTicket: boolean;
  hint: string;
}

export function reconstructCloudRunHttpsUrl(req: Request): string {
  const pathWithQuery = req.originalUrl || req.url || '/';
  const forwardedHost = String(req.headers['x-forwarded-host'] || '')
    .split(',')[0]
    .trim();
  const host = forwardedHost || req.get('host') || 'localhost:3000';
  const isLocalHost = /^(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(?::\d+)?$/i.test(host);
  const forwardedProto = String(req.headers['x-forwarded-proto'] || '')
    .split(',')[0]
    .trim();
  const scheme = isLocalHost ? (forwardedProto || req.protocol || 'http') : 'https';
  return `${scheme}://${host}${pathWithQuery}`;
}

export function reconstructConfigUrl(req: Request, paperCode?: string | null): string {
  const forwardedHost = String(req.headers['x-forwarded-host'] || '')
    .split(',')[0]
    .trim();
  const host = forwardedHost || req.get('host') || 'localhost:3000';
  const cleanCode = String(paperCode || '').trim().toUpperCase();
  const scheme = /^(localhost|127\.0\.0\.1)(:\d+)?$/i.test(host) ? 'http' : 'https';
  return cleanCode
    ? `${scheme}://${host}/api/seb/config/${encodeURIComponent(cleanCode)}`
    : `${scheme}://${host}/api/seb/universal.seb`;
}

export function extractCandidateRequestUrls(req: Request): string[] {
  const candidates = new Set<string>();
  const pathWithQuery = req.originalUrl || req.url || '/';
  const cleanNoTrailing = pathWithQuery.length > 1 ? pathWithQuery.replace(/\/+$/, '') : pathWithQuery;

  const forwardedProto = String(req.headers['x-forwarded-proto'] || '')
    .split(',')[0]
    .trim();
  const forwardedHost = String(req.headers['x-forwarded-host'] || '')
    .split(',')[0]
    .trim();
  const host = req.get('host') || '';
  const proto = forwardedProto || req.protocol || 'https';

  // Primary Cloud Run HTTPS canonical URL first
  candidates.add(reconstructCloudRunHttpsUrl(req));

  const addOriginVariants = (origin: string) => {
    const cleanOrigin = origin.replace(/\/+$/, '');
    candidates.add(`${cleanOrigin}${pathWithQuery}`);
    candidates.add(`${cleanOrigin}${cleanNoTrailing}`);
    candidates.add(cleanOrigin);
    candidates.add(`${cleanOrigin}/`);
  };

  if (forwardedHost) {
    addOriginVariants(`https://${forwardedHost}`);
    addOriginVariants(`${proto}://${forwardedHost}`);
  }
  if (host) {
    addOriginVariants(`https://${host}`);
    addOriginVariants(`${proto}://${host}`);
    addOriginVariants(`http://${host}`);
  }

  const originHeader = String(req.headers.origin || '').trim();
  if (originHeader) {
    addOriginVariants(originHeader);
  }

  const refererHeader = String(req.headers.referer || '').trim();
  if (refererHeader) {
    candidates.add(refererHeader);
    const noHash = refererHeader.split('#')[0];
    if (noHash) {
      candidates.add(noHash);
      try {
        const refUrl = new URL(noHash);
        addOriginVariants(refUrl.origin);
        candidates.add(`${refUrl.origin}${refUrl.pathname}`);
      } catch {
        // Ignore malformed referer
      }
    }
  }

  const appUrl = String(process.env.APP_URL || '').trim().replace(/\/+$/, '');
  if (appUrl && appUrl !== 'MY_APP_URL') {
    addOriginVariants(appUrl);
  }

  return Array.from(candidates);
}

const isHex64 = (value: string) => /^[a-f0-9]{64}$/i.test(String(value || '').trim());

export function isSebHandshakeValid(
  req: Request,
  paperConfig?: SebPaperConfig,
): {
  valid: boolean;
  reason?: string;
  debug?: SebDebugDetails;
  mode?: 'seb' | 'seb_dynamic_ticket' | 'owner_preview' | 'testing_bypass';
} {
  if (paperConfig?.ownerPreview) {
    return { valid: true, mode: 'owner_preview' };
  }

  if (paperConfig?.allowStandardBrowser) {
    return { valid: true, mode: 'testing_bypass' };
  }

  const envBek = String(process.env.SEB_BROWSER_EXAM_KEY || '').trim();
  const envCkh = String(process.env.SEB_CONFIG_KEY_HASH || '').trim();
  const paperBek = String(paperConfig?.browserExamKey || '').trim();
  const paperCkh = String(paperConfig?.configKeyHash || '').trim();

  const candidateBeks = [paperBek, envBek].filter(Boolean);
  const candidateCkhs = [paperCkh, envCkh].filter(Boolean);
  const hasAnyKey = candidateBeks.length > 0 || candidateCkhs.length > 0;
  const requireHash = Boolean(paperConfig?.requireHash);

  const incomingRequestHash = String(req.header('X-SafeExamBrowser-RequestHash') || '').trim();
  const incomingConfigHash = String(req.header('X-SafeExamBrowser-ConfigKeyHash') || '').trim();
  const sebClientHeader = String(req.header('X-SEB-Client') || '').trim();
  const userAgent = String(req.header('User-Agent') || '');
  const referer = String(req.header('Referer') || '');
  const hasSebUserAgent = /\bSEB\b|SafeExamBrowser/i.test(userAgent);
  const hasSebReferer = /[?&](seb=1|seb_ticket=|seb_token=)/i.test(referer);
  const hasSebClientHeader = sebClientHeader === '1' || sebClientHeader.toLowerCase() === 'true';
  const hasAnyHexHashHeader = isHex64(incomingRequestHash) || isHex64(incomingConfigHash);

  let verifiedTicketFromRequest = false;
  const checkCandidateToken = (rawToken: string) => {
    const cleanTok = String(rawToken || '').trim();
    if (!cleanTok.startsWith('pt_')) return false;
    const payload = verifyPapertrailToken(cleanTok);
    if (!payload || payload.kind !== 'guest' || !payload.guestCode || !payload.sebTicket) return false;
    if (
      paperConfig?.code &&
      String(payload.guestCode).trim().toUpperCase() !== String(paperConfig.code).trim().toUpperCase()
    ) {
      return false;
    }
    return true;
  };

  if (!paperConfig?.isDynamicSebTicket) {
    const q: any = (req as any).query || {};
    if (checkCandidateToken(String(q.seb_token || '')) || checkCandidateToken(String(q.seb_ticket || ''))) {
      verifiedTicketFromRequest = true;
    } else if (referer) {
      try {
        const refUrl = new URL(referer);
        if (
          checkCandidateToken(refUrl.searchParams.get('seb_token') || '') ||
          checkCandidateToken(refUrl.searchParams.get('seb_ticket') || '')
        ) {
          verifiedTicketFromRequest = true;
        }
      } catch {
        // Ignore malformed referer
      }
    }
  }

  const isDynamicSebTicket = Boolean(paperConfig?.isDynamicSebTicket || verifiedTicketFromRequest);

  const looksLikeSebClient = Boolean(
    incomingRequestHash ||
      incomingConfigHash ||
      hasSebUserAgent ||
      hasSebClientHeader ||
      isDynamicSebTicket,
  );

  const reconstructedUrl = reconstructCloudRunHttpsUrl(req);
  const configUrl = reconstructConfigUrl(req, paperConfig?.code);
  const nowIso = new Date().toISOString();

  // If no cryptographic key is configured
  if (!hasAnyKey) {
    if (requireHash) {
      // Dynamic per-student Papertrail launch tickets inside real SEB are self-authenticated via HMAC
      if (isDynamicSebTicket && hasSebUserAgent && hasAnyHexHashHeader) {
        return { valid: true, mode: 'seb_dynamic_ticket' };
      }
      return {
        valid: false,
        reason:
          'Missing Key Config: strict SHA-256 hash verification is enabled, but no 64-character Browser Exam Key or Config Key Hash is saved on this assessment.',
        debug: {
          code: 'MISSING_KEY_CONFIG',
          timestamp: nowIso,
          reconstructedUrl,
          configUrl,
          clientHash: incomingRequestHash || incomingConfigHash || 'missing',
          expectedHash: 'not-configured',
          requireHash: true,
          hasSebUserAgent,
          hasSebReferer,
          hasSebClientHeader,
          isDynamicSebTicket,
          hint: 'Turn off strict hash verification or upload/paste a 64-char Browser Exam Key or Config Key Hash in Teacher Settings.',
        },
      };
    }
    if (looksLikeSebClient) {
      return { valid: true, mode: 'seb' };
    }
    return {
      valid: false,
      reason:
        'Standard Browser Blocked: this assessment requires Safe Exam Browser (missing SEB User-Agent, JS API header, and RequestHash).',
      debug: {
        code: 'NOT_SEB_BROWSER',
        timestamp: nowIso,
        reconstructedUrl,
        configUrl,
        clientHash: 'missing',
        expectedHash: 'seb-ua-or-ticket',
        requireHash: false,
        hasSebUserAgent,
        hasSebReferer,
        hasSebClientHeader,
        isDynamicSebTicket,
        hint: 'Launch via Start in SEB / .seb file, or enable "Allow Standard Browser (Testing Mode)" on the assessment.',
      },
    };
  }

  // If keys exist, verify hashes against Cloud Run HTTPS + origin candidates
  const urls = extractCandidateRequestUrls(req);
  const primaryKey = candidateBeks[0] || candidateCkhs[0] || '';
  const expectedForPrimary = primaryKey ? computeSebRequestHash(reconstructedUrl, primaryKey) : '';

  if (!incomingRequestHash && !incomingConfigHash) {
    if (isDynamicSebTicket && (hasSebUserAgent || hasSebClientHeader)) {
      return { valid: true, mode: 'seb_dynamic_ticket' };
    }
    if (!requireHash && looksLikeSebClient) {
      return { valid: true, mode: 'seb' };
    }
    return {
      valid: false,
      reason: `Missing RequestHash: X-SafeExamBrowser-RequestHash and X-SafeExamBrowser-ConfigKeyHash headers were not sent for ${reconstructedUrl}.`,
      debug: {
        code: 'MISSING_REQUEST_HASH',
        timestamp: nowIso,
        reconstructedUrl,
        configUrl,
        clientHash: 'missing',
        expectedHash: expectedForPrimary || primaryKey || 'not-configured',
        expectedHashPrefix: expectedForPrimary ? `${expectedForPrimary.slice(0, 14)}…` : undefined,
        requireHash,
        hasSebUserAgent,
        hasSebReferer,
        hasSebClientHeader,
        isDynamicSebTicket,
        hint: 'Confirm sendBrowserExamKey is true in your .seb file, or disable strict hash checking / enable "Allow Standard Browser (Testing Mode)".',
      },
    };
  }

  const requestHashMatched =
    Boolean(incomingRequestHash) &&
    candidateBeks.some((key) => verifySebRequestHash(urls, incomingRequestHash, key));

  const configHashMatched =
    Boolean(incomingConfigHash) &&
    candidateCkhs.some((key) => verifySebRequestHash(urls, incomingConfigHash, key));

  if (!requestHashMatched && !configHashMatched) {
    // 1. If strict requireHash is OFF and request is verified from SEB (UA/bridge header/HMAC ticket), do NOT lock out on a stale uploaded hash
    if (!requireHash && (hasSebUserAgent || hasSebClientHeader || isDynamicSebTicket)) {
      return { valid: true, mode: 'seb' };
    }
    // 2. Dynamic per-student Papertrail launch tickets generate a unique startURL per student,
    //    so SEB computes a unique ConfigKeyHash/BEK per student that cannot match a static uploaded hash.
    //    When real SEB UA + valid 64-char hex SEB header + verified server-issued ticket are all present, allow!
    if (isDynamicSebTicket && hasSebUserAgent && hasAnyHexHashHeader) {
      return { valid: true, mode: 'seb_dynamic_ticket' };
    }

    const receivedHash = incomingRequestHash || incomingConfigHash;
    const expPrefix = expectedForPrimary ? `${expectedForPrimary.slice(0, 14)}…` : 'none';
    const gotPrefix = receivedHash ? `${receivedHash.slice(0, 14)}…` : 'none';

    return {
      valid: false,
      reason: `URL Hash Mismatch: expected ${expPrefix} vs got ${gotPrefix} for ${reconstructedUrl}.`,
      debug: {
        code: 'URL_HASH_MISMATCH',
        timestamp: nowIso,
        reconstructedUrl,
        configUrl,
        clientHash: receivedHash || 'missing',
        expectedHash: expectedForPrimary || primaryKey || 'none',
        expectedHashPrefix: expPrefix,
        receivedRequestHashPrefix: incomingRequestHash ? `${incomingRequestHash.slice(0, 14)}…` : undefined,
        receivedConfigHashPrefix: incomingConfigHash ? `${incomingConfigHash.slice(0, 14)}…` : undefined,
        requireHash,
        hasSebUserAgent,
        hasSebReferer,
        hasSebClientHeader,
        isDynamicSebTicket,
        hint: hasSebUserAgent
          ? 'You ARE inside Safe Exam Browser, but this assessment has Strict SHA-256 Hash ON with a stale static key (per-student dynamic .seb tickets generate a unique hash per student). Launch via the student Start in SEB button, re-download the .seb file from this live URL, or turn OFF Strict SHA-256 Hash in Teacher Settings.'
          : 'Re-download the latest .seb file from the live HTTPS URL so startURL and ConfigKeyHash match, or disable strict SHA-256 hash checking.',
      },
    };
  }

  return { valid: true, mode: 'seb' };
}

export function requireSebHandshake(req: Request, res: Response, next: NextFunction) {
  const check = isSebHandshakeValid(req);
  if (!check.valid) {
    res.status(403).json({
      error: check.reason || '403 Forbidden: Safe Exam Browser verification failed.',
      code: 'SEB_FORBIDDEN',
      sebDebug: check.debug,
    });
    return;
  }
  next();
}
