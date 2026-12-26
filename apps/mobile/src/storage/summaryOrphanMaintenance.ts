import type { SqlExecutor } from '@orot/storage';
import { closeSummaryStatements } from './conversationSourceWithdrawals';
import { keptVisitRecordSummaries } from './savedReportSourceEdits';
import {
  completeSummaries,
  completeSummaryDeletion,
} from './summaryDeletionPolicy';

const outlivedVisitRecord =
  'built.record_id IN (SELECT source_id FROM source_deletion_tombstones)';

/** Whether a summary that is still open cites a record that is gone. This is
 * the same rule as the repair below, as a read that compiles no trigger. Both
 * repair writes skip a summary that is closed already. */
async function hasOpenOrphan(
  tx: SqlExecutor,
  sourceTables: Readonly<Record<string, string>>,
) {
  const gone = Object.entries(sourceTables)
    .map(
      ([kind, table]) =>
        `WHEN '${kind}' THEN NOT EXISTS (SELECT 1 FROM ${table} source WHERE source.id = built.record_id)`,
    )
    .join(' ');
  const { rows } = await tx.execute(
    `SELECT 1 FROM symptom_summary_runs open
      WHERE NOT EXISTS (SELECT 1 FROM conversation_invalid_summaries known WHERE known.id = open.id)
        AND ${completeSummaryDeletion}
        AND EXISTS (SELECT 1 FROM symptom_summary_sources built WHERE built.summary_id = open.id
          AND (CASE built.record_kind ${gone} ELSE 0 END
            OR built.record_kind IN ('visit_question', 'visit_question_record') AND ${outlivedVisitRecord}))
      LIMIT 1`,
  );
  return rows.length > 0;
}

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
  // Only compiling the two writes costs as much as hundreds of reads, because
  // SQLite compiles every trigger they can reach. So most openings only read.
  if (!(await hasOpenOrphan(tx, sourceTables))) return;
  // A result that is already closed is skipped, so later openings write nothing.
  const orphans = Object.entries(sourceTables)
    .map(
      ([kind, table]) =>
        `SELECT s.summary_id FROM symptom_summary_sources s WHERE s.record_kind = '${kind}' AND NOT EXISTS (SELECT 1 FROM ${table} source WHERE source.id = s.record_id)`,
    )
    .concat(keptVisitRecordSummaries(outlivedVisitRecord))
    .join(' UNION ');
  for (const statement of closeSummaryStatements(completeSummaries(orphans)))
    await tx.execute(statement);
}
