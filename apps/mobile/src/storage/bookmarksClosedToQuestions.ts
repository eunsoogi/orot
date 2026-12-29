import type { SqlExecutor } from '@orot/storage';
import { savedReportAccessWithdrawn } from './savedReportDisplayAccess';
import { bookmarksKeptForDisplayOnly } from './savedReportSourceEdits';
import { activeDailyBodyAdmission } from './savedReportBodyAdmission';

/** Bookmarks of a conversation answer, whose ID names that answer. */
const answers = new Set(['daily', 'health_summary', 'visit_questions']);

/** The bookmarked originals in `items` that must not be attached to a new
 * question. An attachment sends the saved text to a model, so opening on
 * screen is not enough: an ancestor at any distance that an earlier build closed
 * without a receipt closes it too. */
export async function readBookmarksClosedToQuestions(
  sql: SqlExecutor,
  items: readonly Readonly<{ kind: string; id: string }>[],
): Promise<ReadonlySet<string>> {
  const closed = new Set(await bookmarksKeptForDisplayOnly(sql, items));
  const daily = items
    .filter(item => item.kind === 'daily')
    .map(item => item.id);
  if (daily.length) {
    const { rows } = await sql.execute(
      `SELECT b.artifact_id FROM saved_generated_report_refs b JOIN json_each(?) pins ON pins.value=b.artifact_id
      WHERE NOT EXISTS (SELECT 1 FROM daily_report_revisions d JOIN daily_report_heads h ON h.active_run_id=d.run_id AND h.deleted=0 AND h.identity_key=d.identity_key AND h.revision=d.revision JOIN symptom_summary_runs r ON r.id=d.run_id WHERE d.run_id=b.report_id AND (${activeDailyBodyAdmission({ display: false })}))`,
      [JSON.stringify(daily)],
    );
    for (const row of rows)
      if (typeof row.artifact_id === 'string') closed.add(row.artifact_id);
  }
  for (const { kind, id } of items)
    if (
      answers.has(kind) &&
      !closed.has(id) &&
      (await savedReportAccessWithdrawn(sql, id, false, true))
    )
      closed.add(id);
  return closed;
}
