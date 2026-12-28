import type { SqlDatabase } from '@orot/storage';

/** Change a saved run behind the app's back. No app code rewrites one. */
export const rewriteRun = (
  database: SqlDatabase,
  id: string,
  path: string,
  value: string,
) =>
  database.execute(
    'UPDATE symptom_summary_runs SET result_json = json_set(result_json, ?, ?) WHERE id = ?',
    [path, value, id],
  );

/** The period could not be verified, and the saved text names another time.
 * The display receipt is there, so only this rule keeps the run closed. It is
 * the only rule that can close the current Daily Summary of a day. */
export async function leaveUnverified(database: SqlDatabase, id: string) {
  const daily =
    (
      await database.execute(
        'SELECT run_id FROM daily_report_revisions WHERE run_id=?',
        [id],
      )
    ).rows.length > 0;
  await rewriteRun(
    database,
    id,
    daily ? '$.report.generatedAt' : '$.createdAt',
    '2034-12-31T00:00:00.000Z',
  );
  await database.execute(
    "INSERT OR REPLACE INTO summary_period_policy (summary_id, status) VALUES (?, 'quarantined')",
    [id],
  );
  await database.execute(
    "INSERT INTO saved_report_source_edits VALUES ('generated_summary', ?, 1)",
    [id],
  );
}
