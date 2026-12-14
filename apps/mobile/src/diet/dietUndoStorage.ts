import {
  commitMealDeletion,
  readMeal,
  undoMealDeletion,
  type SqlDatabase,
} from '@orot/storage';
import type { createSelectedMealDeletion } from './dietSelectedMealDeletion';
import type { MealPhotoNative } from './mealPhotoNative';

export function createDietUndoStorage(
  openDatabase: () => Promise<SqlDatabase>,
  native: MealPhotoNative,
  authority?: Parameters<typeof createSelectedMealDeletion>[1],
) {
  const marked = new Map<string, { database: SqlDatabase }>();
  return {
    record(mealId: string, database: SqlDatabase) {
      marked.set(mealId, { database });
    },
    async restore(mealId: string) {
      const mark = marked.get(mealId);
      const database = mark?.database;
      if (!mark || !database || (await openDatabase()) !== database)
        throw new Error('Undo database owner changed');
      const protection = authority?.protection();
      if (authority && !protection) throw new Error('Undo storage unavailable');
      let lost = false;
      const stop = protection?.subscribeToLoss(() => {
        lost = true;
      });
      const requireCurrent = () => {
        if (
          lost ||
          marked.get(mealId) !== mark ||
          authority?.current(database) === false ||
          protection?.isForeground() === false
        )
          throw new Error('Undo database owner changed');
      };
      try {
        requireCurrent();
        if ((await protection?.confirmAvailable()) === false)
          throw new Error('Undo storage unavailable');
        requireCurrent();
        let ids: string[] = [];
        await database.transaction(async transaction => {
          requireCurrent();
          await undoMealDeletion(transaction, mealId);
          const stored = await readMeal(transaction, mealId);
          if (!stored || stored.deletedAt !== null)
            throw new Error('Undo meal unavailable');
          ids = stored.photos.map(photo => photo.id);
          if ((await protection?.confirmAvailable()) === false)
            throw new Error('Undo storage unavailable');
          requireCurrent();
          transaction.commit();
        });
        // The committed row is the durable Undo. If post-commit photo
        // restoration is interrupted, startup reconciles its retained IDs.
        try {
          requireCurrent();
          if (ids.length) await native.restorePhotoDeletion(ids);
        } catch {
          // Do not report a committed Undo as a failed database write.
        } finally {
          if (marked.get(mealId) === mark) marked.delete(mealId);
        }
      } finally {
        stop?.();
      }
    },
    async commit(mealId: string) {
      const mark = marked.get(mealId);
      const database = mark?.database;
      if (
        !database ||
        (await openDatabase()) !== database ||
        marked.get(mealId) !== mark ||
        authority?.current(database) === false
      )
        return;
      const ids = await commitMealDeletion(database, mealId);
      if (marked.get(mealId) === mark) marked.delete(mealId);
      if (ids.length && authority?.current(database) !== false)
        await native.commitPhotoDeletion(ids);
    },
  };
}
