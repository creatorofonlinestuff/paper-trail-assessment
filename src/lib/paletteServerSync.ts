/**
 * Browser binding for the palette catalog's server port.
 *
 * Kept apart from `paletteCatalog.ts` so the store stays testable without
 * Firebase. The HTTP port mirrors the optimistic local cache to
 * `/api/palettes`; every failure is swallowed by the catalog, never the UI.
 */

import {
  configurePaletteServerPort,
  syncPaletteCatalogFromServer,
  type CatalogPalette,
  type PaletteServerPort,
  type PaletteServerRecord,
} from './paletteCatalog.ts';
import { getAuthHeaders } from './authHeaders.ts';

export async function getPaletteAuthHeaders(): Promise<Record<string, string>> {
  return getAuthHeaders();
}

export function createHttpPaletteServerPort(
  fetchImpl: typeof fetch = fetch,
  headers: () => Promise<Record<string, string>> = getPaletteAuthHeaders,
): PaletteServerPort {
  const request = async (path: string, init: RequestInit = {}) => {
    const response = await fetchImpl(`/api/palettes${path}`, {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        ...(await headers()),
        ...((init.headers as Record<string, string>) || {}),
      },
    });
    if (!response.ok) throw new Error(`Palette sync failed (${response.status}).`);
    return response;
  };
  return {
    async list() {
      const payload = await (await request('')).json();
      return Array.isArray(payload?.palettes) ? (payload.palettes as PaletteServerRecord[]) : [];
    },
    async save(record: PaletteServerRecord) {
      await request('', { method: 'POST', body: JSON.stringify(record) });
    },
    async remove(id: string) {
      await request(`/${encodeURIComponent(id)}`, { method: 'DELETE' });
    },
  };
}

let wired = false;

export function ensurePaletteServerSync(): void {
  if (wired) return;
  wired = true;
  configurePaletteServerPort(createHttpPaletteServerPort());
}

/** Pulls the server library into the local catalog; safe to call on mount. */
export async function hydratePaletteCatalog(userId?: string): Promise<CatalogPalette[]> {
  ensurePaletteServerSync();
  return syncPaletteCatalogFromServer(userId);
}

export function resetPaletteServerSyncForTests(): void {
  wired = false;
}
