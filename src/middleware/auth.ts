import crypto from 'crypto';
import type { NextFunction, Request, Response } from 'express';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { adminAuth } from '../lib/firebase-admin.ts';
import firebaseConfig from '../../firebase-applet-config.json' with { type: 'json' };

export interface AuthRequest extends Request {
  user?: DecodedIdToken;
  uid?: string;
  email?: string;
  displayName?: string;
  authKind?: 'firebase' | 'credentials' | 'guest';
  guestCode?: string;
  isSebTicket?: boolean;
}

export type AuthedRequest = AuthRequest;

const SESSION_KEY =
  process.env.SESSION_SECRET ||
  crypto
    .createHash('sha256')
    .update(
      `papertrail-session-key:${process.env.K_SERVICE || 'local'}:${firebaseConfig.projectId || 'default'}:${firebaseConfig.firestoreDatabaseId || 'default'}`,
      'utf8',
    )
    .digest('hex');

export interface PapertrailTokenPayload {
  uid: string;
  email: string;
  displayName: string;
  kind: 'credentials' | 'guest';
  guestCode?: string;
  studentCode?: string;
  sebTicket?: boolean;
  exp: number;
}

export function signPapertrailToken(payload: Omit<PapertrailTokenPayload, 'exp'>, ttlDays = 30): string {
  const full: PapertrailTokenPayload = {
    ...payload,
    exp: Date.now() + ttlDays * 24 * 60 * 60 * 1000,
  };
  const encoded = Buffer.from(JSON.stringify(full), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_KEY).update(encoded).digest('base64url');
  return `pt_${encoded}.${sig}`;
}

export function verifyPapertrailToken(token: string): PapertrailTokenPayload | null {
  if (!token.startsWith('pt_')) return null;
  const raw = token.slice(3);
  const dot = raw.indexOf('.');
  if (dot <= 0) return null;
  const encoded = raw.slice(0, dot);
  const sig = raw.slice(dot + 1);
  const expected = crypto.createHmac('sha256', SESSION_KEY).update(encoded).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const decoded = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as PapertrailTokenPayload;
    if (!decoded?.uid || !decoded?.exp || decoded.exp < Date.now()) return null;
    return decoded;
  } catch {
    return null;
  }
}

export const requireAuth = async (req: AuthRequest, res: Response, next: NextFunction) => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Unauthorized: Missing token' });
    return;
  }

  const token = authHeader.split('Bearer ')[1].trim();
  if (token.startsWith('pt_')) {
    const parsed = verifyPapertrailToken(token);
    if (!parsed) {
      res.status(401).json({ error: 'Session expired or invalid. Please sign in or re-enter your code.' });
      return;
    }
    req.uid = parsed.uid;
    req.email = parsed.email || '';
    req.displayName = parsed.displayName || 'Student';
    req.authKind = parsed.kind;
    req.guestCode = parsed.guestCode;
    req.isSebTicket = Boolean(parsed.sebTicket);
    next();
    return;
  }

  try {
    const decodedToken = await adminAuth.verifyIdToken(token);
    req.user = decodedToken;
    req.uid = decodedToken.uid;
    req.email = decodedToken.email || '';
    req.displayName = decodedToken.name || decodedToken.email?.split('@')[0] || 'Student';
    req.authKind = 'firebase';
    next();
  } catch (error) {
    console.error('Error verifying Firebase ID token:', error);
    res.status(401).json({ error: 'Unauthorized: Invalid token' });
  }
};
