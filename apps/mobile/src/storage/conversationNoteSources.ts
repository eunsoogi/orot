import {
  localConversationMemoryIdPrefix,
  type SqlExecutor,
} from '@orot/storage';

/** The notes saved from conversation, by primary key order. The upper bound
 * ends in the character after ':', as char(59), because the protected read
 * epoch takes a statement with a literal ';' for a write. */
export const localNoteRange = (row: string) =>
  `${row}.id >= '${localConversationMemoryIdPrefix}' AND ${row}.id < '${localConversationMemoryIdPrefix.slice(0, -1)}' || char(59)`;

const required = [
  'conversation_artifact_sessions',
  'conversation_artifact_generation',
  'conversation_history_receipts',
  'ordinary_conversation_memory_notes',
];

/** Notes whose conversation the person deleted, with their corrected versions.
 * They stay listed for the person and leave every model lookup. Each note was
 * written with a receipt that goes with its conversation, so a note without a
 * live receipt has lost its source. This only reads: a deletion that can still
 * be undone brings the note back by itself. */
export async function listNotesWithoutConversation(
  sql: SqlExecutor,
): Promise<string[]> {
  const tables = await sql.execute(
    `SELECT count(*) AS present FROM sqlite_master WHERE type = 'table' AND name IN (${required.map(() => '?').join(', ')})`,
    required,
  );
  // Without this schema no conversation was ever stored or deleted here.
  if (tables.rows[0]?.present !== required.length) return [];
  const { rows } = await sql.execute(
    // A leading SELECT keeps this a read for the protected read epoch.
    `SELECT id FROM (WITH RECURSIVE open_session(id) AS (
       SELECT s.id FROM conversation_artifact_sessions s
       JOIN conversation_artifact_generation g
         ON g.singleton = 1 AND g.generation = s.generation
       WHERE s.hidden = 0
     ), sourced(id) AS (
       SELECT entry_id FROM conversation_history_receipts
         WHERE session_id IN (SELECT id FROM open_session)
       UNION
       SELECT entry_id FROM ordinary_conversation_memory_notes
         WHERE session_id IN (SELECT id FROM open_session)
       UNION
       SELECT h.id FROM manual_history_entries h
         JOIN sourced ON h.supersedes_id = sourced.id
     )
     SELECT e.id FROM manual_history_entries e
     WHERE ${localNoteRange('e')} AND e.id NOT IN (SELECT id FROM sourced)
     ORDER BY e.id)`,
  );
  return rows.map(row => String(row.id));
}
