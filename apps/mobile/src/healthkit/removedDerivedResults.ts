import type { SqlExecutor } from '@orot/storage';

const tableExists = (sql: SqlExecutor, name: string) =>
  sql
    .execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", [
      name,
    ])
    .then(({ rows }) => rows.length > 0);

async function summaryRunIds(sql: SqlExecutor) {
  // Absence is not an authoritative empty catalog: keep its existing recheck.
  if (!(await tableExists(sql, 'symptom_summary_runs'))) return undefined;
  const { rows } = await sql.execute('SELECT id FROM symptom_summary_runs');
  return new Set(
    rows.flatMap(row => (typeof row.id === 'string' ? [row.id] : [])),
  );
}

// Every conversation artifact deletion appends its ID here
// (conversation_parent_delete); rows are never removed and IDs never reused.
async function deletedArtifactMark(sql: SqlExecutor, exact: boolean) {
  if (!(await tableExists(sql, 'conversation_deleted_artifacts')))
    return exact ? undefined : 0;
  const { rows } = await sql.execute(
    'SELECT coalesce(max(rowid), 0) AS mark FROM conversation_deleted_artifacts',
  );
  return Number(rows[0]?.mark ?? 0);
}

type Snapshot =
  { runs: Set<string> | undefined; mark: number | undefined } | undefined;

/** Storage triggers remove Summary runs and saved reports (with research
 * results and every report derived from them) when a reviewed memory or AI
 * result that they cite goes. A cited record removes only research results and
 * what they support; other saved reports outlive it. Inside one
 * commit, snapshot both before its first record write and compare after.
 * `summaryIds` and `artifactIds` are undefined (unknown) when SQL is
 * unavailable or a read failed. The existing HealthKit mode rechecks a table
 * missing before the write; exact receipts cannot infer earlier membership
 * from a table that appeared after that snapshot. */
export function removedDerivedResults(
  sql: SqlExecutor | undefined,
  mode: 'healthkit' | 'exact' = 'healthkit',
) {
  const exact = mode === 'exact';
  let before: Promise<Snapshot> | undefined;
  let summaryIds: Set<string> | undefined = exact ? undefined : new Set();
  let artifactIds: Set<string> | undefined = exact ? undefined : new Set();
  return {
    /** Await before every record write; only the first one reads. */
    beforeWrite() {
      before ??= sql
        ? Promise.all([summaryRunIds(sql), deletedArtifactMark(sql, exact)])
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
        // No run present before this commit can have been removed. A proven
        // empty catalog needs no second lookup, but artifact deletions still do.
        if (earlier.runs?.size === 0) summaryIds = new Set();
        else if (!exact || earlier.runs) {
          const after = await summaryRunIds(sql);
          summaryIds =
            exact && !after
              ? undefined
              : new Set(
                  [...(earlier.runs ?? [])].filter(id => !after?.has(id)),
                );
        }
        if (earlier.mark === undefined) return;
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
