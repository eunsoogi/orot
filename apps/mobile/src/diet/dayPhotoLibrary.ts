import {
  findRegisteredMealPhotos,
  findExcludedMealPhotos,
  recordMealPhotoExclusions,
} from '@orot/storage';
import { copyDayOriginal } from './dayOriginalCopy';
import { runOnce, type InterruptibleRun } from './interruptibleRun';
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
const DAY_PREVIEW_CHUNK_SIZE = 12;
const DAY_PREVIEW_FALLBACK_CONCURRENCY = 4;

/** Skips registered and (unless rescanning) excluded asset IDs before native decoding. */
export async function preFilterDayIds(
  ids: readonly string[],
  again: boolean,
  db = database,
) {
  if (!ids.length)
    return { candidates: [] as string[], registered: 0, skipped: 0 };
  const store = await db();
  const keys = { assetLocalIds: ids };
  const registered = await findRegisteredMealPhotos(store, keys);
  const excluded = again
    ? { assetLocalIds: new Set<string>() }
    : await findExcludedMealPhotos(store, keys);
  const seen = new Set<string>();
  const candidates: string[] = [];
  let registeredCount = 0;
  let skippedCount = 0;
  for (const id of ids) {
    if (registered.assetLocalIds.has(id) || seen.has(id)) {
      registeredCount++;
      continue;
    }
    seen.add(id);
    if (!again && excluded.assetLocalIds.has(id)) skippedCount++;
    else candidates.push(id);
  }
  return { candidates, registered: registeredCount, skipped: skippedCount };
}

/** Loads 512px previews via batched native calls when available, or bounded `dayPhoto` fallback. */
async function loadDayPreviews(
  ids: readonly string[],
  day: string,
  signal: AbortSignal,
): Promise<DayPhoto[]> {
  if (signal.aborted) throw new Error('Cancelled');
  const native = mealPhotoNative();
  if (typeof native.dayPhotoPreviews === 'function') {
    const photos: DayPhoto[] = [];
    const onAbort = () => {
      native.cancelDayPhotoPreviews?.().catch(() => {});
    };
    signal.addEventListener('abort', onAbort, { once: true });
    try {
      for (let i = 0; i < ids.length; i += DAY_PREVIEW_CHUNK_SIZE) {
        if (signal.aborted) throw new Error('Cancelled');
        const batch = await native
          .dayPhotoPreviews(ids.slice(i, i + DAY_PREVIEW_CHUNK_SIZE), day)
          .catch(() => []);
        if (signal.aborted) throw new Error('Cancelled');
        photos.push(...batch.filter(Boolean));
      }
      return photos;
    } finally {
      signal.removeEventListener('abort', onAbort);
    }
  }
  const ordered: Array<DayPhoto | null> = Array(ids.length).fill(null);
  let nextIndex = 0;
  const workers = Math.min(DAY_PREVIEW_FALLBACK_CONCURRENCY, ids.length);
  await Promise.all(
    Array.from({ length: workers }, async () => {
      while (!signal.aborted) {
        const index = nextIndex++;
        if (index >= ids.length) return;
        const photo = await native
          .dayPhoto(ids[index]!, day, null)
          .catch(() => null);
        if (!signal.aborted) ordered[index] = photo;
      }
    }),
  );
  if (signal.aborted) throw new Error('Cancelled');
  return ordered.filter((photo): photo is DayPhoto => photo !== null);
}

export async function scanDay(
  day: string,
  again: boolean,
  signal: AbortSignal,
  db = database,
) {
  const info = await mealPhotoNative().dayPhotos(day);
  if (signal.aborted) throw new Error('Cancelled');
  const pre = await preFilterDayIds(info.ids ?? [], again, db);
  if (signal.aborted) throw new Error('Cancelled');
  const photos = pre.candidates.length
    ? await loadDayPreviews(pre.candidates, day, signal)
    : [];
  const filtered = photos.length
    ? await filterDay(photos, again, db)
    : { fresh: [], registered: 0, skipped: 0 };
  return {
    ...info,
    fresh: filtered.fresh,
    registered: pre.registered + filtered.registered,
    skipped: pre.skipped + filtered.skipped,
    failed: pre.candidates.length - photos.length,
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
  run: InterruptibleRun = runOnce,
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
      const result = await copyDayOriginal(asset, day, run);
      if (!result) {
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
    const existing = await run(async () =>
      findRegisteredMealPhotos(await database(), {
        contentHashes: prepared.map(photo => photo.contentHash),
      }),
    );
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
    if (repeated.length) await run(() => repository.discardPhotos(repeated));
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
