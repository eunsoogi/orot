import type { SqlExecutor } from '@orot/storage';
import { closeSummaryStatements } from './conversationSourceWithdrawals';
import { memoryRemovedWithSource } from './memoryRemovedWithSource';
import { keptVisitRecordSummaries } from './savedReportSourceEdits';
import {
  completeSummaries,
  completeSummaryDeletion,
} from './summaryDeletionPolicy';

/** Audit every setup, without re-preparing all deletion cascades per source kind.
 * It covers rows that went while the deletion guards were not installed, so it
 * applies the guards' rule: a missing record keeps the saved text closed to new
 * use, and so does a memory that went with its record. Any other missing
 * reviewed memory still removes it. Kinds and table names
 * come only from the store's fixed schema map.
 * This batches SQL work, never caches source validity or skips legacy policy audits. */
export async function settleOrphanSummaries(
  tx: SqlExecutor,
  sourceTables: Readonly<Record<string, string>>,
) {
  const { reviewed_memory: memories, ...records } = sourceTables;
  const missing = (kind: string, table: string) =>
    `SELECT s.summary_id FROM symptom_summary_sources s WHERE s.record_kind = '${kind}' AND NOT EXISTS (SELECT 1 FROM ${table} source WHERE source.id = s.record_id)`;
  if (memories)
    await tx.execute(
      `DELETE FROM symptom_summary_runs WHERE ${completeSummaryDeletion} AND id IN (${missing('reviewed_memory', memories)} AND NOT ${memoryRemovedWithSource('s.record_id')})`,
    );
  // A result that is already closed is skipped, so later openings write nothing.
  const orphans = Object.entries(records)
    .map(([kind, table]) => missing(kind, table))
    .concat(
      keptVisitRecordSummaries(
        'built.record_id IN (SELECT source_id FROM source_deletion_tombstones)',
      ),
    )
    .join(' UNION ');
  for (const statement of closeSummaryStatements(completeSummaries(orphans)))
    await tx.execute(statement);
}
