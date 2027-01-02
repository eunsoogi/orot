import type { SqlExecutor } from '@orot/storage';
import type { ConversationChangeSource } from './conversationChangeSources';
import { hasStorageTable } from './storageTableExists';

/** The item of the newest status line here, for "방금 저장한 거". */
export async function lastLineItem(tx: SqlExecutor, sessionId: string) {
  const { rows } = await tx.execute(
    `SELECT item_id FROM conversation_changes WHERE session_id = ? AND state = 'done' AND action <> 'forget' AND item_id IS NOT NULL
     ORDER BY changed_at DESC, rowid DESC LIMIT 1`,
    [sessionId],
  );
  return rows[0] ? String(rows[0].item_id) : undefined;
}

/** The identities that this conversation has shown or used: its status lines,
 * and everything that an answer or a call of it was read from, also the answer
 * or the call that asks for a change now. A request that names nothing can only
 * mean one of these, whatever the model picks. */
export async function shownInConversation(
  tx: SqlExecutor,
  { sessionId, requestId }: ConversationChangeSource,
): Promise<ReadonlySet<string>> {
  const shown = new Set<string>();
  const add = async (sql: string, values: readonly string[]) => {
    const { rows } = await tx.execute(sql, [...values]);
    for (const { id } of rows) shown.add(String(id));
  };
  await add(
    "SELECT item_id AS id FROM conversation_changes WHERE session_id = ? AND NOT (action = 'forget' AND state = 'done') AND item_id IS NOT NULL",
    [sessionId],
  );
  if (await hasStorageTable(tx, 'conversation_artifact_sources'))
    await add(
      `SELECT s.record_id AS id FROM conversation_artifact_sources s
         JOIN conversation_artifacts a ON a.id = s.artifact_id WHERE a.session_id = ?`,
      [sessionId],
    );
  if (await hasStorageTable(tx, 'conversation_voice_delivery_sources'))
    await add(
      `SELECT s.record_id AS id FROM conversation_voice_delivery_sources s
         JOIN conversation_voice_deliveries d ON d.id = s.artifact_id
       WHERE d.marker_id = ? OR d.marker_id IN (
         SELECT id FROM conversation_voice_end_markers WHERE session_id = ?)`,
      [requestId, sessionId],
    );
  // A lookup reads the copy that the AI search keeps of a note.
  if (await hasStorageTable(tx, 'agent_memory_records'))
    await add(
      `SELECT value AS id FROM agent_memory_records r,
         json_each(r.record_json, '$.meta.provenance.sourceIds')
       WHERE r.id IN (SELECT value FROM json_each(?))`,
      [JSON.stringify([...shown])],
    );
  // The person may have corrected a note since then.
  await add(
    `WITH RECURSIVE later(id) AS (
       SELECT value FROM json_each(?)
       UNION
       SELECT n.id FROM manual_history_entries n JOIN later ON n.supersedes_id = later.id
     ) SELECT id FROM later`,
    [JSON.stringify([...shown])],
  );
  return shown;
}
