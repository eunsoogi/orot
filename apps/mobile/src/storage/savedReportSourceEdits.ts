import { STORAGE_TABLES, type SqlExecutor } from '@orot/storage';
import {
  olderRunKeptForDisplayOnly,
  openedOlderClosure,
  openOlderReportClosures,
} from './olderReportClosures';
import { savedResultInUse } from './savedResultInUse';
import { schemaInstalled } from './schemaInstalled';
import { reviewedMemoryGone } from './reviewedMemoryDeletion';
import {
  builtOnReducedAnswer,
  ensureVisitQuestionDeletions,
  REDUCED_VISIT_ANSWERS,
  visitQuestionsTakenOut,
} from './visitQuestionsTakenOut';
import {
  replaceTriggerDefinition,
  retireTriggerDefinitions,
} from './triggerDefinition';

type SavedReportKind =
  'generated_summary' | 'generated_conversation' | 'generated_research';

const table = 'saved_report_source_edits';

/** Positive receipts: this exact retained report is only out of date. A record
 * or reviewed memory it cites was edited or deleted (by the person or by Apple
 * Health sync), a saved result it was built on was closed or deleted, or a
 * newer Daily Summary replaced it as the active one, while its own row stayed.
 * An invalid-summary marker alone cannot say this, because deleting and
 * rewriting the report leave the same marker, so a marker without a receipt
 * keeps every earlier rule. The markers of earlier builds gain their receipts
 * once, in openOlderReportClosures.
 *
 * A receipt only keeps the saved text on display. `closed` rows stay out of
 * every model, tool and reuse read, as when an edit still removed the report.
 * An open row (a chat answer that carries a saved report) is only left out of
 * prior dialogue, the rule for any answer whose cited source changed. */
export const SAVED_REPORT_SOURCE_EDITS = table;

/** Once installed this only reads: checking a saved question calls it, and any
 * write would end the unchanged-database proof a voice call sends under. */
export async function ensureSavedReportSourceEdits(tx: SqlExecutor) {
  if (await schemaInstalled(tx, [table, REDUCED_VISIT_ANSWERS])) return;
  await ensureVisitQuestionDeletions(tx);
  await tx.execute(`CREATE TABLE IF NOT EXISTS ${table} (
    report_kind TEXT NOT NULL, report_id TEXT NOT NULL,
    closed INTEGER NOT NULL CHECK (closed IN (0, 1)),
    PRIMARY KEY (report_kind, report_id, closed)) WITHOUT ROWID`);
}

/** SQL condition: the report `id` (an SQL expression) has a receipt. */
export const reportSourceEdited = (
  kind: SavedReportKind,
  id: string,
  closedOnly = false,
) => `EXISTS (SELECT 1 FROM ${table} receipt
    WHERE receipt.report_kind = '${kind}' AND receipt.report_id = ${id}${closedOnly ? ' AND receipt.closed = 1' : ''})`;

/** SQL condition: the result `id` was built on an answer before the person
 * deleted some questions of it. Its text can repeat them. A result built on the
 * answer afterwards has no receipt of that deletion. */
export const overEarlierQuestions = (kind: SavedReportKind, id: string) =>
  `(${reportSourceEdited(kind, id, true)} AND ${builtOnReducedAnswer(kind, id)})`;

/** SQL condition: the record that the citation `built` names is gone. A symptom
 * counts as gone from the moment its deletion is fenced, and a visit question
 * or answer also when its row outlived a deleted source (see
 * keptVisitRecordSummaries). */
export const citedRecordGone = `CASE built.record_kind ${Object.entries({
  ...Object.fromEntries(
    Object.entries(STORAGE_TABLES).map(([kind, records]) => [
      kind,
      records.table,
    ]),
  ),
  manual_history: 'manual_history_entries',
})
  .map(
    ([kind, records]) =>
      `WHEN '${kind}' THEN NOT EXISTS (SELECT 1 FROM ${records} cited WHERE cited.id = built.record_id${
        kind === 'symptom_entry'
          ? ' AND NOT EXISTS (SELECT 1 FROM legacy_symptom_deleted fenced WHERE fenced.id = cited.id)'
          : kind === 'visit_question' || kind === 'visit_question_record'
            ? ' AND NOT EXISTS (SELECT 1 FROM source_deletion_tombstones fenced WHERE fenced.source_id = cited.id)'
            : ''
      })`,
  )
  .join(
    ' ',
  )} WHEN 'reviewed_memory' THEN ${reviewedMemoryGone('built.record_id')} ELSE 0 END`;

