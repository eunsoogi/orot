import { listRetainedMealPhotoIds, type SqlDatabase } from '@orot/storage';
import { createNativeProtectedDataWitness } from '../storage/nativeProtectedData';
import type { MealPhotoNative } from './mealPhotoNative';

/** Exact unowned copy cleanup is independent of a cancelled import's write guard.
 * A protected read or file failure retains debt until a real access wake, not a timer.
 * An unknown database owner never authorizes deleting a committed copy. */
export function createDietPhotoDiscard(
  openDatabase: () => Promise<SqlDatabase>,
  native: MealPhotoNative,
  current?: (database: SqlDatabase) => boolean,
) {
  const pending = new Set<string>();
  let running: Promise<void> | undefined;
  let unsubscribe: (() => void) | undefined;
  let wake = false;
  function watch() {
    if (!unsubscribe)
      unsubscribe = createNativeProtectedDataWitness()?.subscribeToLoss(
        () => {},
        () => {
          wake = true;
          flush().catch(() => undefined);
        },
      );
  }
  function flush(): Promise<void> {
    if (running) return running;
    if (!pending.size) return Promise.resolve();
    const batch = [...pending];
    wake = false;
    running = (async () => {
      try {
        const database = await openDatabase();
        const owned = new Set(await listRetainedMealPhotoIds(database));
        if (current?.(database) === false) throw new Error('Retired database');
        const unowned = batch.filter(id => !owned.has(id));
        if (unowned.length) await native.discardPhotos(unowned);
        batch.forEach(id => pending.delete(id));
      } catch {
        // A positive signal only schedules another ownership check.
        watch();
      }
    })().finally(() => {
      running = undefined;
      if (!pending.size) {
        unsubscribe?.();
        unsubscribe = undefined;
      } else if (wake || batch.every(id => !pending.has(id))) {
        flush().catch(() => undefined);
      }
    });
    return running;
  }
  return (ids: readonly string[], deferred = false) => {
    if (!ids.length) return Promise.resolve();
    ids.forEach(id => pending.add(id));
    if (deferred) watch();
    const task = flush();
    return deferred ? Promise.resolve() : task;
  };
}
