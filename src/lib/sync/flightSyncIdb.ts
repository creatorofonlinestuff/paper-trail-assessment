/** IndexedDB storage for pending flight-chain uploads, with an in-memory fallback. */

import {
  createMemoryFlightSyncStorage,
  type FlightChainSyncPayload,
  type FlightSyncStorage,
} from '../flightRecorder/syncQueue.ts';

const DEFAULT_DB = 'papertrail:flight-sync:v1';
const STORE = 'pending_sync';

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('IndexedDB request failed.'));
  });
}

function openDatabase(factory: IDBFactory, name: string): Promise<IDBDatabase> {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = factory.open(name, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE)) {
        db.createObjectStore(STORE, { keyPath: 'attemptId' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Could not open the flight sync store.'));
    request.onblocked = () => reject(new Error('The flight sync store is blocked by another tab.'));
  });
}

export async function createFlightSyncIdbStorage(options: {
  indexedDB?: IDBFactory | null;
  databaseName?: string;
} = {}): Promise<FlightSyncStorage> {
  const factory =
    options.indexedDB !== undefined
      ? options.indexedDB
      : typeof indexedDB === 'undefined'
        ? null
        : indexedDB;
  if (!factory) return createMemoryFlightSyncStorage();

  let db: IDBDatabase;
  try {
    db = await openDatabase(factory, options.databaseName || DEFAULT_DB);
  } catch {
    return createMemoryFlightSyncStorage();
  }

  return {
    async loadAll() {
      const transaction = db.transaction(STORE, 'readonly');
      const rows = await requestResult(transaction.objectStore(STORE).getAll());
      return (rows as FlightChainSyncPayload[]).sort((a, b) => a.queuedAtMs - b.queuedAtMs);
    },
    async put(payload) {
      const transaction = db.transaction(STORE, 'readwrite');
      transaction.objectStore(STORE).put(payload);
      await new Promise<void>((resolve, reject) => {
        transaction.oncomplete = () => resolve();
        transaction.onerror = () => reject(transaction.error || new Error('Flight sync write failed.'));
      });
    },
    async remove(attemptId) {
      const transaction = db.transaction(STORE, 'readwrite');
      transaction.objectStore(STORE).delete(attemptId);
      await new Promise<void>((resolve, reject) => {
        transaction.oncomplete = () => resolve();
        transaction.onerror = () => reject(transaction.error || new Error('Flight sync delete failed.'));
      });
    },
  };
}
