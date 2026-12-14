import {
  findRegisteredMealPhotos,
  findExcludedMealPhotos,
  recordMealPhotoExclusions,
} from '@orot/storage';
import { mealPhotoNative, type DayPhoto } from './mealPhotoNative';
import {
  prepareImportedPhotos,
  suggestMealDrafts,
  type PreparedMealPhoto,
} from './mealRegistration';
import type { DietRepository } from './dietRepository';

async function database() {
  const { openLocalAgentMemoryDatabase } =
    require('../storage/secureDatabase') as typeof import('../storage/secureDatabase');
  return openLocalAgentMemoryDatabase();
}

// Check both identities: editing a library asset changes its bytes, copying it changes its ID.
export async function filterDay(
  photos: DayPhoto[],
  again: boolean,
  db = database,
) {
  const store = await db();
  const keys = {
    contentHashes: photos.map(p => p.contentHash),
    assetLocalIds: photos.map(p => p.assetLocalId),
  };
  const registered = await findRegisteredMealPhotos(store, keys);
  const excluded = await findExcludedMealPhotos(store, keys);
  const seen = new Set<string>();
  const fresh: DayPhoto[] = [];
  let skipped = 0;
  for (const p of photos) {
    if (
      registered.assetLocalIds.has(p.assetLocalId) ||
      registered.contentHashes.has(p.contentHash) ||
      seen.has(p.contentHash)
    )
      continue;
    seen.add(p.contentHash);
    if (
      !again &&
      (excluded.assetLocalIds.has(p.assetLocalId) ||
        excluded.contentHashes.has(p.contentHash))
    )
      skipped++;
    else fresh.push(p);
  }
  return { fresh, skipped, registered: photos.length - fresh.length - skipped };
}
export async function scanDay(
  day: string,
  again: boolean,
  signal: AbortSignal,
) {
  const native = mealPhotoNative();
  const info = await native.dayPhotos(day);
  const photos: DayPhoto[] = [];
  for (const id of info.ids ?? []) {
    if (signal.aborted) throw new Error('Cancelled');
    const photo = await native.dayPhoto(id, day, null).catch(() => null);
    if (photo) photos.push(photo);
  }
  return {
    ...info,
    ...(photos.length
      ? await filterDay(photos, again)
      : { fresh: [], registered: 0, skipped: 0 }),
    failed: (info.ids?.length ?? 0) - photos.length,
  };
}

export type ExcludedDayPhoto = {
  assetLocalId: string;
  contentHash: string;
  localDate: string;
};

/** Persist day-photo exclusions only after the user confirms proceeding past staging/retry. */
export async function persistDayExclusions(
  excluded: readonly ExcludedDayPhoto[],
  db = database,
) {
  if (!excluded.length) return;
  await recordMealPhotoExclusions(
    await db(),
    [...excluded],
    new Date().toISOString(),
  );
}

// Only materialize checked assets for the existing per-meal confirmation and retry flow.
export async function stageDay(
  day: string,
  photos: DayPhoto[],
  chosen: Set<string>,
  repository: DietRepository,
  signal: AbortSignal,
  retained: readonly PreparedMealPhoto[] = [],
) {
  const failed: DayPhoto[] = [];
  const prepared: PreparedMealPhoto[] = [];
  const ids: string[] = [];
  const excluded = photos
    .filter(p => !chosen.has(p.assetLocalId))
    .map(({ assetLocalId, contentHash }) => ({
      assetLocalId,
      contentHash,
      localDate: day,
    }));
  try {
    for (const asset of photos) {
      if (signal.aborted) throw new Error('Cancelled');
      if (!chosen.has(asset.assetLocalId)) continue;
      const result = await mealPhotoNative()
        .dayPhoto(asset.assetLocalId, day, asset.revision ?? asset.contentHash)
        .catch(() => null);
      if (result?.status !== 'stored') {
        failed.push(asset);
        continue;
      }
      ids.push(result.id);
      const { photos: items } = prepareImportedPhotos([result], {
        asset,
        now: new Date().toISOString(),
        deviceOffsetMinutes: -new Date(asset.assetAt).getTimezoneOffset(),
      });
      prepared.push(...items);
    }
    if (signal.aborted) throw new Error('Cancelled');
    // A cloud rendition and a local original can have different preview digests.
    // Compare the actual originals once Photos has returned them, before building drafts.
    const existing = await findRegisteredMealPhotos(await database(), {
      contentHashes: prepared.map(photo => photo.contentHash),
    });
    const seen = new Set([
      ...existing.contentHashes,
      ...retained.map(p => p.contentHash),
    ]);
    const unique = prepared.filter(photo => {
      if (seen.has(photo.contentHash)) return false;
      seen.add(photo.contentHash);
      return true;
    });
    const kept = new Set(unique.map(photo => photo.id));
    const repeated = ids.filter(id => !kept.has(id));
    if (repeated.length) await repository.discardPhotos(repeated);
    if (signal.aborted) throw new Error('Cancelled');
    return {
      drafts: suggestMealDrafts([...retained, ...unique]),
      registered: repeated.length,
      failed,
      ids: [...kept],
      excluded,
    };
  } catch (error) {
    await repository.discardPhotos(ids);
    throw error;
  }
}
