/**
 * Authorization headers for browser-side sync calls.
 * Prefers the in-memory session, then the Firebase SDK, and fails open to `{}`
 * so an offline client never crashes a UI effect.
 */

import { auth } from './firebase.ts';
import { getInMemoryAuthSession } from './cloudClient.ts';

export async function getAuthHeaders(): Promise<Record<string, string>> {
  try {
    const memory = getInMemoryAuthSession();
    if (memory?.token) return { Authorization: `Bearer ${memory.token}` };
    if (auth.currentUser) {
      const token = await auth.currentUser.getIdToken();
      if (token) return { Authorization: `Bearer ${token}` };
    }
  } catch {}
  return {};
}
