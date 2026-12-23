/** Drizzle persistence for export-access requests. Passwords are never stored here. */

import { desc, eq } from 'drizzle-orm';
import { db } from './index.ts';
import { exportAccessRequests } from './schema.ts';
import type { ExportAccessDecision, ExportAccessRequest } from '../lib/security/lockedExport.ts';

function toRecord(row: typeof exportAccessRequests.$inferSelect): ExportAccessRequest {
  const history = Array.isArray(row.historyJson) ? (row.historyJson as ExportAccessDecision[]) : [];
  return {
    id: row.id,
    testId: row.testId,
    testTitle: row.testTitle,
    requester: row.requesterName,
    ...(row.contact ? { contact: row.contact } : {}),
    reason: row.reason,
    status: row.status === 'approved' || row.status === 'denied' ? row.status : 'pending',
    createdAtMs: row.createdAt.getTime(),
    history,
  };
}

export interface ExportAccessStore {
  create(request: ExportAccessRequest, requesterUid: string): Promise<ExportAccessRequest>;
  list(limit?: number): Promise<ExportAccessRequest[]>;
  listForRequester(requesterUid: string, limit?: number): Promise<ExportAccessRequest[]>;
  find(id: string): Promise<ExportAccessRequest | null>;
  updateDecision(request: ExportAccessRequest): Promise<ExportAccessRequest | null>;
}

export const drizzleExportAccessStore: ExportAccessStore = {
  async create(request, requesterUid) {
    const [row] = await db
      .insert(exportAccessRequests)
      .values({
        id: request.id,
        testId: request.testId,
        testTitle: request.testTitle,
        requesterUid,
        requesterName: request.requester,
        contact: request.contact || '',
        reason: request.reason,
        status: request.status,
        historyJson: request.history,
        updatedAt: new Date(request.createdAtMs),
      })
      .returning();
    return toRecord(row);
  },

  async list(limit = 100) {
    const rows = await db
      .select()
      .from(exportAccessRequests)
      .orderBy(desc(exportAccessRequests.createdAt))
      .limit(Math.max(1, Math.min(500, limit)));
    return rows.map(toRecord);
  },

  async listForRequester(requesterUid, limit = 20) {
    if (!requesterUid) return [];
    const rows = await db
      .select()
      .from(exportAccessRequests)
      .where(eq(exportAccessRequests.requesterUid, requesterUid))
      .orderBy(desc(exportAccessRequests.createdAt))
      .limit(Math.max(1, Math.min(100, limit)));
    return rows.map(toRecord);
  },

  async find(id) {
    const [row] = await db
      .select()
      .from(exportAccessRequests)
      .where(eq(exportAccessRequests.id, id))
      .limit(1);
    return row ? toRecord(row) : null;
  },

  async updateDecision(request) {
    const [row] = await db
      .update(exportAccessRequests)
      .set({ status: request.status, historyJson: request.history, updatedAt: new Date() })
      .where(eq(exportAccessRequests.id, request.id))
      .returning();
    return row ? toRecord(row) : null;
  },
};
