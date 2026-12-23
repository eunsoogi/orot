import type { SqlExecutor } from '@orot/storage';
import { completeSummaryDeletion } from './summaryDeletionPolicy';
import { summaryCatalogRevisions } from './summaryCatalogRevisions';
import { visibleSummary } from './symptomSummaryQuarantine';

const opened = 'older_saved_report_closures_opened_v2';
/** The first version opened fewer results. Its list is carried over once. */
const firstOpened = 'older_saved_report_closures_opened';

/** Tables that must exist before older closures can be told from new ones. */
const required = [
  'symptom_summary_runs',
  'conversation_invalid_summaries',
] as const;

/** Tables that the pending symptom deletion rule of visibleSummary reads. */
const symptomRule = [
  'symptom_summary_runs',
  'symptom_summary_sources',
  'symptom_summary_periods',
  'symptom_entries',
  'agent_memory_records',
  'legacy_symptom_deleted',
] as const;

async function presentTables(sql: SqlExecutor, names: readonly string[]) {
  const { rows } = await sql.execute(
    `SELECT name FROM sqlite_master WHERE type = 'table' AND name IN (${names.map(name => `'${name}'`).join(', ')})`,
  );
  return new Set(rows.map(row => row.name));
}

/** SQL condition: an earlier build closed summary `id`, and this build opened
 * it for display. Nothing says why it was closed, so it never returns to a
 * model, a tool or a new report. */
export const openedOlderClosure = (id: string) =>
  `EXISTS (SELECT 1 FROM ${opened} older WHERE older.summary_id = ${id})`;

/** SQL condition for a saved run that only stays on display because an earlier
 * build closed it, its period or its inputs could not be verified, or the
 * deletion of a symptom that it used is pending. A database without these
 * tables has no such run, and a read never creates them. */
export async function olderRunKeptForDisplayOnly(sql: SqlExecutor) {
  const present = await presentTables(sql, [
    opened,
    'summary_period_policy',
    ...symptomRule,
  ]);
  return (id: string) =>
    [
      '0',
      ...(present.has(opened) ? [openedOlderClosure(id)] : []),
      ...(present.has('summary_period_policy')
        ? [
            `EXISTS (SELECT 1 FROM summary_period_policy period WHERE period.summary_id = ${id} AND period.status = 'quarantined')`,
          ]
        : []),
      ...(symptomRule.every(name => present.has(name))
        ? [
            `EXISTS (SELECT 1 FROM symptom_summary_runs r WHERE r.id = ${id} AND NOT (${completeSummaryDeletion} AND ${visibleSummary}))`,
          ]
        : []),
    ].join(' OR ');
}

/** Drop the display receipts of deleted runs. `ids` is a JSON array. The table
 * itself stays, because it also records that the opening below ran. */
export async function forgetOpenedOlderClosures(tx: SqlExecutor, ids: string) {
  if ((await presentTables(tx, [opened])).size)
    await tx.execute(
      `DELETE FROM ${opened} WHERE summary_id IN (SELECT value FROM json_each(?))`,
      [ids],
    );
}

/** Open, once, the saved results that earlier builds closed. Those builds left
 * only a marker with the result ID, so every marked result whose text is still
 * here gets the display receipt in `receipts`, whatever closed it. The marker
 * and the saved text stay as they are.
 *
 * - The new table is also the record that this ran, so later openings write
 *   nothing. A marker without a receipt that appears later means that the row
 *   was rewritten or replaced, and it stays closed.
 * - A row that the revision ledger saw rewritten stays closed here too.
 * - A result that the person deleted has no row, so it is never found here.
 * - The older versions of a Daily Summary stay closed when the current version
 *   of that day is gone, because nothing tells a deletion by the person from
 *   a closure by an earlier build.
 *
 * An answer built on any marked result keeps its own text on display as well
 * (see suppressExplicitlyRemovedHistory). Its receipt keeps it out of new use.
 *
 * Runs in the caller's setup transaction, so a failure leaves no partial state
 * and the next opening tries again. */
export async function openOlderReportClosures(
  tx: SqlExecutor,
  receipts: string,
) {
  const present = await presentTables(tx, [
    opened,
    firstOpened,
    summaryCatalogRevisions,
    'daily_report_heads',
    'daily_report_revisions',
    'conversation_artifacts',
    'conversation_artifact_sources',
    ...required,
  ]);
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
  // Saving a row is its first revision. A row older than the ledger has none.
  const rewritten = present.has(summaryCatalogRevisions)
    ? `AND NOT EXISTS (SELECT 1 FROM ${summaryCatalogRevisions} v
        WHERE v.summary_id = r.id AND v.revision > 1)`
    : '';
  await tx.execute(`INSERT INTO ${opened} (summary_id)
    SELECT r.id FROM symptom_summary_runs r
    WHERE json_valid(r.result_json)
      AND EXISTS (SELECT 1 FROM conversation_invalid_summaries marker WHERE marker.id = r.id)
      AND NOT EXISTS (SELECT 1 FROM ${receipts} known
        WHERE known.report_kind = 'generated_summary' AND known.report_id = r.id)
      ${rewritten} ${dayRemoved}`);
  await tx.execute(`INSERT INTO ${receipts} (report_kind, report_id, closed)
    SELECT 'generated_summary', summary_id, 1 FROM ${opened}`);
  if (present.has(firstOpened)) {
    await tx.execute(`INSERT INTO ${opened} (summary_id)
      SELECT summary_id FROM ${firstOpened} first
      WHERE NOT EXISTS (SELECT 1 FROM ${opened} known WHERE known.summary_id = first.summary_id)`);
    await tx.execute(`DROP TABLE ${firstOpened}`);
  }
  if (
    present.has('conversation_artifacts') &&
    present.has('conversation_artifact_sources')
  )
    await tx.execute(`INSERT INTO ${receipts} (report_kind, report_id, closed)
      SELECT 'generated_conversation', built.id, 1 FROM (
        WITH RECURSIVE built(id) AS (
          SELECT s.artifact_id FROM conversation_artifact_sources s
            JOIN conversation_invalid_summaries marker ON marker.id = s.record_id
            JOIN symptom_summary_runs r ON r.id = marker.id
            WHERE s.record_kind = 'generated_summary'
          UNION SELECT s.artifact_id FROM conversation_artifact_sources s
            JOIN built ON s.record_kind = 'generated_conversation' AND s.record_id = built.id)
        SELECT id FROM built) built
      WHERE EXISTS (SELECT 1 FROM conversation_artifacts a WHERE a.id = built.id)
        AND NOT EXISTS (SELECT 1 FROM ${receipts} known
          WHERE known.report_kind = 'generated_conversation' AND known.report_id = built.id AND known.closed = 1)`);
}
