import type { SqlExecutor } from '@orot/storage';
import { completeSummaryDeletion } from './summaryDeletionPolicy';

const opened = 'older_saved_report_closures_opened';

/** Tables that must exist before older closures can be told from new ones. */
const required = [
  'symptom_summary_runs',
  'conversation_invalid_summaries',
] as const;

/** SQL condition: an earlier build closed summary `id`, and this build opened
 * it for display. Nothing says why it was closed, so it never returns to a
 * model, a tool or a new report. */
export const openedOlderClosure = (id: string) =>
  `EXISTS (SELECT 1 FROM ${opened} older WHERE older.summary_id = ${id})`;

/** SQL condition for a saved run that only stays on display because an earlier
 * build closed it, or because its period could not be verified when that
 * build's database was first opened. A database without these tables has no
 * such run, and a read never creates them. */
export async function olderRunKeptForDisplayOnly(sql: SqlExecutor) {
  const { rows } = await sql.execute(
    `SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('${opened}', 'summary_period_policy')`,
  );
  const present = new Set(rows.map(row => row.name));
  return (id: string) =>
    [
      '0',
      ...(present.has(opened) ? [openedOlderClosure(id)] : []),
      ...(present.has('summary_period_policy')
        ? [
            `EXISTS (SELECT 1 FROM summary_period_policy period WHERE period.summary_id = ${id} AND period.status = 'quarantined')`,
          ]
        : []),
    ].join(' OR ');
}

/** Open, once, the saved results that earlier builds closed. Those builds left
 * only a marker with the result ID, so every marked result whose text is still
 * here gets the display receipt in `receipts`, whatever closed it. The marker
 * and the saved text stay as they are.
 *
 * - The new table is also the record that this ran. Running again would open
 *   results that the current build closes on purpose, such as a retired Daily
 *   Summary, whose marker looks the same.
 * - A result that the person deleted has no row, so it is never found here.
 * - The older versions of a Daily Summary stay closed when the current version
 *   of that day is gone, because nothing tells a deletion by the person from
 *   a closure by an earlier build.
 * - A result with unknown inputs stays private, as everywhere else.
 *
 * Runs in the caller's setup transaction, so a failure leaves no partial state
 * and the next opening tries again. */
export async function openOlderReportClosures(
  tx: SqlExecutor,
  receipts: string,
) {
  const { rows } = await tx.execute(
    `SELECT name FROM sqlite_master WHERE type = 'table' AND name IN (${[opened, 'daily_report_heads', 'daily_report_revisions', ...required].map(name => `'${name}'`).join(', ')})`,
  );
  const present = new Set(rows.map(row => row.name));
  if (present.has(opened) || !required.every(name => present.has(name))) return;
  await tx.execute(
    `CREATE TABLE ${opened} (summary_id TEXT PRIMARY KEY NOT NULL) WITHOUT ROWID`,
  );
  const dayRemoved =
    present.has('daily_report_heads') && present.has('daily_report_revisions')
      ? `AND NOT EXISTS (SELECT 1 FROM daily_report_revisions d
          JOIN daily_report_heads h ON h.identity_key = d.identity_key
          WHERE d.run_id = r.id AND h.deleted = 1)`
      : '';
  await tx.execute(`INSERT INTO ${opened} (summary_id)
    SELECT r.id FROM symptom_summary_runs r
    WHERE ${completeSummaryDeletion}
      AND EXISTS (SELECT 1 FROM conversation_invalid_summaries marker WHERE marker.id = r.id)
      AND NOT EXISTS (SELECT 1 FROM ${receipts} known
        WHERE known.report_kind = 'generated_summary' AND known.report_id = r.id)
      ${dayRemoved}`);
  await tx.execute(`INSERT INTO ${receipts} (report_kind, report_id, closed)
    SELECT 'generated_summary', summary_id, 1 FROM ${opened}`);
}
