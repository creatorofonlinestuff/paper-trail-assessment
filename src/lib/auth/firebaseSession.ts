/**
 * Firebase Auth session with Teacher/Student custom claims and an offline
 * WebCrypto-signed fallback.
 *
 * The online path is Firebase Authentication (Google, Email/Password). The
 * role always comes from the ID-token custom claims - a client can never
 * promote itself by editing storage, because the offline record is an
 * HMAC-SHA256 signed token verified before it is trusted:
 *
 *   primary        Firebase ID token verified by the provider
 *   offline        `ptoff_` HMAC session, short-lived, verified with WebCrypto
 *
 * The signed token is issued on every successful online sign-in, so a
 * zero-signal classroom keeps the same uid and role instead of locking an
 * active user out. A tampered or expired token restores nothing.
 *
 * Firestore access is scoped per identity: `userScopedFirestore` prefixes
 * every collection with `users/<uid>/`, so the same durable bridge can never
 * read or write another user's mirrored blocks.
 */

import { FirebaseBridge, type FirestoreLike } from '../sync/firebaseBridge.ts';
import type { IdbTransport } from '../sync/idbTransport.ts';
import {
  backupKeyFor,
  readSafeJson,
  removeSafe,
  writeSafeJson,
  type SafeStorage,
} from '../storage/safeLocalStore.ts';
import { signOfflineSession, verifyOfflineSession } from '../resilience/offlineSessionToken.ts';

export type SessionRole = 'teacher' | 'student';

export const SESSION_STORAGE_KEY = 'papertrail:firebase-session';
export const SESSION_SCHEMA_VERSION = 1;
export const DEFAULT_SESSION_TTL_MS = 12 * 60 * 60 * 1000;

export interface FirebaseIdentity {
  uid: string;
  email?: string;
  displayName?: string;
  emailVerified?: boolean;
  providerId?: string;
}

/** Thin, injectable edge over the Firebase SDK (tests use an in-memory fake). */
export interface FirebaseAuthAdapter {
  currentUser(): FirebaseIdentity | null;
  signInWithGoogle(): Promise<FirebaseIdentity>;
  signInWithEmail(email: string, password: string): Promise<FirebaseIdentity>;
  signOut(): Promise<void>;
  getIdTokenClaims?(): Promise<Record<string, unknown>>;
}

export interface ParsedRoleClaims {
  role: SessionRole;
  admin: boolean;
  schoolId: string | null;
  assessmentIds: string[];
}

export interface FirebaseSessionState {
  uid: string;
  email: string | null;
  displayName: string | null;
  role: SessionRole;
  admin: boolean;
  schoolId: string | null;
  assessmentIds: string[];
  tier: 'primary' | 'offline_session';
  degraded: boolean;
  issuedAtMs: number;
  expiresAtMs: number;
}

export interface FirebaseSessionOptions {
  auth: FirebaseAuthAdapter;
  storage?: SafeStorage | null;
  /** Server-issued fallback secret. Omit to disable signed offline restore. */
  offlineSecret?: string;
  nowMs?: () => number;
  ttlMs?: number;
  storageKey?: string;
}

interface StoredSession {
  state: FirebaseSessionState;
  offlineToken: string | null;
}

const TEACHER_ROLE_VALUES = new Set(['teacher', 'admin', 'owner', 'instructor', 'staff', 'faculty']);

/** Custom claims win over storage: only an explicit teacher claim grants the role. */
export function parseRoleClaims(raw?: Record<string, unknown> | null): ParsedRoleClaims {
  const claims = raw && typeof raw === 'object' ? raw : {};
  const declared = String(claims.role ?? claims.user_role ?? claims.userRole ?? '').trim().toLowerCase();
  const teacherFlag = claims.teacher === true || claims.isTeacher === true || claims.is_teacher === true;
  const role: SessionRole = teacherFlag || TEACHER_ROLE_VALUES.has(declared) ? 'teacher' : 'student';
  const assessmentList = claims.assessments ?? claims.assessmentIds ?? claims.assessment_ids;
  const assessmentIds = Array.isArray(assessmentList)
    ? assessmentList.map((id) => String(id)).filter(Boolean)
    : [];
  const schoolId = claims.schoolId ?? claims.school_id ?? claims.tenantId;
  return {
    role,
    admin: claims.admin === true || declared === 'admin' || declared === 'owner',
    schoolId: schoolId ? String(schoolId) : null,
    assessmentIds,
  };
}

