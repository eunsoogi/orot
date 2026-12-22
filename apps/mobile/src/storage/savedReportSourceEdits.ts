import type { SqlExecutor } from '@orot/storage';
import { replaceTriggerDefinition } from './triggerDefinition';

type SavedReportKind =
  'generated_summary' | 'generated_conversation' | 'generated_research';

const table = 'saved_report_source_edits';

/** Positive receipts: this exact retained report is only out of date. Its
 * source was edited in place, or a newer Daily Summary replaced it as the
 * active one, while its own row stayed. An invalid-summary marker alone cannot
 * say this, because deletion and rewriting leave the same marker, so a marker
 * without a receipt keeps every earlier rule and older markers never gain one.
 *
 * A receipt only keeps the saved text on display. `closed` rows stay out of
 * every model, tool and reuse read, as when an edit still removed the report.
 * An open row (a chat answer that carries a saved report) is only left out of
 * prior dialogue, the rule for any answer whose cited source changed. */
export const SAVED_REPORT_SOURCE_EDITS = table;

export async function ensureSavedReportSourceEdits(tx: SqlExecutor) {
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

/** SQL condition: summary `id` was built on another AI result or a memory that
 * was edited or replaced. Such a summary used to be deleted, so it stays out
 * of every catalog that a tool can search or read. */
export const summaryKeptForDisplayOnly = (id: string) =>
  `(${reportSourceEdited('generated_summary', id)} AND EXISTS (
    SELECT 1 FROM symptom_summary_sources built WHERE built.summary_id = ${id} AND (
      built.record_kind = 'reviewed_memory'
      OR built.record_kind = 'generated_summary' AND EXISTS (SELECT 1 FROM conversation_invalid_summaries parent WHERE parent.id = built.record_id)
      OR built.record_kind = 'generated_research' AND ${reportSourceEdited('generated_research', 'built.record_id')}
      OR built.record_kind = 'generated_conversation' AND ${reportSourceEdited('generated_conversation', 'built.record_id', true)})))`;

/** Trigger statement: record receipts for the `id` column of `select`. An
 * enclosing UPSERT overrides OR IGNORE, so existing rows are skipped by hand. */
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
        };`;

/** Install with either catalog. A receipt belongs to one exact row: deleting,
 * rewriting or replacing the report retires it before anything reads it. */
export async function setupSavedReportSourceEdits(tx: SqlExecutor) {
  await ensureSavedReportSourceEdits(tx);
  const { rows } = await tx.execute(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('symptom_summary_runs', 'conversation_artifacts', 'research_artifacts', 'conversation_invalid_summaries')",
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
      'OLD.session_id IS NOT NEW.session_id OR OLD.created_at IS NOT NEW.created_at OR OLD.result_json IS NOT NEW.result_json',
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
  // Explicit retirement of a Daily run rewrites its marker, which no edit does.
  if (present.has('conversation_invalid_summaries'))
    await replaceTriggerDefinition(
      tx,
      `CREATE TRIGGER saved_report_edits_retired AFTER UPDATE ON conversation_invalid_summaries BEGIN
      DELETE FROM ${table} WHERE report_kind = 'generated_summary' AND report_id IN (OLD.id, NEW.id); END`,
    );
}
