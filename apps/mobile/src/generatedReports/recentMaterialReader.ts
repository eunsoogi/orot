import type { RecentMaterialRow } from './catalog';
import {
  readProtectedRecentMaterialPage,
  recentMaterialCursorForPageRow,
  requireRecentMaterialCursorScope,
} from './certifiedRecentMaterialPage';
import type { LoadRecentPage } from '../routes/recentSavedMaterialPageTypes';

export type RecentMaterialLoader = LoadRecentPage<RecentMaterialRow>;

const canonicalMaterialScope = {};

const load: RecentMaterialLoader = async (before, options) => {
  if (!options) throw new Error('Missing recent material read owner.');
  requireRecentMaterialCursorScope(before, canonicalMaterialScope);
  const { openLocalAgentMemoryDatabase, isCurrentLocalAgentMemoryDatabase } =
    await import('../storage/secureDatabase');
  requireRecentMaterialCursorScope(before, canonicalMaterialScope);
  const database = await openLocalAgentMemoryDatabase();
  return readProtectedRecentMaterialPage(
    { database, isCurrent: () => isCurrentLocalAgentMemoryDatabase(database) },
    before,
    options,
    canonicalMaterialScope,
  );
};

/** Use the canonical owner for a first page, but never renew an old cursor. */
export const loadRecentMaterial = Object.assign(load, {
  cursorForPageRow: recentMaterialCursorForPageRow,
});