export function normalizeIdentity(identity: FirebaseIdentity | null | undefined): FirebaseIdentity | null {
  const uid = String(identity?.uid || '').trim();
  if (!uid) return null;
  return {
    uid,
    email: identity?.email ? String(identity.email) : undefined,
    displayName: identity?.displayName ? String(identity.displayName) : undefined,
    emailVerified: Boolean(identity?.emailVerified),
    providerId: identity?.providerId ? String(identity.providerId) : undefined,
  };
}

export class FirebaseSessionManager {
  private readonly auth: FirebaseAuthAdapter;
  private readonly storage: SafeStorage | null;
  private readonly offlineSecret: string;
  private readonly nowMs: () => number;
  private readonly ttlMs: number;
  private readonly storageKey: string;

  constructor(options: FirebaseSessionOptions) {
    if (!options?.auth) throw new Error('The Firebase session needs an auth adapter.');
    this.auth = options.auth;
    this.storage = options.storage ?? null;
    this.offlineSecret = String(options.offlineSecret || '');
    this.nowMs = options.nowMs || (() => Date.now());
    this.ttlMs = Math.max(60_000, Math.trunc(Number(options.ttlMs) || DEFAULT_SESSION_TTL_MS));
    this.storageKey = options.storageKey || SESSION_STORAGE_KEY;
  }

  async signInWithGoogle(): Promise<FirebaseSessionState> {
    return this.establish(await this.auth.signInWithGoogle());
  }

  async signInWithEmail(email: string, password: string): Promise<FirebaseSessionState> {
    const cleanEmail = String(email || '').trim();
    if (!cleanEmail) throw new Error('An email is required to sign in.');
    if (!String(password || '')) throw new Error('A password is required to sign in.');
    return this.establish(await this.auth.signInWithEmail(cleanEmail, String(password)));
  }

  /**
   * Online first; the signed offline session is only offered when the primary
   * provider is unavailable, so a healthy Firebase session is never bypassed.
   */
  async restore(options: { primaryAvailable?: boolean } = {}): Promise<FirebaseSessionState | null> {
    if (options.primaryAvailable !== false) {
      try {
        const identity = normalizeIdentity(this.auth.currentUser());
        if (identity) return await this.establish(identity);
      } catch {
        // fall through to the offline tier
      }
    }
    return this.restoreOffline();
  }

  /** Synchronous peek at the unexpired cached state (no signature check). */
  cached(): FirebaseSessionState | null {
    const stored = this.readStored();
    const state = stored?.state ?? null;
    if (!state || state.expiresAtMs <= this.nowMs()) return null;
    return state;
  }

  async signOut(): Promise<void> {
    try {
      await this.auth.signOut();
    } finally {
      removeSafe(this.storage, this.storageKey);
      // The self-healing store mirrors a backup slot; a signed-out session
      // must not be resurrected from it on the next read.
      removeSafe(this.storage, backupKeyFor(this.storageKey));
    }
  }

  private async establish(identity: FirebaseIdentity): Promise<FirebaseSessionState> {
    const normalized = normalizeIdentity(identity);
    if (!normalized) throw new Error('Firebase returned no user identity.');
    let claims: Record<string, unknown> = {};
    if (this.auth.getIdTokenClaims) {
      try {
        claims = await this.auth.getIdTokenClaims();
      } catch {
        claims = {};
      }
    }
    const parsed = parseRoleClaims(claims);
    const now = this.nowMs();
    const state: FirebaseSessionState = {
      uid: normalized.uid,
      email: normalized.email ?? null,
      displayName: normalized.displayName ?? null,
      role: parsed.role,
      admin: parsed.admin,
      schoolId: parsed.schoolId,
      assessmentIds: parsed.assessmentIds,
      tier: 'primary',
      degraded: false,
      issuedAtMs: now,
      expiresAtMs: now + this.ttlMs,
    };
    await this.persist(state);
    return state;
  }

  private async persist(state: FirebaseSessionState): Promise<void> {
    const offlineToken = this.offlineSecret
      ? await signOfflineSession(
          {
            uid: state.uid,
            role: state.role,
            displayName: state.displayName ?? undefined,
            exp: Math.floor(state.expiresAtMs / 1000),
          },
          this.offlineSecret,
          { nowMs: state.issuedAtMs },
        )
      : null;
    writeSafeJson(
      this.storage,
      this.storageKey,
      { state, offlineToken } satisfies StoredSession,
      SESSION_SCHEMA_VERSION,
      state.issuedAtMs,
    );
  }

