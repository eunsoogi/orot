import type { SqlDatabase } from '@orot/storage';
import { discardUnownedMealPhotos } from '../diet/discardUnownedMealPhotos';
import { mealPhotoNative } from '../diet/mealPhotoNative';
import { createNativeProtectedDataWitness } from './nativeProtectedData';
import { hasStorageTable } from './storageTableExists';

export const conversationMealPhotoCleanupTable =
  'conversation_meal_photo_cleanup';

/** Physical files follow the committed meal deletion. Failed cleanup stays
 * queued, and Diet recovery can also collect the unowned native files. */
export async function cleanUpConversationMealPhotos(database: SqlDatabase) {
  try {
    if (!(await hasStorageTable(database, conversationMealPhotoCleanupTable)))
      return;
    const { rows } = await database.execute(
      'SELECT photo_id FROM conversation_meal_photo_cleanup',
    );
    if (!rows.length) return;
    const protection = createNativeProtectedDataWitness();
    if (!protection) return;
    const { isCurrentLocalAgentMemoryDatabase } =
      require('./secureDatabase') as typeof import('./secureDatabase');
    let lost = false;
    const stop = protection.subscribeToLoss(() => {
      lost = true;
    });
    const current = () => !lost && isCurrentLocalAgentMemoryDatabase(database);
    try {
      if (!(await protection.confirmAvailable()) || !current()) return;
      const ids = rows.map(row => String(row.photo_id));
      await discardUnownedMealPhotos(database, mealPhotoNative(), ids, current);
      if (current())
        await database.execute(
          'DELETE FROM conversation_meal_photo_cleanup WHERE photo_id IN (SELECT value FROM json_each(?))',
          [JSON.stringify(ids)],
        );
    } finally {
      stop();
    }
  } catch {
    // File storage may be locked or unavailable after the database commit.
  }
}
