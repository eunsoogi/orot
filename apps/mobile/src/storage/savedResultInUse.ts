import type { SqlExecutor } from '@orot/storage';

type SavedReportKind =
  'generated_summary' | 'generated_conversation' | 'generated_research';

/** SQL condition: the AI result `id` (an SQL expression) still has its row, in
 * a conversation that is not hidden, and was not rewritten. Any other parent
 * closes the results built on it to new use. A catalog that this database never
 * opened holds no result, and a read never creates it. A caller that
 * already knows the tables of this database passes them. */
export async function savedResultInUse(
  sql: SqlExecutor,
  tables?: ReadonlySet<unknown>,
) {
  const { rows } = tables
    ? { rows: [] }
    : await sql.execute(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('symptom_summary_runs', 'conversation_artifacts', 'research_artifacts', 'conversation_artifact_sessions', 'conversation_invalid_parents')",
      );
  const present = tables ?? new Set(rows.map(row => row.name));
  const shown = (session: string) =>
    present.has('conversation_artifact_sessions')
      ? ` AND NOT EXISTS (SELECT 1 FROM conversation_artifact_sessions s WHERE s.id = ${session} AND s.hidden <> 0)`
      : '';
  return (kind: SavedReportKind, id: string) => {
    if (kind === 'generated_summary')
      return present.has('symptom_summary_runs')
        ? `EXISTS (SELECT 1 FROM symptom_summary_runs parent WHERE parent.id = ${id})`
        : '0';
    if (kind === 'generated_research')
      return present.has('research_artifacts')
        ? `EXISTS (SELECT 1 FROM research_artifacts parent WHERE 'research-' || parent.id = ${id}${shown("json_extract(parent.snapshot_json, '$.originSession')")})`
        : '0';
    return present.has('conversation_artifacts')
      ? `EXISTS (SELECT 1 FROM conversation_artifacts parent WHERE parent.id = ${id}${shown('parent.session_id')}${
          present.has('conversation_invalid_parents')
            ? ` AND NOT EXISTS (SELECT 1 FROM conversation_invalid_parents rewritten WHERE rewritten.id = parent.id)`
            : ''
        })`
      : '0';
  };
}
