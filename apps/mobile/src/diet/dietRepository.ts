import { newMealFromPhotos, type MealEntry } from '@orot/domain';
import {
  addMealPhotos,
  finalizeLegacyMealDeletions,
  findRegisteredMealPhotos,
  insertMeal,
  listRetainedMealPhotoIds,
  MealPhotoAlreadyRegisteredError,
  readMeal,
  removeMealPhoto,
  updateMeal,
  type SqlDatabase,
  type StoredMeal,
} from '@orot/storage';
import {
  expireConversationChanges,
  mealsHeldForUndo,
} from '../storage/conversationChangeExpiry';
import { restoreLostMealPhotos, type LostPhotoRestore } from './lostMealPhotos';
import type { MealPhotoFiles, MealPhotoNative } from './mealPhotoNative';
import type { MealDraft, PreparedMealPhoto } from './mealRegistration';
import {
  createSelectedMealDeletion,
  type DeleteSelectedMeals,
} from './dietSelectedMealDeletion';

/**
 * Meal storage for the 식단 tab. Database rows and protected photo files change together:
 * new files are written first and become owned when their rows commit; files that failed
 * to save stay for a retry until the caller discards them, and anything left behind is
 * removed by `recover` on the next launch. Deletion removes the rows immediately and discards files only after confirmed settlement.
 */
export interface DietDay {
  readonly meals: readonly StoredMeal[];
  readonly hasAnyMeal: boolean;
  /** Local days in the requested range that have at least one meal. */
  readonly datesWithMeals: readonly string[];
}

export type SaveDraftsResult =
  | { readonly status: 'saved'; readonly mealIds: readonly string[] }
  | {
      readonly status: 'already_registered';
      readonly mealId: string;
      readonly savedMealIds: readonly string[];
    };

export interface DietRepository {
  loadDay(
    localDate: string,
    range: { readonly from: string; readonly to: string },
  ): Promise<DietDay>;
  readMeal(mealId: string): Promise<StoredMeal | null>;
  /**
   * Drops photos already owned by a meal and discards their new files. A photo whose
   * registered copy lost its files goes back into that meal instead and counts as registered.
   */
  withoutRegistered(
    photos: readonly PreparedMealPhoto[],
  ): Promise<{ photos: PreparedMealPhoto[]; registered: number }>;
  /**
   * Stores each draft as a meal, in order. A duplicate photo stops the save and discards the
   * remaining files; any other failure throws with `savedMealIds` and keeps the remaining files.
   */
  saveDrafts(
    drafts: readonly MealDraft[],
    newId: () => string,
    now: string,
  ): Promise<SaveDraftsResult>;
  updateMeal(meal: MealEntry): Promise<void>;
  /** Resolves relinked lost photos, maybe of other meals (#3280). Retry keeps files (#3288). */
  addPhotos(
    mealId: string,
    photos: readonly PreparedMealPhoto[],
  ): Promise<LostPhotoRestore['restored']>;
  removePhoto(mealId: string, photoId: string): Promise<void>;
  deleteMeal(mealId: string, now: string): Promise<void>;
  deleteSelectedMeals: DeleteSelectedMeals;
  /** Launch cleanup: completes legacy marked deletions and removes orphan files. */
  recover(now: string, verify?: () => void): Promise<void>;
  discardPhotos(ids: readonly string[]): Promise<void>;
  photoFiles(ids: readonly string[]): Promise<Record<string, MealPhotoFiles>>;
}

