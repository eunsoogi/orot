import { localConversationMemoryIdPrefix } from '@orot/storage';
import type { SqlExecutor } from '@orot/storage';

/** Past health history is evidence but lives outside STORAGE_TABLES, so the
 * records missing from those tables need one more lookup: an existing entry
 * taken for a removed one refuses the whole batch. Notes kept only on this
 * device share the table and are no evidence, so they stay missing. */
export async function withoutExistingPastHistory(
  executor: SqlExecutor,
  missingIds: readonly string[],
): Promise<readonly string[]> {
  const candidates = missingIds.filter(
    id => !id.startsWith(localConversationMemoryIdPrefix),
  );
  if (candidates.length === 0) return missingIds;
  // A store without the table holds no entry, so every record stays missing.
  const table = await executor.execute(
    "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'manual_history_entries'",
  );
  if (table.rows.length === 0) return missingIds;
  const entries = await executor.execute(
    'SELECT id FROM manual_history_entries WHERE id IN (SELECT value FROM json_each(?))',
    [JSON.stringify(candidates)],
  );
  const existing = new Set(entries.rows.map(row => row.id));
  return missingIds.filter(id => !existing.has(id));
}
