import type { StoredMeal } from '@orot/storage';
import type { DietRepository } from './dietRepository';
import type { MealPhotoNative, MealPhotoStampResult } from './mealPhotoNative';
import { mealStampChanged, stampMealPhotos } from './mealPhotoStamps';

/** One-time news from saving: stamping was put off because the device was full (SPEC 3.1.1). */
export interface MealStampNotices {
  /** True once after such a save; reading it clears it, so the notice is shown only once. */
  takeStorageFull(): boolean;
  /** Called when a later save puts stamping off for lack of space; returns the unsubscribe. */
  subscribe(listener: () => void): () => void;
}

export interface StampedDietRepository extends DietRepository {
  /**
   * Stamped copies for a meal's photos, drawn now when missing or stale (for example photos
   * saved before stamping existed, after a restore, or after the app language changed).
   */
  stampedPhotos(
    stored: StoredMeal,
  ): Promise<Record<string, MealPhotoStampResult>>;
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

/**
 * Adds stamped photo copies to the meal repository without changing how rows and files are
 * stored (SPEC 3.1.1). Rows, display copies and thumbnails are saved first, exactly as without
 * stamping; only then are the stamped copies drawn, with the time the saved meal has. Stamping
 * never fails a save and never discards a photo: a photo without a copy shows the clean photo
 * with the on-screen capsule, and its copy is drawn again when the detail opens or the meal is
 * exported. A full device is reported once through `stampNotices`. A changed meal time stays
 * saved the same way. Deleting, undoing and launch cleanup need nothing here: the native store
 * moves or removes each photo's stamped copy together with its display copy and thumbnail.
 */
export function withMealPhotoStamps(
  base: DietRepository,
  native: MealPhotoNative,
): StampedDietRepository {
  let storageFull = false;
  const listeners = new Set<() => void>();
  const stampNotices: MealStampNotices = {
    takeStorageFull() {
      const pending = storageFull;
      storageFull = false;
      return pending;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };

  /** Best effort, after saving: stamps the meal's photos, or only `only` when given. */
  const stampSaved = async (
    mealIds: readonly string[],
    only?: ReadonlySet<string>,
  ) => {
    let full = false;
    for (const mealId of mealIds) {
      try {
        const stored = await base.readMeal(mealId);
        if (!stored) continue;
        const ids = stored.photos
          .map(photo => photo.id)
          .filter(id => !only || only.has(id));
        const results = await stampMealPhotos(native, stored.meal, ids);
        full ||= ids.some(id => isStorageFull(results[id]));
      } catch {
        // The saved meal stays as it is; its copies are drawn again on the next view.
      }
    }
    if (!full) return;
    storageFull = true;
    for (const listener of [...listeners]) listener();
  };

  return {
    ...base,
    async saveDrafts(drafts, newId, now) {
      const result = await base.saveDrafts(drafts, newId, now);
      await stampSaved(
        result.status === 'saved' ? result.mealIds : result.savedMealIds,
      );
      return result;
    },
    async addPhotos(mealId, photos) {
      const added = await base.addPhotos(mealId, photos);
      await stampSaved([mealId], new Set(photos.map(photo => photo.id)));
      return added;
    },
    async updateMeal(meal) {
      const before = await base.readMeal(meal.id);
      await base.updateMeal(meal);
      if (!before || !mealStampChanged(before.meal, meal)) return;
      await stampMealPhotos(
        native,
        meal,
        before.photos.map(photo => photo.id),
      ).catch(() => undefined);
    },
    stampedPhotos: stored =>
      stampMealPhotos(
        native,
        stored.meal,
        stored.photos.map(photo => photo.id),
      ),
    stampNotices,
  };
}

function isStorageFull(result: MealPhotoStampResult | undefined) {
  return result?.status === 'failed' && result.reason === 'storage_full';
}
