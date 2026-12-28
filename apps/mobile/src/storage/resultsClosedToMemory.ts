import type { SqlExecutor } from '@orot/storage';
import { readClosedToModelUse } from './closedToModelUse';
import {
  canReadSessionMetadata,
  visibleConversationOwner,
} from './historicalMemoryRevocation';
import {
  reportSourceEdited,
  SAVED_REPORT_SOURCE_EDITS,
} from './savedReportSourceEdits';
import { savedResultInUse } from './savedResultInUse';
import { recordMarkedDeleted } from './typedDeletionMarkers';

type ResultKind = Parameters<Awaited<ReturnType<typeof savedResultInUse>>>[0];

const markTables = [
  'source_deletion_tombstones',
  'agent_memory_removed_sources',
  'typed_deletion_markers',
];
/** SQL condition: no deletion mark names this source. A database that never had
 * the tables of the marks holds none. */
export const notMarkedDeleted = (
  tables: ReadonlySet<unknown>,
  id: string,
  kind: string,
) =>
  markTables.every(table => tables.has(table))
    ? `NOT (${recordMarkedDeleted(id, `'${kind}'`)})`
    : '1';

export const tableNames = async (sql: SqlExecutor) =>
  new Set<unknown>(
    (
      await sql.execute("SELECT name FROM sqlite_master WHERE type = 'table'")
    ).rows.map(row => row.name),
  );

/** Which of these AI results no memory may rest on any more: the result is gone,
 * marked as deleted, closed by a change of its sources, or in a conversation that
 * is hidden or removed, or no model may read it. */
export async function resultsClosedToMemory(sql: SqlExecutor) {
  const tables = await tableNames(sql);
  const inUse = await savedResultInUse(sql, tables);
  // A result that no conversation holds names none.
  const inConversation = (table: string, session: string, id: string) =>
    tables.has(table) && canReadSessionMetadata(tables)
      ? `NOT EXISTS (SELECT 1 FROM ${table} a JOIN conversation_artifact_sessions c ON c.id = ${session}
          WHERE ${id} = result.id AND NOT ${visibleConversationOwner(tables, 'c.id')})`
      : '1';
  const conversation: Readonly<Record<ResultKind, string>> = {
    generated_summary: '1',
    generated_conversation: inConversation(
      ...(['conversation_artifacts', 'a.session_id', 'a.id'] as const),
    ),
    generated_research: inConversation(
      'research_artifacts',
      "json_extract(a.snapshot_json, '$.originSession')",
      "'research-' || a.id",
    ),
  };
  return async (kind: ResultKind, ids: readonly string[]) => {
    // The same rule as for the results that a visit question cites.
    const edited = tables.has(SAVED_REPORT_SOURCE_EDITS)
      ? reportSourceEdited(kind, 'result.id')
      : '0';
    const { rows } = await sql.execute(
      `SELECT result.id FROM (SELECT value AS id FROM json_each(?)) result WHERE ${inUse(kind, 'result.id')}
        AND NOT ${edited} AND ${conversation[kind]} AND ${notMarkedDeleted(tables, `('generated-artifact:${kind}:' || result.id)`, kind)}`,
      [JSON.stringify(ids)],
    );
    const open = new Set(rows.map(row => String(row.id)));
    // The rule for closed results follows links in the catalog of saved answers.
    // Without it no result was ever closed here.
    const closed = tables.has('conversation_artifacts')
      ? await readClosedToModelUse(sql, [...open], kind)
      : new Set<string>();
    return new Set(ids.filter(id => !open.has(id) || closed.has(id)));
  };
}
