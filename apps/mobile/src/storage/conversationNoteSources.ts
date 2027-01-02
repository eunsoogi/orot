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
const required = [
  'conversation_artifact_sessions',
  'conversation_artifact_generation',
];
/** Where notes have their source: the current table and two that only an
 * earlier version of the app filled, so a newer database can be without them. */
const messageColumns = {
  conversation_change_sources: 'request_id',
  conversation_history_receipts: 'source_request_id',
  ordinary_conversation_memory_notes: 'request_id',
};
const sources = Object.keys(
  messageColumns,
) as readonly (keyof typeof messageColumns)[];

async function existing(sql: SqlExecutor, names: readonly string[]) {
  const { rows } = await sql.execute(
    `SELECT name FROM sqlite_master WHERE type = 'table' AND name IN (${names.map(() => '?').join(', ')})`,
    [...names],
  );
  return new Set<unknown>(rows.map(row => row.name));
}

/** The message or call that an entry was saved from, the current table first. */
export async function sourceOfNote(sql: SqlExecutor, entryId: string) {
  const tables = await existing(sql, sources);
  const found = sources.filter(table => tables.has(table));
  if (!found.length) return undefined;
  const { rows } = await sql.execute(
    `${found
      .map(
        table =>
          `SELECT session_id, ${messageColumns[table]} AS request_id FROM ${table} WHERE entry_id = ?1`,
      )
      .join(' UNION ALL ')} LIMIT 1`,
    [entryId],
  );
  return rows[0]
    ? {
        sessionId: String(rows[0].session_id),
        requestId: String(rows[0].request_id),
      }
    : undefined;
}

/** Without this schema no conversation was ever stored or deleted here. */
export const holdsConversationNotes = (tables: ReadonlySet<unknown>) =>
  required.every(table => tables.has(table)) &&
  sources.some(table => tables.has(table));

/** Query: the IDs of the notes whose conversation the person deleted. */
export const notesWithoutConversation = (tables: ReadonlySet<unknown>) =>
  // A leading SELECT keeps this a read for the protected read epoch.
  `SELECT id FROM (WITH RECURSIVE sourced(id) AS (
       ${sources
         .filter(table => tables.has(table))
         .map(
           table => `SELECT entry_id FROM ${table}
         WHERE ${visibleConversationOwner(tables, 'session_id')}`,
         )
         .join(' UNION ')}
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
  const tables = await existing(sql, [
    ...required,
    ...sources,
    removedSessions,
  ]);
  if (!holdsConversationNotes(tables)) return [];
  const { rows } = await sql.execute(notesWithoutConversation(tables));
  return rows.map(row => String(row.id));
}
