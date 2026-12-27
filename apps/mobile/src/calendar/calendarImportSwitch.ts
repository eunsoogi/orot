import type { SqlExecutor } from '@orot/storage';
import { CALENDAR_IMPORT_OFF_CHECKPOINT } from '@orot/storage';

/* iOS keeps the permission after all data is deleted, and an app cannot give
 * it back. This switch keeps the Calendar from being read until the person
 * turns the import on again. Opening the database reads it before any screen
 * can show an event. */
let off = false;

export const isCalendarImportOff = () => off;
export const noteCalendarImport = (isOff: boolean) => {
  off = isOff;
};

/** Belongs in the transaction that deletes the records. */
export async function storeCalendarImportOff(transaction: SqlExecutor) {
  await transaction.execute(
    `INSERT OR REPLACE INTO healthkit_sync_checkpoints
     (checkpoint_key, value, updated_at) VALUES (?, '1', '')`,
    [CALENDAR_IMPORT_OFF_CHECKPOINT],
  );
}

/** Called only by the person's own request for Calendar access. */
export async function turnCalendarImportOn() {
  if (!off) return;
  const { openLocalAgentMemoryDatabase } =
    require('../storage/secureDatabase') as typeof import('../storage/secureDatabase');
  const database = await openLocalAgentMemoryDatabase();
  await database.execute(
    'DELETE FROM healthkit_sync_checkpoints WHERE checkpoint_key = ?',
    [CALENDAR_IMPORT_OFF_CHECKPOINT],
  );
  off = false;
}
