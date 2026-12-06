import type { NextFunction, Request, Response } from 'express';
import { verifySebRequestHash } from '../lib/sebHash.ts';

export interface SebPaperConfig {
  browserExamKey?: string | null;
  configKeyHash?: string | null;
  requireHash?: boolean | null;
  ownerPreview?: boolean;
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

  const addOriginVariants = (origin: string) => {
    const cleanOrigin = origin.replace(/\/+$/, '');
    candidates.add(`${cleanOrigin}${pathWithQuery}`);
    candidates.add(`${cleanOrigin}${cleanNoTrailing}`);
    candidates.add(cleanOrigin);
    candidates.add(`${cleanOrigin}/`);
  };

  if (forwardedHost) {
    addOriginVariants(`${proto}://${forwardedHost}`);
    addOriginVariants(`https://${forwardedHost}`);
  }
  if (host) {
    addOriginVariants(`${proto}://${host}`);
    addOriginVariants(`https://${host}`);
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
): { valid: boolean; reason?: string; mode?: 'seb' | 'owner_preview' } {
  if (paperConfig?.ownerPreview) {
    return { valid: true, mode: 'owner_preview' };
  }

  const envBek = String(process.env.SEB_BROWSER_EXAM_KEY || '').trim();
  const envCkh = String(process.env.SEB_CONFIG_KEY_HASH || '').trim();
  const paperBek = String(paperConfig?.browserExamKey || '').trim();
  const paperCkh = String(paperConfig?.configKeyHash || '').trim();

  const candidateBeks = [paperBek, envBek].filter(Boolean);
  const candidateCkhs = [paperCkh, envCkh].filter(Boolean);
  const hasAnyKey = candidateBeks.length > 0 || candidateCkhs.length > 0;

  const incomingRequestHash = String(req.header('X-SafeExamBrowser-RequestHash') || '').trim();
  const incomingConfigHash = String(req.header('X-SafeExamBrowser-ConfigKeyHash') || '').trim();
  const userAgent = String(req.header('User-Agent') || '');
  const referer = String(req.header('Referer') || '');
  const hasSebReferer = /[?&]seb=1(?:&|$)/i.test(referer);
  const looksLikeSebClient = Boolean(
    incomingRequestHash ||
      incomingConfigHash ||
      /\bSEB\b|SafeExamBrowser/i.test(userAgent) ||
      hasSebReferer,
  );

  if (!hasAnyKey) {
    if (paperConfig?.requireHash) {
      return {
        valid: false,
        reason:
          'Safe Exam Browser cryptographic check is active, but no 64-character Browser Exam Key or Config Key Hash is saved in Settings & Security (Cell 2). Download the exam .seb file or paste the key in Cell 2.',
      };
    }
    if (looksLikeSebClient) {
      return { valid: true, mode: 'seb' };
    }
    return {
      valid: false,
      reason:
        'This exam is locked to Safe Exam Browser. Click "Launch in Safe Exam Browser" or download the exam .seb file below to open it inside SEB.',
    };
  }

  if (!incomingRequestHash && !incomingConfigHash) {
    return {
      valid: false,
      reason:
        'Safe Exam Browser header missing. Launch this paper via Safe Exam Browser (.seb config) rather than Chrome or Safari.',
    };
  }

  const urls = extractCandidateRequestUrls(req);

  const requestHashMatched =
    Boolean(incomingRequestHash) &&
    candidateBeks.some((key) => verifySebRequestHash(urls, incomingRequestHash, key));

  const configHashMatched =
    Boolean(incomingConfigHash) &&
    candidateCkhs.some((key) => verifySebRequestHash(urls, incomingConfigHash, key));

  if (!requestHashMatched && !configHashMatched) {
    return {
      valid: false,
      reason:
        'Safe Exam Browser key verification failed. Re-download the latest .seb file from the Launch Card or verify the 64-character Browser Exam Key / Config Key Hash in Cell 2.',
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
    });
    return;
  }
  next();
}
