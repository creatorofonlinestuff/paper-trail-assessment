/** Drizzle persistence for teacher-authored board profiles. */

import { and, desc, eq } from 'drizzle-orm';
import { db } from './index.ts';
import { customBoards } from './schema.ts';
import { normalizeBoardProfile, type BoardProfile } from '../lib/boards/boardMetaSchema.ts';

export interface CustomBoardRecord {
  id: string;
  ownerUid: string;
  slug: string;
  name: string;
  visibility: BoardProfile['visibility'];
  baseTemplateId: string;
  aggregationMode: BoardProfile['gradingScale']['aggregationMode'];
  profile: BoardProfile;
  version: number;
  isPublished: boolean;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface BoardStore {
  list(ownerUid: string): Promise<CustomBoardRecord[]>;
  get(ownerUid: string, id: string): Promise<CustomBoardRecord | null>;
  save(input: { ownerUid: string; profile: BoardProfile; isPublished?: boolean }): Promise<CustomBoardRecord>;
  update(input: {
    ownerUid: string;
    id: string;
    profile: BoardProfile;
    isPublished?: boolean;
  }): Promise<CustomBoardRecord | null>;
}

function toRecord(row: typeof customBoards.$inferSelect): CustomBoardRecord {
  const profile = normalizeBoardProfile((row.profileJson ?? {}) as Partial<BoardProfile>);
  return {
    id: row.id,
    ownerUid: row.ownerUid,
    slug: row.slug,
    name: row.name,
    visibility: profile.visibility,
    baseTemplateId: row.baseTemplateId,
    aggregationMode: profile.gradingScale.aggregationMode,
    profile: { ...profile, id: row.slug, name: row.name, version: row.version },
    version: row.version,
    isPublished: row.isPublished,
    createdAtMs: row.createdAt.getTime(),
    updatedAtMs: row.updatedAt.getTime(),
  };
}

export const drizzleBoardStore: BoardStore = {
  async list(ownerUid) {
    if (!ownerUid) return [];
    const rows = await db
      .select()
      .from(customBoards)
      .where(eq(customBoards.ownerUid, ownerUid))
      .orderBy(desc(customBoards.updatedAt))
      .limit(100);
    return rows.map(toRecord);
  },

  async get(ownerUid, id) {
    if (!ownerUid || !id) return null;
    const [row] = await db
      .select()
      .from(customBoards)
      .where(and(eq(customBoards.ownerUid, ownerUid), eq(customBoards.id, id)))
      .limit(1);
    return row ? toRecord(row) : null;
  },

  async save(input) {
    const profile = normalizeBoardProfile(input.profile);
    const [row] = await db
      .insert(customBoards)
      .values({
        ownerUid: input.ownerUid,
        slug: profile.slug,
        name: profile.name,
        visibility: profile.visibility,
        baseTemplateId: profile.baseTemplateId ?? '',
        aggregationMode: profile.gradingScale.aggregationMode,
        profileJson: profile as unknown as Record<string, unknown>,
        version: profile.version,
        isPublished: Boolean(input.isPublished),
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: [customBoards.ownerUid, customBoards.slug],
        set: {
          name: profile.name,
          visibility: profile.visibility,
          aggregationMode: profile.gradingScale.aggregationMode,
          profileJson: profile as unknown as Record<string, unknown>,
          version: profile.version,
          isPublished: Boolean(input.isPublished),
          updatedAt: new Date(),
        },
      })
      .returning();
    return toRecord(row);
  },

  async update(input) {
    const profile = normalizeBoardProfile(input.profile);
    const [existing] = await db
      .select({ version: customBoards.version })
      .from(customBoards)
      .where(and(eq(customBoards.ownerUid, input.ownerUid), eq(customBoards.id, input.id)))
      .limit(1);
    if (!existing) return null;
    const [row] = await db
      .update(customBoards)
      .set({
        name: profile.name,
        visibility: profile.visibility,
        aggregationMode: profile.gradingScale.aggregationMode,
        profileJson: profile as unknown as Record<string, unknown>,
        version: existing.version + 1,
        ...(input.isPublished === undefined ? {} : { isPublished: input.isPublished }),
        updatedAt: new Date(),
      })
      .where(and(eq(customBoards.ownerUid, input.ownerUid), eq(customBoards.id, input.id)))
      .returning();
    return row ? toRecord(row) : null;
  },
};
