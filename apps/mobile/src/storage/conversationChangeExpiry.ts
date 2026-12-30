import type { SqlExecutor } from '@orot/storage';
import { hasStorageTable } from './storageTableExists';

/** How long the app can take back what the AI changed. */
export const conversationChangeUndoMs = 7 * 24 * 60 * 60 * 1000;

/** Removes the earlier texts whose time is over. Without one it writes nothing,
 * so the app can call it at every start. */
export async function expireConversationChanges(
  sql: SqlExecutor,
  at: number = Date.now(),
) {
  if (!(await hasStorageTable(sql, 'conversation_changes'))) return;
  const over = 'undoable = 1 AND changed_at <= ?';
  const last = [at - conversationChangeUndoMs];
  const { rows } = await sql.execute(
    `SELECT 1 FROM conversation_changes WHERE ${over} LIMIT 1`,
    last,
  );
  if (rows.length)
    await sql.execute(
      `UPDATE conversation_changes SET undoable = 0, copy_json = NULL WHERE ${over}`,
      last,
    );
}

/** The meals that the AI removed and the person can still bring back. Their
 * rows and photo files have to stay until then. */
export async function mealsHeldForUndo(sql: SqlExecutor): Promise<string[]> {
  await expireConversationChanges(sql);
  if (!(await hasStorageTable(sql, 'conversation_changes'))) return [];
  const { rows } = await sql.execute(
    "SELECT item_id FROM conversation_changes WHERE item_kind = 'meal' AND action = 'forget' AND undoable = 1",
  );
  return rows.map(row => String(row.item_id));
}
