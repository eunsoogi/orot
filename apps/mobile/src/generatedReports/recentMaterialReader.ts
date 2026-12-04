import type { RecentMaterialRow } from './catalog';
import { readProtectedRecentMaterialPage } from './certifiedRecentMaterialPage';
import type { LoadRecentPage } from '../routes/recentSavedMaterialPageTypes';

export type RecentMaterialLoader = LoadRecentPage<RecentMaterialRow>;

/** Resolve the current database for a repository read, irrespective of the
 * last list presentation. Keep the exact cursor and revision tied to that DB. */
export const loadRecentMaterial: RecentMaterialLoader = async (
  before,
  options,
) => {
  if (!options) throw new Error('Missing recent material read owner.');
  const { openLocalAgentMemoryDatabase, isCurrentLocalAgentMemoryDatabase } =
    await import('../storage/secureDatabase');
  const database = await openLocalAgentMemoryDatabase();
  return readProtectedRecentMaterialPage(
    { database, isCurrent: () => isCurrentLocalAgentMemoryDatabase(database) },
    before,
    options,
  );
};
