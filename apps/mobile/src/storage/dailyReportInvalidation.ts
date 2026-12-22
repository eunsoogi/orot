import {
  recordReportSourceEdits,
  summaryOutlivedRecord,
} from './savedReportSourceEdits';
import type { ManualHistoryRepository, SqlExecutor } from '@orot/storage';
import { RetainedSourceInvalidError } from '../aiFeatures/integration/retainedSourceError';
import { assertRetainedRecordsCurrent } from './retainedRecordFreshness';
import type { DailyReportLineage } from './dailyReportStorageTypes';

/** Historical reads ignore unrelated writes but retain irreversible source-change fences. */
export async function dailyReportSourcesChanged(
  tx: SqlExecutor,
  invalid: boolean,
  lineage: DailyReportLineage[],
  history: ManualHistoryRepository,
) {
  if (invalid) return 'stale' as const;
  try {
    await assertRetainedRecordsCurrent(
      tx,
      lineage.map(item => ({
        kind: item.kind,
        id: item.localId,
        revision: item.revision,
      })),
      history,
    );
    return 'current' as const;
  } catch (error) {
    if (!(error instanceof RetainedSourceInvalidError)) throw error;
    return error.reason === 'deleted'
      ? ('deleted' as const)
      : ('stale' as const);
  }
}

/** Whether the saved run is kept only because a record it cites is gone. */
export async function dailyReportOutlivedRecord(
  tx: SqlExecutor,
  runId: string,
) {
  const { rows } = await tx.execute(
    `SELECT 1 WHERE ${summaryOutlivedRecord('?1')}`,
    [runId],
  );
  return rows.length > 0;
}

/** Preserve the distinction between a superseded run and a removed run on retry. */
export async function invalidDailyReportStatus(tx: SqlExecutor, runId: string) {
  const retained = await tx.execute(
    'SELECT id FROM symptom_summary_runs WHERE id = ?',
    [runId],
  );
  return retained.rows.length ? ('stale' as const) : ('deleted' as const);
}

export type DailyReportCalendarCheckStatus =
  'ready' | 'withdrawn' | 'unavailable' | 'invalid';

/** Single invalidation rule shared by post-commit checks and strict lookups:
 * only a proven Calendar range change invalidates a saved report. Withdrawn
 * access keeps it as saved, and cancelled or unavailable checks fail closed
 * without writing an invalidation marker. */
export function dailyReportCalendarInvalidated(
  status: DailyReportCalendarCheckStatus,
): boolean {
  return status === 'invalid';
}

/** The first branch makes the ancestry marker if needed. The second always
 * updates that exact marker once, even on first invalidation, to atomically
 * retire its historical receipt and any predecessor bound to it. Regular
 * supersession only inserts the marker and never takes this retirement path. */
export async function retireDailyReportRun(tx: SqlExecutor, runId: string) {
  await tx.execute(
    `INSERT INTO conversation_invalid_summaries (id)
     SELECT ? WHERE NOT EXISTS (SELECT 1 FROM conversation_invalid_summaries WHERE id=?)
     UNION ALL SELECT ?
     ON CONFLICT(id) DO UPDATE SET id=excluded.id`,
    [runId, runId, runId],
  );
}

/** Generic freshness or succession fences live reuse and descendants. It is
 * not proof of an explicit display withdrawal, so it first records that the
 * exact saved text stays readable. */
export async function invalidateDailyReportRun(tx: SqlExecutor, runId: string) {
  await tx.execute(
    recordReportSourceEdits('generated_summary', 'SELECT ? AS id'),
    [runId],
  );
  await tx.execute(
    'INSERT INTO conversation_invalid_summaries (id) SELECT ? WHERE NOT EXISTS (SELECT 1 FROM conversation_invalid_summaries WHERE id = ?)',
    [runId, runId],
  );
}
