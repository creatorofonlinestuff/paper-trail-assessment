/**
 * Public surface of the local-first sync layer.
 *
 * IdbTransport is the local commit point; FirebaseBridge mirrors to Firestore.
 * Import from this barrel instead of reaching into individual files.
 */

export * from './idbTransport.ts';
export * from './firebaseBridge.ts';
