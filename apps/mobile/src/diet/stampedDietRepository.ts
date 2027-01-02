import type { StoredMeal } from '@orot/storage';
import { providerDiagnostic } from '../providers/diagnostics';
import type { Outcome } from '../providers/diagnosticTypes';
import type { DietRepository } from './dietRepository';
import {
  prepareMealPhotoCardStamps,
  type MealPhotoNative,
  type MealPhotoStampRequest,
  type MealPhotoStampResult,
} from './mealPhotoNative';
import { stampMealPhotos } from './mealPhotoStamps';

/** One-time news from the latest save: stamping was put off because the device was full. */
export interface MealStampNotices {
  /**
   * True once after such a save; reading it clears it, so the notice is shown only once. With
   * `mealId`, only when that save stored the meal, such as the detail a camera save opens.
   */
  takeStorageFull(mealId?: string): boolean;
}

export interface StampedDietRepository extends DietRepository {
  /**
   * Stamped copies for a meal's photos, drawn now when missing or stale (for example photos
   * saved before stamping existed, after a restore, or after the app language changed).
   */
  stampedPhotos(
    stored: StoredMeal,
    photoId?: string,
  ): Promise<Record<string, MealPhotoStampResult>>;
  stampedCardPhotos(
    requests: readonly MealPhotoStampRequest[],
    onResult: (id: string, result: MealPhotoStampResult) => void,
  ): Promise<void>;
  readonly stampNotices: MealStampNotices;
}

/** Screens get the repository through context; tests may inject one without stamping. */
export function hasMealPhotoStamps(
  repository: DietRepository,
): repository is StampedDietRepository {
  return (
    typeof (repository as Partial<StampedDietRepository>).stampedPhotos ===
    'function'
  );
}

/** How long a confirmed save waits for its stamped copies before it returns anyway. */
export const MEAL_STAMP_WAIT_MS = 2500;

/**
 * Adds stamped photo copies to the meal repository without changing how rows and files are
 * stored (SPEC 3.1.1). Rows, display copies and thumbnails are saved first, exactly as without
 * stamping; only then are the stamped copies drawn, with the stored meal time. Stamping
 * never fails a save, never discards a photo and never holds a save longer than `waitMs`: a
 * missing copy is drawn again when the detail opens or the meal is exported. A full device is reported once through
 * `stampNotices`; failure kinds go only to the opt-in diagnostics, without content. Deleting and launch cleanup need nothing here: the native store moves or removes each photo's
 * stamped copy together with its display copy and thumbnail.
 */
export function withMealPhotoStamps(
  base: DietRepository,
  native: MealPhotoNative,
  waitMs: number = MEAL_STAMP_WAIT_MS,
): StampedDietRepository {
  /** The meals of the latest save when its stamping was put off for lack of space. */
  let storageFull: readonly string[] | null = null;
  let latest = 0;

  /** Stamps each saved meal's photos, or only `only`, and returns the failure kinds seen. */
  const stamp = async (
    mealIds: readonly string[],
    only?: ReadonlySet<string>,
  ) => {
    const kinds = new Set<Outcome>();
    for (const mealId of mealIds) {
      try {
        const stored = await base.readMeal(mealId);
        if (!stored) continue;
        const photos = stored.photos.filter(
          photo => !only || only.has(photo.id),
        );
        const results = await stampMealPhotos(native, photos, stored.meal);
        for (const photo of photos) {
          const kind = failureKind(results[photo.id]);
          if (kind) kinds.add(kind);
        }
      } catch {
        // The saved meal stays as it is; its copies are drawn again on the next view.
        kinds.add('other');
      }
    }
    return kinds;
  };

  /** Best effort after a confirmed save; only the latest save may leave the notice. */
  const afterSave = async (
    mealIds: readonly string[],
    work: () => Promise<Set<Outcome>>,
  ) => {
    const call = ++latest;
    storageFull = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<'timeout'>(resolve => {
      timer = setTimeout(() => resolve('timeout'), waitMs);
    });
    const running = work().then(report);
    const kinds = await Promise.race([running, late]).finally(() =>
      clearTimeout(timer),
    );
    if (kinds === 'timeout') {
      // The copies keep drawing in the background; the detail draws any that are missing.
      providerDiagnostic('storage', 'meal_photo_stamp', 'timeout');
      return;
    }
    if (call === latest && kinds.has('storage_full')) storageFull = mealIds;
  };

  return {
    ...base,
    async saveDrafts(drafts, newId, now, accepted) {
      const result = await base.saveDrafts(drafts, newId, now, accepted);
      const mealIds =
        result.status === 'saved' ? result.mealIds : result.savedMealIds;
      await afterSave(mealIds, () => stamp(mealIds));
      return result;
    },
    async addPhotos(mealId, photos, accepted) {
      const added = await base.addPhotos(mealId, photos, accepted);
      await afterSave([mealId], () =>
        stamp([mealId], new Set(photos.map(photo => photo.id))),
      );
      return added;
    },
    stampedPhotos: (stored, photoId) =>
      stampMealPhotos(
        native,
        photoId
          ? stored.photos.filter(photo => photo.id === photoId)
          : stored.photos,
        stored.meal,
      ),
    stampedCardPhotos: (requests, onResult) =>
      prepareMealPhotoCardStamps(native, requests, onResult),
    stampNotices: {
      takeStorageFull(mealId) {
        if (!storageFull || (mealId && !storageFull.includes(mealId)))
          return false;
        storageFull = null;
        return true;
      },
    },
  };
}

/** Logs each failure kind of one save once; never ids, times or file names. */
function report(kinds: Set<Outcome>) {
  for (const kind of kinds)
    providerDiagnostic('storage', 'meal_photo_stamp', kind);
  return kinds;
}

function failureKind(result: MealPhotoStampResult | undefined): Outcome | null {
  if (!result || result.status === 'missing') return 'absent';
  if (result.status === 'ready') return null;
  if (result.reason === 'storage_full') return 'storage_full';
  return result.reason === 'protection_unavailable' ? 'unavailable' : 'failed';
}
