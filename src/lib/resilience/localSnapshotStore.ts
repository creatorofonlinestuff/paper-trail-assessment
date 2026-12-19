/**
 * AES-256-GCM encrypted local snapshots.
 *
 * When the primary database is unreachable, exam state is sealed on the device
 * and reconciled later. Only ciphertext is written to storage; the index of ids
 * is sealed too, so nothing about a student's attempt leaks from storage alone.
 */

import { openExamData, sealExamData, type SealedExamData } from '../examDataVault.ts';

export interface SnapshotRecord<T = unknown> {
  id: string;
  version: number;
  updatedAtMs: number;
  data: T;
}

export interface SnapshotStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

const INDEX_SUFFIX = '__index';
const ID_PATTERN = /^[A-Za-z0-9_.:-]{1,160}$/;

export class LocalSnapshotStore {
  private readonly storage: SnapshotStorage;
  private readonly secret: string;
  private readonly prefix: string;

  constructor(storage: SnapshotStorage, secret: string, prefix = 'papertrail:snapshot:v1:') {
    this.storage = storage;
    this.secret = secret;
    this.prefix = prefix;
  }

  private key(id: string): string {
    return `${this.prefix}${id}`;
  }

  private async readIndex(): Promise<string[]> {
    const raw = this.storage.getItem(`${this.prefix}${INDEX_SUFFIX}`);
    if (!raw) return [];
    try {
      const ids = await openExamData<string[]>(JSON.parse(raw), {
        secret: this.secret,
        aad: `${this.prefix}${INDEX_SUFFIX}`,
      });
      return Array.isArray(ids) ? ids : [];
    } catch {
      return [];
    }
  }

  private async writeIndex(ids: string[]): Promise<void> {
    const sealed = await sealExamData(ids, { secret: this.secret, aad: `${this.prefix}${INDEX_SUFFIX}` });
    this.storage.setItem(`${this.prefix}${INDEX_SUFFIX}`, JSON.stringify(sealed));
  }

  async save<T>(record: SnapshotRecord<T>): Promise<SealedExamData> {
    if (!ID_PATTERN.test(record.id)) throw new Error('Invalid snapshot id.');
    const sealed = await sealExamData(record, { secret: this.secret, aad: this.key(record.id) });
    this.storage.setItem(this.key(record.id), JSON.stringify(sealed));
    const ids = await this.readIndex();
    if (!ids.includes(record.id)) await this.writeIndex([...ids, record.id]);
    return sealed;
  }

  async load<T = unknown>(id: string): Promise<SnapshotRecord<T> | null> {
    if (!ID_PATTERN.test(id)) return null;
    const raw = this.storage.getItem(this.key(id));
    if (!raw) return null;
    try {
      return await openExamData<SnapshotRecord<T>>(JSON.parse(raw), { secret: this.secret, aad: this.key(id) });
    } catch {
      this.storage.removeItem(this.key(id));
      return null;
    }
  }

  async listIds(): Promise<string[]> {
    return this.readIndex();
  }

  async remove(id: string): Promise<void> {
    this.storage.removeItem(this.key(id));
    const ids = await this.readIndex();
    await this.writeIndex(ids.filter((existing) => existing !== id));
  }

  async exportAll(): Promise<SnapshotRecord[]> {
    const ids = await this.readIndex();
    const records = await Promise.all(ids.map((id) => this.load(id)));
    return records.filter((record): record is SnapshotRecord => record !== null);
  }
}

export interface ReconciliationConflict {
  id: string;
  local: SnapshotRecord;
  remote: SnapshotRecord;
  resolution: 'push' | 'pull' | 'teacher_review';
}

export interface ReconciliationPlan {
  push: SnapshotRecord[];
  pull: SnapshotRecord[];
  conflicts: ReconciliationConflict[];
  unchanged: string[];
}

/** Decides what to sync after the primary database comes back. */
export function planReconciliation(local: SnapshotRecord[], remote: SnapshotRecord[]): ReconciliationPlan {
  const plan: ReconciliationPlan = { push: [], pull: [], conflicts: [], unchanged: [] };
  const remoteById = new Map(remote.map((record) => [record.id, record]));
  const localIds = new Set(local.map((record) => record.id));

  for (const localRecord of local) {
    const remoteRecord = remoteById.get(localRecord.id);
    if (!remoteRecord) {
      plan.push.push(localRecord);
      continue;
    }
    const localJson = JSON.stringify(localRecord.data);
    const remoteJson = JSON.stringify(remoteRecord.data);
    if (localJson === remoteJson) {
      plan.unchanged.push(localRecord.id);
      continue;
    }
    if (localRecord.updatedAtMs > remoteRecord.updatedAtMs) {
      plan.push.push(localRecord);
    } else if (remoteRecord.updatedAtMs > localRecord.updatedAtMs) {
      plan.pull.push(remoteRecord);
    } else if (localRecord.version > remoteRecord.version) {
      plan.push.push(localRecord);
    } else if (remoteRecord.version > localRecord.version) {
      plan.pull.push(remoteRecord);
    } else {
      plan.conflicts.push({
        id: localRecord.id,
        local: localRecord,
        remote: remoteRecord,
        resolution: 'teacher_review',
      });
    }
  }

  for (const remoteRecord of remote) {
    if (!localIds.has(remoteRecord.id)) plan.pull.push(remoteRecord);
  }
  return plan;
}
