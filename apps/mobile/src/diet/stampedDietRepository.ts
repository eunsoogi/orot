import { newMealFromPhotos } from '@orot/domain';
import type { StoredMeal } from '@orot/storage';
import type { DietRepository } from './dietRepository';
import type { MealPhotoNative, MealPhotoStampResult } from './mealPhotoNative';
import {
  mealStampChanged,
  requireMealPhotoStamps,
  stampMealPhotos,
} from './mealPhotoStamps';

export interface StampedDietRepository extends DietRepository {
  /**
   * Stamped copies for a meal's photos, drawn now when missing or stale (for example photos
   * saved before stamping existed, after a restore, or after the app language changed).
   */
  stampedPhotos(
    stored: StoredMeal,
  ): Promise<Record<string, MealPhotoStampResult>>;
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
 * stored. New photos are stamped before their rows are written, with the time the meal will
 * have; when any photo cannot be stamped nothing is saved and the new files are discarded, the
 * same as a failed save. A changed meal time stays saved even when restamping fails; the copies
 * are then stale and are drawn again the next time they are shown or exported. Deleting, undoing
 * and launch cleanup need nothing here: the native store moves or removes each photo's stamped
 * copy together with its display copy and thumbnail.
 */
export function withMealPhotoStamps(
  base: DietRepository,
  native: MealPhotoNative,
): StampedDietRepository {
  return {
    ...base,
    async saveDrafts(drafts, newId, now) {
      // The ids are fixed first so each stamped time is the one the saved meal gets.
      const ids = drafts.map(() => newId());
      try {
        for (const [index, draft] of drafts.entries())
          await requireMealPhotoStamps(
            native,
            newMealFromPhotos(ids[index]!, draft.photos, now),
            draft.photos.map(photo => photo.id),
          );
      } catch (error) {
        await base.discardPhotos(
          drafts.flatMap(draft => draft.photos.map(photo => photo.id)),
        );
        throw error;
      }
      let next = 0;
      return base.saveDrafts(drafts, () => ids[next++] ?? newId(), now);
    },
    async addPhotos(mealId, photos) {
      const ids = photos.map(photo => photo.id);
      try {
        const stored = await base.readMeal(mealId);
        if (!stored) throw new Error('The meal no longer exists.');
        await requireMealPhotoStamps(native, stored.meal, ids);
      } catch (error) {
        await base.discardPhotos(ids);
        throw error;
      }
      await base.addPhotos(mealId, photos);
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
  };
}
