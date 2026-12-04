import type { SqlExecutor } from '@orot/storage';

async function summaryRunIds(sql: SqlExecutor) {
  try {
    const table = await sql.execute(
      "SELECT 1 FROM sqlite_master WHERE type='table' AND name='symptom_summary_runs'",
    );
    if (!table.rows.length) return new Set<string>();
    const { rows } = await sql.execute('SELECT id FROM symptom_summary_runs');
    return new Set(
      rows.flatMap(row => (typeof row.id === 'string' ? [row.id] : [])),
    );
  } catch {
    return undefined;
  }
}

/** Storage triggers remove a Summary run when a cited or in-period record is
 * deleted or edited. Inside one commit, read the run IDs once before the
 * first such change and once after the write; `removed()` is undefined
 * (unknown) when SQL is unavailable or a read failed. Commits that only
 * insert read nothing. */
export function removedSummaryRuns(sql: SqlExecutor | undefined) {
  let before: Promise<Set<string> | undefined> | undefined;
  let removed: Set<string> | undefined = new Set();
  return {
    /** Await before a delete or an edit of an existing row. */
    beforeChange() {
      before ??= sql ? summaryRunIds(sql) : Promise.resolve(undefined);
      return before;
    },
    /** Await after the write, inside the same transaction. */
    async collect() {
      if (!before) return;
      const earlier = await before;
      const after = earlier && sql && (await summaryRunIds(sql));
      removed =
        earlier && after
          ? new Set([...earlier].filter(id => !after.has(id)))
          : undefined;
    },
    removed: () => removed,
  };
}