/** The summaries that cite a visit question or answer which a deleted source
 * left behind for display only. The row stays, so its fence `fenced` (an SQL
 * condition on `built.record_id`) is the only sign. */
export const keptVisitRecordSummaries = (fenced: string) =>
  `SELECT built.summary_id FROM symptom_summary_sources built
    WHERE built.record_kind IN ('visit_question', 'visit_question_record') AND ${fenced}`;

/** SQL condition: summary `id` is kept although a record it cites is gone. */
export const summaryOutlivedRecord = (id: string) =>
  `(${reportSourceEdited('generated_summary', id)} AND EXISTS (
    SELECT 1 FROM symptom_summary_sources built WHERE built.summary_id = ${id} AND ${citedRecordGone}))`;

/** SQL condition: the AI result that the citation `built` names was deleted,
 * hidden or rewritten. */
async function citedResultClosed(sql: SqlExecutor) {
  const inUse = await savedResultInUse(sql);
  return `(${(
    [
      'generated_summary',
      'generated_conversation',
      'generated_research',
    ] as const
  )
    .map(
      kind =>
        `built.record_kind = '${kind}' AND NOT ${inUse(kind, 'built.record_id')}`,
    )
    .join(' OR ')})`;
}

/** SQL condition: summary `id` cites a record that was deleted, or was built on
 * another AI result or a memory that is out of date, hidden or deleted. Such a
 * summary used to be deleted, so it stays out of every catalog that a tool can
 * search or read. So does one that an earlier build closed for an unknown
 * reason. */
export async function summariesKeptForDisplayOnly(sql: SqlExecutor) {
  const resultClosed = await citedResultClosed(sql);
  return (id: string) =>
    `(${openedOlderClosure(id)}
      OR ${overEarlierQuestions('generated_summary', id)}
      OR EXISTS (SELECT 1 FROM symptom_summary_sources built WHERE built.summary_id = ${id} AND ${resultClosed})
      OR ${reportSourceEdited('generated_summary', id)} AND EXISTS (
    SELECT 1 FROM symptom_summary_sources built WHERE built.summary_id = ${id} AND (
      built.record_kind = 'reviewed_memory'
      OR ${citedRecordGone}
      OR built.record_kind = 'generated_summary' AND EXISTS (SELECT 1 FROM conversation_invalid_summaries parent WHERE parent.id = built.record_id)
      OR built.record_kind = 'generated_research' AND ${reportSourceEdited('generated_research', 'built.record_id')}
      OR built.record_kind = 'generated_conversation' AND ${reportSourceEdited('generated_conversation', 'built.record_id', true)})))`;
}

/** The bookmarked originals in `items` that stay on display only: a Visit
 * Questions report closed by an edited or deleted source, and a report whose
 * saved run outlived a deleted record, memory or AI result, rests on closed
 * research, was closed by an earlier build or has inputs that cannot be
 * verified. They open from their saved links, but must not be attached to a
 * new question. */
export async function bookmarksKeptForDisplayOnly(
  sql: SqlExecutor,
  items: readonly Readonly<{ kind: string; id: string }>[],
): Promise<ReadonlySet<string>> {
  // Without the receipt table nothing was ever kept past its source.
  const { rows: tables } = await sql.execute(
    "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?",
    [table],
  );
  if (!items.length || !tables.length) return new Set();
  const older = await olderRunKeptForDisplayOnly(sql);
  const resultClosed = await citedResultClosed(sql);
  // A bookmarked answer names its saved run only inside its own body. The
  // leading SELECT keeps this a read for the protected read epoch.
  const { rows } = await sql.execute(
    `SELECT pin.id FROM (SELECT item.kind, item.id,
        CASE WHEN json_valid(a.result_json) THEN coalesce(json_extract(a.result_json, '$.dailyReport.runId'), json_extract(a.result_json, '$.healthSummary.summaryId')) END AS run
      FROM (SELECT json_extract(value, '$.kind') AS kind, json_extract(value, '$.id') AS id FROM json_each(?)) item
      LEFT JOIN conversation_artifacts a ON a.id = item.id) pin
     WHERE (pin.kind = 'visit_questions' AND ${reportSourceEdited('generated_conversation', 'pin.id', true)})
       OR ${summaryOutlivedRecord('coalesce(pin.run, pin.id)')}
       OR ${older('coalesce(pin.run, pin.id)')}
       OR ${overEarlierQuestions('generated_summary', 'coalesce(pin.run, pin.id)')}
       OR EXISTS (SELECT 1 FROM symptom_summary_sources built WHERE built.summary_id = coalesce(pin.run, pin.id)
         AND (${resultClosed} OR built.record_kind = 'generated_research' AND ${reportSourceEdited('generated_research', 'built.record_id')}))`,
    [JSON.stringify(items.map(({ kind, id }) => ({ kind, id })))],
  );
  return new Set(rows.map(row => String(row.id)));
}

