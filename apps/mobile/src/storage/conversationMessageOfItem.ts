import type { SqlExecutor } from '@orot/storage';
import { sourceOfNote } from './conversationNoteSources';

/** The stored message or call that a memory comes from, for opening it. */
export async function readMessageOfItem(
  sql: SqlExecutor,
  entryId: string,
): Promise<string | undefined> {
  const source = await sourceOfNote(sql, entryId);
  if (!source) return undefined;
  const { rows } = await sql.execute(
    `SELECT 1 WHERE
       EXISTS (SELECT 1 FROM conversation_artifacts a
         JOIN conversation_artifact_sessions s ON s.id = a.session_id AND s.hidden = 0
         WHERE a.id = ?1)
       OR EXISTS (SELECT 1 FROM conversation_voice_end_markers m WHERE m.id = ?1)`,
    [source.requestId],
  );
  return rows.length ? source.requestId : undefined;
}
