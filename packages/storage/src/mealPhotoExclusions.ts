import type { SqlExecutor } from './sql';

/**
 * Photos the person declined during day classification. They are filtered out
 * before any later classification request, so a declined photo is never sent
 * or suggested again unless the person explicitly asks to classify again.
 * Only identifiers are kept: no image, thumbnail or location.
 */
export interface MealPhotoExclusion {
  readonly contentHash: string | null;
  readonly assetLocalId: string | null;
  readonly localDate: string;
}

export async function recordMealPhotoExclusions(
  executor: SqlExecutor,
  exclusions: readonly MealPhotoExclusion[],
  excludedAt: string,
): Promise<void> {
  for (const exclusion of exclusions) {
    if (!exclusion.contentHash && !exclusion.assetLocalId)
      throw new Error('An excluded photo needs an identifier.');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(exclusion.localDate))
      throw new RangeError('Invalid local date.');
    await executor.execute(
      'INSERT OR IGNORE INTO meal_photo_exclusions (content_hash, asset_local_id, local_date, excluded_at) VALUES (?, ?, ?, ?)',
      [exclusion.contentHash, exclusion.assetLocalId, exclusion.localDate, excludedAt],
    );
  }
}

export async function findExcludedMealPhotos(
  executor: SqlExecutor,
  keys: { readonly contentHashes?: readonly string[]; readonly assetLocalIds?: readonly string[] },
): Promise<{ readonly contentHashes: Set<string>; readonly assetLocalIds: Set<string> }> {
  const rows = await executor.execute(
    'SELECT content_hash, asset_local_id FROM meal_photo_exclusions WHERE content_hash IN (SELECT value FROM json_each(?)) OR asset_local_id IN (SELECT value FROM json_each(?))',
    [JSON.stringify(keys.contentHashes ?? []), JSON.stringify(keys.assetLocalIds ?? [])],
  );
  const contentHashes = new Set<string>();
  const assetLocalIds = new Set<string>();
  for (const row of rows.rows) {
    if (typeof row.content_hash === 'string') contentHashes.add(row.content_hash);
    if (typeof row.asset_local_id === 'string') assetLocalIds.add(row.asset_local_id);
  }
  return { contentHashes, assetLocalIds };
}
