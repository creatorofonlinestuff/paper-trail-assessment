/**
 * IndexedDB-backed append-only storage for the exam flight recorder.
 *
 * Events are inserted as individual rows (never overwritten); `save` only
 * appends rows that are not already present. When IndexedDB is unavailable the
 * same contract degrades to in-memory storage instead of throwing.
 */

import {
  createMemoryFlightStorage,
  type FlightEvent,
  type FlightRecorderStorage,
} from '../security/examFlightRecorder.ts';

const DEFAULT_DB = 'papertrail:flight-recorder:v1';
const STORE = 'flight_events';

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
        const store = db.createObjectStore(STORE, { keyPath: 'id', autoIncrement: true });
        store.createIndex('sessionId', 'sessionId');
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Could not open the flight recorder.'));
    request.onblocked = () => reject(new Error('The flight recorder is blocked by another tab.'));
  });
}

export async function createFlightRecorderIdbStorage(options: {
  indexedDB?: IDBFactory | null;
  databaseName?: string;
} = {}): Promise<FlightRecorderStorage> {
  const factory =
    options.indexedDB !== undefined
      ? options.indexedDB
      : typeof indexedDB === 'undefined'
        ? null
        : indexedDB;
  if (!factory) return createMemoryFlightStorage();

  let db: IDBDatabase;
  try {
    db = await openDatabase(factory, options.databaseName || DEFAULT_DB);
  } catch {
    return createMemoryFlightStorage();
  }

  const readAll = async (sessionId: string): Promise<FlightEvent[]> => {
    const transaction = db.transaction(STORE, 'readonly');
    const rows = await requestResult(
      transaction.objectStore(STORE).index('sessionId').getAll(sessionId),
    );
    return (rows as Array<FlightEvent & { sessionId: string; id?: number }>)
      .sort((a, b) => a.sequence - b.sequence)
      .map(({ id: _id, sessionId: _sessionId, ...event }) => event as FlightEvent);
  };

  const appendMany = async (sessionId: string, events: readonly FlightEvent[]): Promise<void> => {
    if (events.length === 0) return;
    const transaction = db.transaction(STORE, 'readwrite');
    const store = transaction.objectStore(STORE);
    for (const event of events) store.add({ ...event, sessionId });
    await new Promise<void>((resolve, reject) => {
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error || new Error('Flight recorder write failed.'));
      transaction.onabort = () => reject(transaction.error || new Error('Flight recorder write aborted.'));
    });
  };

  return {
    load: readAll,
    async append(sessionId, event) {
      await appendMany(sessionId, [event]);
    },
    async save(sessionId, chain) {
      const existing = await readAll(sessionId);
      const known = new Set(existing.map((event) => event.eventHash));
      await appendMany(
        sessionId,
        chain.filter((event) => !known.has(event.eventHash)),
      );
    },
  };
}
