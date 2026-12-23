import type { SqlExecutor } from '@orot/storage';
import { forgetOpenedOlderClosures } from './olderReportClosures';

/** The runs in `ids` that are not the current Daily Summary of their day,
 * whether or not the day still has a current one. Such a version can stay
 * closed for good, so the person must be able to delete its saved text. This
 * read never opens or deletes a version itself. */
export async function olderDailyVersions(
  sql: SqlExecutor,
  ids: readonly string[],
): Promise<ReadonlySet<string>> {
  if (!ids.length) return new Set();
  const { rows } = await sql.execute(
    `SELECT d.run_id FROM daily_report_revisions d
      WHERE d.run_id IN (SELECT value FROM json_each(?))
        AND NOT EXISTS (SELECT 1 FROM daily_report_heads h
          WHERE h.identity_key = d.identity_key AND h.deleted = 0
            AND h.active_run_id = d.run_id AND h.revision = d.revision)`,
    [JSON.stringify(ids)],
  );
  return new Set(rows.map(row => String(row.run_id)));
}

/** The runs that go when the person deletes `runId`. Deleting the current
 * version deletes its whole day, and deleting a version of a removed day
 * deletes that version only. An older version of a day that still has a current
 * one returns nothing here, because its deletion touches no other row.
 *
 * Read this before the deletion: the run's own trigger retires the head. That
 * trigger also runs when something else removes the current version, so it must
 * never delete older versions itself. */
export async function dailyVersionsDeletedWith(
  tx: SqlExecutor,
  runId: string,
): Promise<readonly string[]> {
  const { rows } = await tx.execute(
    `SELECT version.run_id FROM daily_report_revisions d
      JOIN daily_report_heads h ON h.identity_key = d.identity_key
      JOIN daily_report_revisions version ON version.identity_key = d.identity_key
      WHERE d.run_id = ?1 AND CASE h.deleted
        WHEN 1 THEN version.run_id = d.run_id
        ELSE h.active_run_id = d.run_id AND h.revision = d.revision END`,
    [runId],
  );
  return rows.map(row => String(row.run_id));
}

/** Delete these versions with every row that belongs to them, inside the
 * caller's transaction. Triggers on the runs remove their source index, periods
 * and display receipts, and apply the same rule to results built on them as for
 * a current version. The day's head stays as a content-free tombstone. */
export async function deleteDailyVersions(
  tx: SqlExecutor,
  runIds: readonly string[],
) {
  if (!runIds.length) return;
  const ids = JSON.stringify(runIds);
  // Runs go first: a run without its revision row would read as another kind.
  for (const [table, column] of [
    ['symptom_summary_runs', 'id'],
    ['summary_period_policy', 'summary_id'],
    ['daily_report_revisions', 'run_id'],
  ] as const)
    await tx.execute(
      `DELETE FROM ${table} WHERE ${column} IN (SELECT value FROM json_each(?))`,
      [ids],
    );
  await forgetOpenedOlderClosures(tx, ids);
}
