import type { SqlExecutor } from '@orot/storage';
import { closeSummaryStatements } from './conversationSourceWithdrawals';
import { keptVisitRecordSummaries } from './savedReportSourceEdits';
import { completeSummaries } from './summaryDeletionPolicy';

/** Audit every setup, without re-preparing all deletion cascades per source kind.
 * It covers rows that went while the deletion guards were not installed, so it
 * applies the guards' rule: a missing record or reviewed memory keeps the saved
 * text closed to new use. Kinds and table names come only from the store's
 * fixed schema map.
 * This batches SQL work, never caches source validity or skips legacy policy audits. */
export async function settleOrphanSummaries(
  tx: SqlExecutor,
  sourceTables: Readonly<Record<string, string>>,
) {
  // A result that is already closed is skipped, so later openings write nothing.
  const orphans = Object.entries(sourceTables)
    .map(
      ([kind, table]) =>
        `SELECT s.summary_id FROM symptom_summary_sources s WHERE s.record_kind = '${kind}' AND NOT EXISTS (SELECT 1 FROM ${table} source WHERE source.id = s.record_id)`,
    )
    .concat(
      keptVisitRecordSummaries(
        'built.record_id IN (SELECT source_id FROM source_deletion_tombstones)',
      ),
    )
    .join(' UNION ');
  for (const statement of closeSummaryStatements(completeSummaries(orphans)))
    await tx.execute(statement);
}
