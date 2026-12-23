import { recordDietDayOwner } from './dietDayHandoff';
import {
  markMealDeleted,
  readMeal,
  readMealDay,
  type SqlDatabase,
  type StoredMeal,
} from '@orot/storage';
import {
  MEAL_EXPORT_PHOTO_LIMIT,
  type MealExportChoice,
} from './mealPhotoExport';
import type { MealPhotoNative } from './mealPhotoNative';
import { readCommittedScreen } from '../storage/committedScreenRead';

const retired = Symbol('selected meal deletion retired');

interface Protection {
  isForeground(): boolean;
  confirmAvailable(): Promise<boolean>;
  subscribeToLoss(onLoss: () => void): () => void;
}

interface DeletionAuthority {
  current(database: SqlDatabase): boolean;
  protection(): Protection | null;
}

/** The stored snapshots are admitted only from the original repository day result.
 * A new app repository or restored database cannot adopt an earlier selection. */
export function createSelectedMealDeletion(
  native: MealPhotoNative,
  authority?: DeletionAuthority,
  recordUndo?: (mealId: string, database: SqlDatabase) => void,
) {
  const owners = new WeakMap<StoredMeal, SqlDatabase>();
  return {
    async loadDay(
      database: SqlDatabase,
      date: string,
      range: { from: string; to: string },
    ) {
      const day = await readCommittedScreen(
        database,
        reader => readMealDay(reader, date, range.from, range.to),
        'one',
      );
      if (authority) recordDietDayOwner(day, () => authority.current(database));
      for (const meal of day.meals) owners.set(meal, database);
      return day;
    },
    async deleteSelectedMeals(
      choices: readonly MealExportChoice[],
      now: string,
      selectionCurrent: () => boolean,
    ): Promise<boolean> {
      const meals = choices.map(choice => choice.stored);
      const first = meals[0];
      const database = first && owners.get(first);
      const ids = meals.map(item => item.meal.id);
      if (
        !database ||
        ids.length > MEAL_EXPORT_PHOTO_LIMIT ||
        new Set(ids).size !== ids.length ||
        !meals.every(
          meal => owners.get(meal) === database && meal.deletedAt === null,
        ) ||
        choices.some(
          ({ stored, photoIds }) =>
            !photoIds.length ||
            photoIds.some(id => !stored.photos.some(photo => photo.id === id)),
        )
      )
        return false;
      const protection = authority?.protection();
      if (authority && !protection) return false;
      let lost = false;
      const stop = protection?.subscribeToLoss(() => {
        lost = true;
      });
      const protectionCurrent = () =>
        !lost &&
        protection?.isForeground() !== false &&
        authority?.current(database) !== false;
      const current = () => protectionCurrent() && selectionCurrent();
      const requireCurrent = () => {
        if (!current()) throw retired;
      };
      const single = ids.length === 1;
      const photos = meals.flatMap(meal => meal.photos.map(photo => photo.id));
      try {
        requireCurrent();
        if ((await protection?.confirmAvailable()) === false) return false;
        requireCurrent();
        // Export files determine what can be chosen, not whether an already
        // chosen meal still exists. A missing app copy must not block record deletion.
        let committed = false;
        await database.transaction(async transaction => {
          requireCurrent();
          for (const expected of meals) {
            const stored = await readMeal(transaction, expected.meal.id);
            requireCurrent();
            if (!stored || !sameSelectedMeal(expected, stored)) throw retired;
          }
          if (single) await markMealDeleted(transaction, ids[0]!, now);
          else {
            const result = await transaction.execute(
              'DELETE FROM meal_entries WHERE deleted_at IS NULL AND id IN (SELECT value FROM json_each(?))',
              [JSON.stringify(ids)],
            );
            if (result.rowsAffected !== ids.length) throw retired;
          }
          if ((await protection?.confirmAvailable()) === false) throw retired;
          requireCurrent();
          // The same transaction owns validation and deletion. The last owner check
          // and synchronous native commit have no intervening JS scheduling turn.
          transaction.commit();
          committed = true;
        });
        if (!committed) return false;
        if (single) recordUndo?.(ids[0]!, database);
        if (!protectionCurrent()) return true;
        // Photos are app-owned copies. Never touch any file without acknowledged
        // DB settlement; missed cleanup belongs to existing launch reconciliation.
        if (single)
          await native.stagePhotoDeletion(photos).catch(() => undefined);
        else {
          const reused = await database
            .execute(
              'SELECT id FROM meal_photos WHERE id IN (SELECT value FROM json_each(?)) LIMIT 1',
              [JSON.stringify(photos)],
            )
            .catch(() => null);
          if (reused && reused.rows.length === 0 && protectionCurrent())
            await native.discardPhotos(photos).catch(() => undefined);
        }
        return true;
      } catch (error) {
        if (error === retired) return false;
        throw error;
      } finally {
        stop?.();
      }
    },
  };
}

/** Includes every stored photo, not just the ones available for export. */
export function sameSelectedMeal(expected: StoredMeal, actual: StoredMeal) {
  return (
    expected.deletedAt === null &&
    actual.deletedAt === null &&
    JSON.stringify(expected.meal) === JSON.stringify(actual.meal) &&
    JSON.stringify(expected.photos) === JSON.stringify(actual.photos) &&
    JSON.stringify(expected.menuRecognition) ===
      JSON.stringify(actual.menuRecognition)
  );
}

export type DeleteSelectedMeals = ReturnType<
  typeof createSelectedMealDeletion
>['deleteSelectedMeals'];
