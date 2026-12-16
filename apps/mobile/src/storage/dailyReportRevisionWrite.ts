import type { SqlExecutor, SqlValue } from '@orot/storage';
import { hasDailyReportHistoricalDisplayProof } from './dailyReportHistoricalDisplayProof';
import { writeDailyReportInvalidation } from './dailyReportInvalidation';
import {
  recordDailyBodySupersession,
  recordDailyHistoricalBody,
} from './dailyReportHistoricalBody';
import type { validateDailyReportSave } from './dailyReportLineage';
import type { DailyReportSave } from './dailyReportStorageTypes';

/** Write one revision, reverse index and active pointer under the caller's transaction. */
export async function writeDailyReportRevision(
  tx: SqlExecutor,
  input: DailyReportSave,
  checked: NonNullable<ReturnType<typeof validateDailyReportSave>>,
  head: Record<string, SqlValue> | undefined,
  stored: string,
) {
  const revision = head ? Number(head.revision) + 1 : 1;
  await tx.execute(
    'INSERT INTO symptom_summary_runs (id, created_at, model_name, result_json) VALUES (?, ?, ?, ?)',
    [
      input.runId,
      checked.report.generatedAt,
      checked.context.provider.modelId,
      stored,
    ],
  );
  // Batch only the reverse index writes; every lineage row was checked
  // above and the retained JSON still carries the full ordered lineage.
  const batchSize = 128; // 384 binds, below SQLite's legacy 999 limit.
  for (let offset = 0; offset < input.lineage.length; offset += batchSize) {
    const batch = input.lineage.slice(offset, offset + batchSize);
    await tx.execute(
      'INSERT OR IGNORE INTO symptom_summary_sources (summary_id, record_kind, record_id) VALUES ' +
        batch.map(() => '(?, ?, ?)').join(', '),
      batch.flatMap(item => [input.runId, item.kind, item.localId]),
    );
  }
  await tx.execute(
    'INSERT INTO daily_report_revisions (identity_key, revision, run_id) VALUES (?, ?, ?)',
    [checked.context.identity.key, revision, input.runId],
  );
  await tx.execute(
    'INSERT INTO daily_report_heads (identity_key, active_run_id, revision, deleted) VALUES (?, ?, ?, 0) ON CONFLICT(identity_key) DO UPDATE SET active_run_id = excluded.active_run_id, revision = excluded.revision, deleted = 0',
    [checked.context.identity.key, input.runId, revision],
  );
  if (
    hasDailyReportHistoricalDisplayProof(input.historicalDisplayProof, {
      runId: input.runId,
      context: checked.context,
      report: checked.report,
    })
  )
    await recordDailyHistoricalBody({
      tx,
      runId: input.runId,
      revision,
      context: checked.context,
      lineage: input.lineage,
    });
  // Model reuse and downstream descendants still see the original tombstone.
  if (typeof head?.active_run_id === 'string') {
    const prior = head.active_run_id;
    await recordDailyBodySupersession(
      tx,
      prior,
      input.runId,
      checked.context.identity.key,
      revision - 1,
    );
    await writeDailyReportInvalidation(tx, prior);
  }
}
