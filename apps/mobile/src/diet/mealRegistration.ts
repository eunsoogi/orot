import {
  groupMealPhotosByTime,
  resolveMealPhotoTime,
  uniqueMealPhotosByContent,
  type MealPhoto,
} from '@orot/domain';
import type {
  MealPhotoImportFailure,
  MealPhotoImportResult,
} from './mealPhotoNative';

/**
 * Turns native import results into photos with resolved times and suggested meals (SPEC 5.1-5.2, 4.4).
 * Pure functions only: saving and file cleanup live in `dietRepository.ts`.
 */
export type PreparedMealPhoto = Omit<MealPhoto, 'mealId' | 'order'>;

export interface PhotoPreparation {
  readonly photos: readonly PreparedMealPhoto[];
  /** One reason per photo that could not be stored, in selection order. */
  readonly failures: readonly MealPhotoImportFailure[];
  /** Place of each failure in the selection, from 1, as the picker numbers photos. */
  readonly failedPositions: readonly number[];
  /** Stored files that repeat another photo of the same selection; their files are discarded. */
  readonly repeatedIds: readonly string[];
}

export interface PreparationContext {
  readonly now: string;
  readonly deviceOffsetMinutes: number;
  /** Set for in-app camera shots: the instant the shutter was pressed. */
  readonly asset?: { assetAt: string; assetLocalId: string };
  readonly cameraAt?: string | null;
}

/** The device's current offset from UTC in minutes east, as the time rules expect. */
export function deviceUtcOffsetMinutes(at: Date = new Date()): number {
  return -at.getTimezoneOffset();
}

export function prepareImportedPhotos(
  results: readonly MealPhotoImportResult[],
  context: PreparationContext,
): PhotoPreparation {
  const failures: MealPhotoImportFailure[] = [];
  const failedPositions: number[] = [];
  const stored: PreparedMealPhoto[] = [];
  for (const [index, result] of results.entries()) {
    if (result.status === 'failed') {
      failures.push(result.reason);
      failedPositions.push(index + 1);
      continue;
    }
    const time = resolveMealPhotoTime({
      assetAt: context.asset?.assetAt ?? null,
      cameraAt: context.cameraAt ?? null,
      exif: result.capturedLocalDateTime
        ? {
            localTime: result.capturedLocalDateTime,
            offsetMinutes: result.capturedOffsetMinutes,
          }
        : null,
      importedAt: context.now,
      deviceOffsetMinutes: context.deviceOffsetMinutes,
      now: context.now,
    });
    stored.push({
      id: result.id,
      contentHash: result.contentHash,
      assetLocalId: context.asset?.assetLocalId ?? null,
      width: result.width,
      height: result.height,
      ...time,
    });
  }
  const photos = uniqueMealPhotosByContent(stored);
  const kept = new Set(photos.map(photo => photo.id));
  return {
    photos,
    failures,
    failedPositions,
    repeatedIds: stored
      .filter(photo => !kept.has(photo.id))
      .map(photo => photo.id),
  };
}

/** A suggested meal on the registration review screen. */
export interface MealDraft {
  readonly key: string;
  readonly photos: readonly PreparedMealPhoto[];
}

export function suggestMealDrafts(
  photos: readonly PreparedMealPhoto[],
): MealDraft[] {
  return groupMealPhotosByTime(photos).map(group => ({
    key: group[0]!.id,
    photos: group,
  }));
}

/** Splits one meal so the photo at `photoIndex` starts a new meal right after it. */
export function splitMealDraft(
  drafts: readonly MealDraft[],
  draftIndex: number,
  photoIndex: number,
): MealDraft[] {
  const draft = drafts[draftIndex];
  if (!draft || photoIndex <= 0 || photoIndex >= draft.photos.length)
    return [...drafts];
  const head = { key: draft.key, photos: draft.photos.slice(0, photoIndex) };
  const tail = {
    key: draft.photos[photoIndex]!.id,
    photos: draft.photos.slice(photoIndex),
  };
  return [
    ...drafts.slice(0, draftIndex),
    head,
    tail,
    ...drafts.slice(draftIndex + 1),
  ];
}

/** Whether there is a meal before this one that it can join. */
export function canMergeWithPrevious(
  drafts: readonly MealDraft[],
  draftIndex: number,
): boolean {
  return Boolean(drafts[draftIndex - 1] && drafts[draftIndex]);
}

export function mergeWithPrevious(
  drafts: readonly MealDraft[],
  draftIndex: number,
): MealDraft[] {
  if (!canMergeWithPrevious(drafts, draftIndex)) return [...drafts];
  const previous = drafts[draftIndex - 1]!;
  const merged = {
    key: previous.key,
    photos: [...previous.photos, ...drafts[draftIndex]!.photos],
  };
  return [
    ...drafts.slice(0, draftIndex - 1),
    merged,
    ...drafts.slice(draftIndex + 1),
  ];
}
