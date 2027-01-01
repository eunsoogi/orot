import type { SqlDatabase, SqlExecutor } from '@orot/storage';
import { cleanUpConversationMealPhotos } from './conversationMealPhotoCleanup';
import { hasStorageTable } from './storageTableExists';

/** How long the app can take back what the AI changed. */
export const conversationChangeUndoMs = 7 * 24 * 60 * 60 * 1000;

/** `undoable` of a change whose time is over. It is 0 when the item changed
 * again or the change was taken back. */
export const undoTimeOver = 2;

/** Removes expired copies and their meal rows before touching any native photos. */
export async function expireConversationChanges(
  sql: SqlDatabase,
  at: number = Date.now(),
  verify: () => void = () => {},
) {
  if (!(await hasStorageTable(sql, 'conversation_changes'))) return;
  const over = 'undoable = 1 AND changed_at <= ?';
  const last = [at - conversationChangeUndoMs];
  const { rows } = await sql.execute(
    `SELECT 1 FROM conversation_changes WHERE ${over} LIMIT 1`,
    last,
  );
  if (!rows.length) return;
  await sql.transaction(async tx => {
    verify();
    await tx.execute(
      `UPDATE conversation_changes SET undoable = ${undoTimeOver}, copy_json = NULL WHERE ${over}`,
      last,
    );
    verify();
  });
  await cleanUpConversationMealPhotos(sql);
}

/** The meals that the AI removed and the person can still bring back. Their
 * rows and photo files have to stay until then. */
export async function mealsHeldForUndo(sql: SqlExecutor): Promise<string[]> {
  if (!(await hasStorageTable(sql, 'conversation_changes'))) return [];
  const { rows } = await sql.execute(
    "SELECT item_id FROM conversation_changes WHERE item_kind = 'meal' AND action = 'forget' AND undoable = 1",
  );
  return rows.map(row => String(row.item_id));
}
