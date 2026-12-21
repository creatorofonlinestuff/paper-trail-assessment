/**
 * Firebase SDK edge for the session manager.
 *
 * Everything testable lives in `firebaseSession.ts`; this file only maps the
 * real SDK onto the small adapter interface. Importing it pulls in the
 * Firebase Auth browser bundle, so Node tests use an in-memory adapter.
 */

import {
  GoogleAuthProvider,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  type Auth,
  type User,
} from 'firebase/auth';
import type { FirebaseAuthAdapter, FirebaseIdentity } from './firebaseSession.ts';

export function identityFromFirebaseUser(user: User | null): FirebaseIdentity | null {
  if (!user) return null;
  return {
    uid: user.uid,
    email: user.email ?? undefined,
    displayName: user.displayName ?? undefined,
    emailVerified: user.emailVerified,
    providerId: user.providerData[0]?.providerId,
  };
}

function requireIdentity(user: User | null): FirebaseIdentity {
  const identity = identityFromFirebaseUser(user);
  if (!identity) throw new Error('Firebase completed sign-in without a user.');
  return identity;
}

export function createFirebaseAuthAdapter(
  auth: Auth,
  provider: GoogleAuthProvider = new GoogleAuthProvider(),
): FirebaseAuthAdapter {
  return {
    currentUser: () => identityFromFirebaseUser(auth.currentUser),
    signInWithGoogle: async () => requireIdentity((await signInWithPopup(auth, provider)).user),
    signInWithEmail: async (email, password) =>
      requireIdentity((await signInWithEmailAndPassword(auth, email, password)).user),
    signOut: () => signOut(auth),
    getIdTokenClaims: async () => {
      const user = auth.currentUser;
      if (!user) return {};
      const result = await user.getIdTokenResult();
      return result.claims as Record<string, unknown>;
    },
  };
}
