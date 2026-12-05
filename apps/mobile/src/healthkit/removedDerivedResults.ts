import type { SqlExecutor } from '@orot/storage';

const tableExists = (sql: SqlExecutor, name: string) =>
  sql
    .execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", [
      name,
    ])
    .then(({ rows }) => rows.length > 0);

async function summaryRunIds(sql: SqlExecutor) {
  if (!(await tableExists(sql, 'symptom_summary_runs')))
    return new Set<string>();
  const { rows } = await sql.execute('SELECT id FROM symptom_summary_runs');
  return new Set(
    rows.flatMap(row => (typeof row.id === 'string' ? [row.id] : [])),
  );
}

// Every conversation artifact deletion appends its ID here
// (conversation_parent_delete); rows are never removed and IDs never reused.
async function deletedArtifactMark(sql: SqlExecutor) {
  if (!(await tableExists(sql, 'conversation_deleted_artifacts'))) return 0;
  const { rows } = await sql.execute(
    'SELECT coalesce(max(rowid), 0) AS mark FROM conversation_deleted_artifacts',
  );
  return Number(rows[0]?.mark ?? 0);
}

type Snapshot = { runs: Set<string>; mark: number } | undefined;

/** Storage triggers remove Summary runs and saved reports (with research
 * results and every report derived from them) when a cited or counted row
 * is deleted, edited, or newly added inside a saved period. Inside one
 * commit, snapshot both before its first record write and compare after.
 * `summaryIds` and `artifactIds` are undefined (unknown) when SQL is
 * unavailable or a read failed. */
export function removedDerivedResults(sql: SqlExecutor | undefined) {
  let before: Promise<Snapshot> | undefined;
  let summaryIds: Set<string> | undefined = new Set();
  let artifactIds: Set<string> | undefined = new Set();
  return {
    /** Await before every record write; only the first one reads. */
    beforeWrite() {
      before ??= sql
        ? Promise.all([summaryRunIds(sql), deletedArtifactMark(sql)])
            .then(([runs, mark]) => ({ runs, mark }))
            .catch(() => undefined)
        : Promise.resolve(undefined);
      return before;
    },
    /** Await after the write, inside the same transaction. */
    async collect() {
      if (!before) return;
      const earlier = await before;
      try {
        if (!earlier || !sql) throw new Error('No snapshot');
        const after = await summaryRunIds(sql);
        summaryIds = new Set([...earlier.runs].filter(id => !after.has(id)));
        const { rows } = await sql.execute(
          'SELECT id FROM conversation_deleted_artifacts WHERE rowid > ?',
          [earlier.mark],
        );
        artifactIds = new Set(
          rows.flatMap(row => (typeof row.id === 'string' ? [row.id] : [])),
        );
      } catch {
        summaryIds = undefined;
        artifactIds = undefined;
      }
    },
    summaryIds: () => summaryIds,
    artifactIds: () => artifactIds,
  };
}
