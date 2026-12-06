import type { NextFunction, Request, Response } from 'express';
import { computeSebRequestHash, verifySebRequestHash } from '../lib/sebHash.ts';

export interface SebPaperConfig {
  browserExamKey?: string | null;
  configKeyHash?: string | null;
  requireHash?: boolean | null;
  ownerPreview?: boolean;
  allowStandardBrowser?: boolean | null;
}

export interface SebDebugDetails {
  code:
    | 'MISSING_KEY_CONFIG'
    | 'NOT_SEB_BROWSER'
    | 'MISSING_REQUEST_HASH'
    | 'URL_HASH_MISMATCH';
  reconstructedUrl: string;
  expectedHashPrefix?: string;
  receivedRequestHashPrefix?: string;
  receivedConfigHashPrefix?: string;
  requireHash: boolean;
  hasSebUserAgent: boolean;
  hasSebReferer: boolean;
  hasSebClientHeader: boolean;
  hint: string;
}

export function reconstructCloudRunHttpsUrl(req: Request): string {
  const pathWithQuery = req.originalUrl || req.url || '/';
  const forwardedHost = String(req.headers['x-forwarded-host'] || '')
    .split(',')[0]
    .trim();
  const host = forwardedHost || req.get('host') || 'localhost:3000';
  return `https://${host}${pathWithQuery}`;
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

export function isSebHandshakeValid(
  req: Request,
  paperConfig?: SebPaperConfig,
): {
  valid: boolean;
  reason?: string;
  debug?: SebDebugDetails;
  mode?: 'seb' | 'owner_preview' | 'testing_bypass';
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

  const looksLikeSebClient = Boolean(
    incomingRequestHash ||
      incomingConfigHash ||
      hasSebUserAgent ||
      hasSebReferer ||
      hasSebClientHeader,
  );

  const reconstructedUrl = reconstructCloudRunHttpsUrl(req);

  // If no cryptographic key is configured
  if (!hasAnyKey) {
    if (requireHash) {
      return {
        valid: false,
        reason:
          'Missing Key Config: strict SHA-256 hash verification is enabled, but no 64-character Browser Exam Key or Config Key Hash is saved on this assessment.',
        debug: {
          code: 'MISSING_KEY_CONFIG',
          reconstructedUrl,
          requireHash: true,
          hasSebUserAgent,
          hasSebReferer,
          hasSebClientHeader,
          hint: 'Either turn off strict hash verification or upload/paste a 64-char Browser Exam Key or Config Key Hash in Teacher Settings.',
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
        reconstructedUrl,
        requireHash: false,
        hasSebUserAgent,
        hasSebReferer,
        hasSebClientHeader,
        hint: 'Launch via Start in SEB / .seb file, or enable "Allow Standard Browser (Testing Mode)" on the assessment.',
      },
    };
  }

  // If keys exist, verify hashes when present
  const urls = extractCandidateRequestUrls(req);

  if (!incomingRequestHash && !incomingConfigHash) {
    // When strict requireHash is OFF, allow verified SEB clients (User-Agent / JS API / ?seb=1 kiosk)
    if (!requireHash && looksLikeSebClient) {
      return { valid: true, mode: 'seb' };
    }
    return {
      valid: false,
      reason: `Missing RequestHash: X-SafeExamBrowser-RequestHash and X-SafeExamBrowser-ConfigKeyHash headers were not sent for ${reconstructedUrl}.`,
      debug: {
        code: 'MISSING_REQUEST_HASH',
        reconstructedUrl,
        requireHash,
        hasSebUserAgent,
        hasSebReferer,
        hasSebClientHeader,
        hint: 'Confirm sendBrowserExamKey is true in your .seb file, or disable strict hash checking / enable "Allow Standard Browser (Testing Mode)" for testing.',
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
    const primaryKey = candidateBeks[0] || candidateCkhs[0] || '';
    const expectedForPrimary = primaryKey ? computeSebRequestHash(reconstructedUrl, primaryKey) : '';
    const receivedHash = incomingRequestHash || incomingConfigHash;
    const expPrefix = expectedForPrimary ? `${expectedForPrimary.slice(0, 14)}…` : 'none';
    const gotPrefix = receivedHash ? `${receivedHash.slice(0, 14)}…` : 'none';

    return {
      valid: false,
      reason: `URL Hash Mismatch: expected ${expPrefix} vs got ${gotPrefix} for ${reconstructedUrl}.`,
      debug: {
        code: 'URL_HASH_MISMATCH',
        reconstructedUrl,
        expectedHashPrefix: expPrefix,
        receivedRequestHashPrefix: incomingRequestHash ? `${incomingRequestHash.slice(0, 14)}…` : undefined,
        receivedConfigHashPrefix: incomingConfigHash ? `${incomingConfigHash.slice(0, 14)}…` : undefined,
        requireHash,
        hasSebUserAgent,
        hasSebReferer,
        hasSebClientHeader,
        hint: 'Re-download the latest .seb file from the live HTTPS URL so startURL and ConfigKeyHash match, or disable strict SHA-256 hash checking.',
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