  private readStored(): StoredSession | null {
    const result = readSafeJson<StoredSession | null>(this.storage, this.storageKey, {
      schemaVersion: SESSION_SCHEMA_VERSION,
      fallback: null,
      nowMs: this.nowMs(),
    });
    return result.data ?? null;
  }

  private async restoreOffline(): Promise<FirebaseSessionState | null> {
    const stored = this.readStored();
    if (!stored?.offlineToken || !this.offlineSecret) return null;
    const verified = await verifyOfflineSession(stored.offlineToken, this.offlineSecret, this.nowMs());
    if (!verified.ok || !verified.claims) return null;
    const claims = verified.claims;
    const base = stored.state;
    const sameUser = Boolean(base && base.uid === claims.uid);
    const role: SessionRole = claims.role === 'teacher' ? 'teacher' : 'student';
    return {
      uid: claims.uid,
      email: sameUser ? base.email : null,
      displayName: claims.displayName ?? (sameUser ? base.displayName : null),
      role,
      admin: sameUser ? base.admin && role === 'teacher' : false,
      schoolId: sameUser ? base.schoolId : null,
      assessmentIds: sameUser ? base.assessmentIds : [],
      tier: 'offline_session',
      degraded: true,
      issuedAtMs: (claims.iat ?? 0) * 1000,
      expiresAtMs: claims.exp * 1000,
    };
  }
}

/* --------------------------- identity-scoped Firestore --------------------------- */

export function sanitizeScopeSegment(value: string, fallback = 'anonymous'): string {
  const clean = String(value || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '-')
    .replace(/-+/g, '-')
    .slice(0, 128);
  return clean || fallback;
}

export function userScopePath(identity: Pick<FirebaseSessionState, 'uid'>): string {
  return `users/${sanitizeScopeSegment(identity.uid)}`;
}

function scopedCollection(scope: string, collection: string): string {
  const clean = String(collection || 'unnamed').replace(/[^a-zA-Z0-9_:-]/g, '-');
  return `${scope}/${clean}`;
}

/** Every Firestore call is transparently prefixed with `users/<uid>/`. */
export function userScopedFirestore(
  firestore: FirestoreLike,
  identity: Pick<FirebaseSessionState, 'uid'>,
): FirestoreLike {
  if (!firestore) throw new Error('A Firestore adapter is required.');
  const scope = userScopePath(identity);
  return {
    get: (collection, id) => firestore.get(scopedCollection(scope, collection), id),
    set: (collection, id, data, options) => firestore.set(scopedCollection(scope, collection), id, data, options),
    query: (collection, field, value, limit) => firestore.query(scopedCollection(scope, collection), field, value, limit),
  };
}

export function scopedCollectionPath(
  identity: Pick<FirebaseSessionState, 'uid'>,
  namespace: string,
  collection: string,
): string {
  return scopedCollection(userScopePath(identity), `${String(namespace || 'papertrail')}:${String(collection)}`);
}

export function firestorePathsForSession(
  identity: Pick<FirebaseSessionState, 'uid'>,
  namespace = 'papertrail',
): Record<'session_snapshots' | 'merkle_blocks' | 'delta_outbox' | 'bridge_meta', string> {
  return {
    session_snapshots: scopedCollectionPath(identity, namespace, 'session_snapshots'),
    merkle_blocks: scopedCollectionPath(identity, namespace, 'merkle_blocks'),
    delta_outbox: scopedCollectionPath(identity, namespace, 'delta_outbox'),
    bridge_meta: scopedCollectionPath(identity, namespace, 'bridge_meta'),
  };
}

export function createUserScopedBridge(options: {
  firestore: FirestoreLike;
  transport: IdbTransport;
  session: Pick<FirebaseSessionState, 'uid'>;
  namespace?: string;
  deviceId?: string;
  nowMs?: () => number;
  maxDocs?: number;
}): FirebaseBridge {
  return new FirebaseBridge({
    firestore: userScopedFirestore(options.firestore, options.session),
    transport: options.transport,
    namespace: options.namespace,
    deviceId: options.deviceId,
    nowMs: options.nowMs,
    maxDocs: options.maxDocs,
  });
}
