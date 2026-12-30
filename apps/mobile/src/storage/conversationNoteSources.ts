import {
  localConversationMemoryIdPrefix,
  type SqlExecutor,
} from '@orot/storage';
import { visibleConversationOwner } from './historicalMemoryRevocation';

/** The notes saved from conversation, by primary key order. The upper bound
 * ends in the character after ':', as char(59), because the protected read
 * epoch takes a statement with a literal ';' for a write. */
export const localNoteRange = (row: string) =>
  `${row}.id >= '${localConversationMemoryIdPrefix}' AND ${row}.id < '${localConversationMemoryIdPrefix.slice(0, -1)}' || char(59)`;

const removedSessions = 'conversation_artifact_removed_sessions';
const changeSources = 'conversation_change_sources';
const required = [
  'conversation_artifact_sessions',
  'conversation_artifact_generation',
  'conversation_history_receipts',
  'ordinary_conversation_memory_notes',
];
/** Without this schema no conversation was ever stored or deleted here. */
export const holdsConversationNotes = (tables: ReadonlySet<unknown>) =>
  required.every(table => tables.has(table));

/** Query: the IDs of the notes whose conversation the person deleted. */
export const notesWithoutConversation = (tables: ReadonlySet<unknown>) =>
  // A leading SELECT keeps this a read for the protected read epoch.
  `SELECT id FROM (WITH RECURSIVE sourced(id) AS (
       SELECT entry_id FROM conversation_history_receipts
         WHERE ${visibleConversationOwner(tables, 'session_id')}
       UNION
       SELECT entry_id FROM ordinary_conversation_memory_notes
         WHERE ${visibleConversationOwner(tables, 'session_id')}
       ${
         tables.has(changeSources)
           ? `UNION SELECT entry_id FROM ${changeSources}
         WHERE ${visibleConversationOwner(tables, 'session_id')}`
           : ''
       }
       UNION
       SELECT h.id FROM manual_history_entries h
         JOIN sourced ON h.supersedes_id = sourced.id
     )
     SELECT e.id FROM manual_history_entries e
     WHERE ${localNoteRange('e')} AND e.id NOT IN (SELECT id FROM sourced)
     ORDER BY e.id)`;

/** Notes whose conversation the person deleted, with their corrected versions.
 * They stay listed for the person and leave every model lookup. Each note was
 * written with a receipt that goes with its conversation, so a note without a
 * live receipt has lost its source. This only reads: a deletion that can still
 * be undone brings the note back by itself. */
export async function listNotesWithoutConversation(
  sql: SqlExecutor,
): Promise<string[]> {
  const names = [...required, changeSources, removedSessions];
  const { rows: found } = await sql.execute(
    `SELECT name FROM sqlite_master WHERE type = 'table' AND name IN (${names.map(() => '?').join(', ')})`,
    names,
  );
  const tables = new Set(found.map(row => row.name));
  if (!holdsConversationNotes(tables)) return [];
  const { rows } = await sql.execute(notesWithoutConversation(tables));
  return rows.map(row => String(row.id));
}