export function createDietRepository(
  openDatabase: () => Promise<SqlDatabase>,
  native: MealPhotoNative,
  deletionAuthority?: Parameters<typeof createSelectedMealDeletion>[1],
): DietRepository {
  const selection = createSelectedMealDeletion(native, deletionAuthority);
  /**
   * Discards new files that no database row owns. A photo id with a row (a saved meal,
   * or a legacy marked meal) is never discarded here: a repeated save
   * of the same drafts must not delete the files of the meals the first save kept
   * (#3247). When the rows cannot be read nothing is discarded; the next launch's
   * reconciliation removes whatever is really left over.
   */
  async function discardQuietly(ids: readonly string[]) {
    if (!ids.length) return;
    let owned: Set<string>;
    try {
      owned = new Set(await listRetainedMealPhotoIds(await openDatabase()));
    } catch {
      return;
    }
    const unowned = ids.filter(id => !owned.has(id));
    if (unowned.length)
      await native.discardPhotos(unowned).catch(() => undefined);
  }

  return {
    async loadDay(localDate, range) {
      return selection.loadDay(await openDatabase(), localDate, range);
    },
    deleteSelectedMeals: selection.deleteSelectedMeals,
    async readMeal(mealId) {
      return readMeal(await openDatabase(), mealId);
    },
    async withoutRegistered(photos) {
      const database = await openDatabase();
      const { restored, rest } = await restoreLostMealPhotos(
        database,
        native,
        photos,
      );
      const { contentHashes } = await findRegisteredMealPhotos(database, {
        contentHashes: rest.map(photo => photo.contentHash),
      });
      const registered = rest.filter(photo =>
        contentHashes.has(photo.contentHash),
      );
      await discardQuietly(registered.map(photo => photo.id));
      return {
        photos: rest.filter(photo => !contentHashes.has(photo.contentHash)),
        registered: registered.length + restored.length,
      };
    },
    async saveDrafts(allDrafts, newId, now) {
      const database = await openDatabase();
      const savedMealIds: string[] = [];
      // A photo whose registered copy lost its files goes back into that meal (#3253).
      const allPhotos = allDrafts.flatMap(draft => draft.photos);
      let restoring: LostPhotoRestore;
      try {
        restoring = await restoreLostMealPhotos(database, native, allPhotos);
      } catch (error) {
        // Like other failures, the new files stay for a retry; the caller discards them.
        throw Object.assign(error as Error, { savedMealIds });
      }
      const { restored, rest } = restoring;
      const kept = new Set(rest.map(photo => photo.id));
      const drafts = allDrafts
        .map(draft => ({
          ...draft,
          photos: draft.photos.filter(photo => kept.has(photo.id)),
        }))
        .filter(draft => draft.photos.length > 0);
      if (drafts.length === 0 && restored.length > 0)
        return {
          status: 'already_registered',
          mealId: restored[0]!.mealId,
          savedMealIds,
        };
      for (const [index, draft] of drafts.entries()) {
        const id = newId();
        const meal = newMealFromPhotos(id, draft.photos, now);
        const photos = draft.photos.map((photo, order) => ({
          ...photo,
          mealId: id,
          order,
        }));
        try {
          await insertMeal(database, meal, photos);
          savedMealIds.push(id);
        } catch (error) {
          if (error instanceof MealPhotoAlreadyRegisteredError) {
            const unsaved = drafts.slice(index).flatMap(item => item.photos);
            await discardQuietly(unsaved.map(photo => photo.id));
            return {
              status: 'already_registered',
              mealId: error.mealId,
              savedMealIds,
            };
          }
          // Other failures keep the unsaved files so the caller can retry the same drafts. The
          // caller discards them when it gives up; launch reconciliation covers a stopped app.
          throw Object.assign(error as Error, { savedMealIds });
        }
      }
      return { status: 'saved', mealIds: savedMealIds };
    },
    async updateMeal(meal) {
      await updateMeal(await openDatabase(), meal);
    },
    async addPhotos(mealId, photos) {
      const database = await openDatabase();
      const lost = await restoreLostMealPhotos(database, native, photos);
      try {
        if (lost.rest.length) await addMealPhotos(database, mealId, lost.rest);
        return lost.restored;
      } catch (error) {
        // Only a duplicate is discarded at once; other failures keep the files for a retry.
        if (error instanceof MealPhotoAlreadyRegisteredError)
          await discardQuietly(lost.rest.map(photo => photo.id));
        throw error;
      }
    },
    async removePhoto(mealId, photoId) {
      const removed = await removeMealPhoto(
        await openDatabase(),
        mealId,
        photoId,
      );
      await discardQuietly([removed.id]);
    },
    async deleteMeal(mealId) {
      await selection.deleteMeal(await openDatabase(), mealId);
    },
    async recover(_now, verify = () => {}) {
      const database = await openDatabase();
      const protection = deletionAuthority?.protection();
      if (deletionAuthority && !protection)
        throw new Error('Protected data unavailable.');
      let lost = false;
      const stop = protection?.subscribeToLoss(() => {
        lost = true;
      });
      const current = () => {
        verify();
        if (lost || deletionAuthority?.current(database) === false)
          throw new Error('Protected data unavailable.');
      };
      try {
        if ((await protection?.confirmAvailable()) === false)
          throw new Error('Protected data unavailable.');
        current();
        await expireConversationChanges(database, Date.now(), current);
        await finalizeLegacyMealDeletions(database, current, mealsHeldForUndo);
        const ids = await listRetainedMealPhotoIds(database);
        current();
        await native.reconcilePhotoFiles(ids);
      } finally {
        stop?.();
      }
    },
    discardPhotos: discardQuietly,
    photoFiles: ids =>
      ids.length ? native.photoFiles(ids) : Promise.resolve({}),
  };
}
