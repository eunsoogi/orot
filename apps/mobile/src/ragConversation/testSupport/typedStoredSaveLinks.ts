import type { SqlExecutor } from '@orot/storage';
import { readConversationChanges } from '../../storage/conversationChangeLines';

export async function readTypedSaveLines(
  database: SqlExecutor,
  requestId: string,
) {
  const { rows } = await database.execute(
    "SELECT 1 FROM sqlite_master WHERE name = 'conversation_changes'",
  );
  if (!rows.length) return [];
  const lines = await readConversationChanges(database, [requestId]);
  return (lines.get(requestId) ?? []).map(line => line.state);
}

/** Counts stored links including those the normal list would hide. */
export async function countTypedSaveLinks(connection: SqlExecutor) {
  const { rows } = await connection.execute(
    "SELECT name FROM sqlite_master WHERE type='table' AND name IN ('saved_generated_report_refs','saved_health_summary_refs','saved_conversation_possibility_refs','saved_visit_question_refs')",
  );
  let count = 0;
  for (const { name } of rows)
    count += Number(
      (await connection.execute(`SELECT COUNT(*) AS n FROM ${String(name)}`))
        .rows[0]?.n,
    );
  return count;
}