/** Trigger statement: record receipts for the `id` column of `select`. The
 * triggers on one receipt may add a later one of the same `select`. An enclosing
 * UPSERT overrides OR IGNORE, but not the conflict clause of the row itself. */
export const recordReportSourceEdits = (
  kind: SavedReportKind,
  select: string,
  closed = true,
) => `INSERT INTO ${table} (report_kind, report_id, closed)
      SELECT DISTINCT '${kind}', candidate.id, ${Number(closed)} FROM (${select}) candidate
      WHERE NOT EXISTS (SELECT 1 FROM ${table} known WHERE known.report_kind = '${kind}'
        AND known.report_id = candidate.id AND known.closed = ${Number(closed)})${
          kind === 'generated_summary'
            ? `
        AND NOT EXISTS (SELECT 1 FROM conversation_invalid_summaries unknown WHERE unknown.id = candidate.id)`
            : ''
        }
      ON CONFLICT (report_kind, report_id, closed) DO NOTHING;`;

/** Install with either catalog. A receipt belongs to one exact row: deleting,
 * rewriting or replacing the report retires it before anything reads it. The
 * deletion of some questions leaves the rest of the row, and its receipt. */
export async function setupSavedReportSourceEdits(tx: SqlExecutor) {
  await ensureSavedReportSourceEdits(tx);
  const { rows } = await tx.execute(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('symptom_summary_runs', 'conversation_artifacts', 'research_artifacts')",
  );
  const present = new Set(rows.map(row => row.name));
  for (const [owner, kind, name, changed, prefix] of [
    [
      'symptom_summary_runs',
      'generated_summary',
      'summary',
      'OLD.created_at IS NOT NEW.created_at OR OLD.model_name IS NOT NEW.model_name OR OLD.result_json IS NOT NEW.result_json',
      '',
    ],
    [
      'conversation_artifacts',
      'generated_conversation',
      'conversation',
      `(OLD.session_id IS NOT NEW.session_id OR OLD.created_at IS NOT NEW.created_at OR OLD.result_json IS NOT NEW.result_json) AND NOT ${visitQuestionsTakenOut}`,
      '',
    ],
    [
      'research_artifacts',
      'generated_research',
      'research',
      'OLD.snapshot_json IS NOT NEW.snapshot_json',
      // Citations name a research row by this prefix and its integer ID.
      "'research-' || ",
    ],
  ] as const) {
    if (!present.has(owner)) continue;
    for (const [event, ids, when] of [
      ['INSERT', `${prefix}NEW.id`, ''],
      ['DELETE', `${prefix}OLD.id`, ''],
      [
        'UPDATE',
        `${prefix}OLD.id, ${prefix}NEW.id`,
        `WHEN OLD.id IS NOT NEW.id OR ${changed}`,
      ],
    ] as const)
      await replaceTriggerDefinition(
        tx,
        `CREATE TRIGGER saved_report_edits_${name}_${event.toLowerCase()} AFTER ${event} ON ${owner} ${when} BEGIN
        DELETE FROM ${table} WHERE report_kind = '${kind}' AND report_id IN (${ids}); END`,
      );
  }
  // An earlier build closed a Daily run for display by rewriting its marker.
  await retireTriggerDefinitions(tx, ['saved_report_edits_retired']);
  await openOlderReportClosures(tx, table);
}
