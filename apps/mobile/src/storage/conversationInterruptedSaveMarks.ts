import type { SqlExecutor } from '@orot/storage';
import type { ConversationHistoryPresentation } from './conversationArchivePresentationRow';

/** Mark interrupted archive rows that recorded a failed answer-memory save
 * line, so explicit retry after reopen still targets the prior real answer. */
export async function markInterruptedAnswerSaveFailures(
  tx: SqlExecutor,
  rows: Map<string, ConversationHistoryPresentation>,
): Promise<void> {
  const ids: string[] = [];
  for (const [id, row] of rows) if (row.status === 'interrupted') ids.push(id);
  if (!ids.length) return;
  const table = await tx.execute(
    "SELECT 1 FROM sqlite_master WHERE type='table' AND name='conversation_changes'",
  );
  if (!table.rows.length) return;
  const found = await tx.execute(
    `SELECT DISTINCT request_id FROM conversation_changes
     WHERE request_id IN (SELECT value FROM json_each(?))
       AND item = 'memory' AND action = 'save'
       AND state = 'failed' AND item_id IS NULL`,
    [JSON.stringify(ids)],
  );
  for (const entry of found.rows) {
    const id = typeof entry.request_id === 'string' ? entry.request_id : '';
    const row = id ? rows.get(id) : undefined;
    if (row?.status === 'interrupted')
      rows.set(id, { ...row, unsavedAnswerMemory: true });
  }
}
