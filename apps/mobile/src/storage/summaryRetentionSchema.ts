import { replaceTriggerDefinition } from './triggerDefinition';
import { STORAGE_TABLES, type SqlExecutor } from '@orot/storage';
import { settleOrphanSummaries } from './summaryOrphanMaintenance';
import { setupLegacySummaryPeriodQuarantine } from './legacySummaryPeriodQuarantine';
import { setupSummaryPeriods } from './symptomSummaryPeriods';
import { setupSummaryParentMutationGuards } from './summaryParentMutationGuards';
import { setupDailyReportHistoricalBodies } from './dailyReportHistoricalBody';
import { setupResearchArtifactGuards } from './researchArtifactGuards';
import { setupResearchInputGuards } from './researchInputGuards';
import {
  completeSummaries,
  completeSummaryDeletion,
} from './summaryDeletionPolicy';
import { markEditedSummaries } from './conversationSourceWithdrawals';
import { keptVisitRecordSummaries } from './savedReportSourceEdits';
import {
  memoryRemovedWithSource,
  setupMemoryRemovedWithSource,
} from './memoryRemovedWithSource';

/** Install Summary's owned dependency guards within the caller's transaction. */
export async function setupSummaryRetentionSchema(tx: SqlExecutor) {
  await tx.execute(
    'CREATE TABLE IF NOT EXISTS symptom_summary_runs (id TEXT PRIMARY KEY NOT NULL, created_at TEXT NOT NULL, model_name TEXT NOT NULL, result_json TEXT NOT NULL)',
  );
  await tx.execute(
    'CREATE INDEX IF NOT EXISTS symptom_summary_order ON symptom_summary_runs (created_at DESC, id DESC)',
  );
  await tx.execute(
    'CREATE TABLE IF NOT EXISTS symptom_summary_sources (summary_id TEXT NOT NULL REFERENCES symptom_summary_runs(id) ON DELETE CASCADE, record_kind TEXT NOT NULL, record_id TEXT NOT NULL, PRIMARY KEY(summary_id, record_kind, record_id))',
  );
  // Generated summary ancestry can include conversations before that catalog opens.
  await tx.execute(
    'CREATE TABLE IF NOT EXISTS conversation_artifact_sources (artifact_id TEXT NOT NULL, record_kind TEXT NOT NULL, record_id TEXT NOT NULL, PRIMARY KEY (artifact_id, record_kind, record_id))',
  );
  await tx.execute(
    'CREATE INDEX IF NOT EXISTS symptom_summary_source_identity ON symptom_summary_sources (record_kind, record_id)',
  );
  // SQLCipher connections may disable foreign keys; dependency rows are only a projection.
  await tx.execute(
    'CREATE TRIGGER IF NOT EXISTS summary_source_run_deleted AFTER DELETE ON symptom_summary_runs BEGIN DELETE FROM symptom_summary_sources WHERE summary_id = OLD.id; END',
  );
  // Keep only a content-free tombstone when the active report is deleted.
  await tx.execute(
    'CREATE TRIGGER IF NOT EXISTS daily_report_run_deleted AFTER DELETE ON symptom_summary_runs BEGIN UPDATE daily_report_heads SET active_run_id = NULL, deleted = 1 WHERE active_run_id = OLD.id; END',
  );
  await tx.execute(
    'DELETE FROM symptom_summary_sources WHERE NOT EXISTS (SELECT 1 FROM symptom_summary_runs WHERE id = summary_id)',
  );
  await setupSummaryPeriods(tx);
  // Deleting a cited record, by the person or by Apple Health sync, keeps the
  // saved text for display and closes the result to new use, like an edit.
  // Manual history is outside STORAGE_TABLES but carries the same boundary.
  for (const [name, kind, table] of [
    ...Object.entries(STORAGE_TABLES).map(([record, records]) => [
      `summary_source_deleted_${record}`,
      record,
      records.table,
    ]),
    [
      'summary_manual_history_deleted',
      'manual_history',
      'manual_history_entries',
    ],
  ])
    await replaceTriggerDefinition(
      tx,
      `CREATE TRIGGER ${name} AFTER DELETE ON ${table} BEGIN
      ${markEditedSummaries(completeSummaries(`SELECT summary_id FROM symptom_summary_sources WHERE record_kind = '${kind}' AND record_id = OLD.id`))} END`,
    );
  // A visit question or answer stays when its source is deleted, so no row
  // deletion reports it. Its fence closes the summaries that cite it.
  await replaceTriggerDefinition(
    tx,
    `CREATE TRIGGER summary_visit_record_kept AFTER INSERT ON source_deletion_tombstones BEGIN
    ${markEditedSummaries(completeSummaries(keptVisitRecordSummaries('built.record_id = NEW.source_id')))} END`,
  );
  // Memory may be opened after history. Install its deletion guard before either can write.
  await tx.execute(
    'CREATE TABLE IF NOT EXISTS agent_memory_records (id TEXT PRIMARY KEY NOT NULL, record_json TEXT NOT NULL)',
  );
  await setupMemoryRemovedWithSource(tx);
  await setupSummaryParentMutationGuards(tx);
  await setupDailyReportHistoricalBodies(tx);
  await setupResearchArtifactGuards(tx);
  await setupResearchInputGuards(tx);
  const citing =
    "SELECT summary_id FROM symptom_summary_sources WHERE record_kind = 'reviewed_memory' AND record_id = OLD.id";
  await replaceTriggerDefinition(
    tx,
    `CREATE TRIGGER summary_memory_deleted AFTER DELETE ON agent_memory_records BEGIN
    ${markEditedSummaries(completeSummaries(`${citing} AND ${memoryRemovedWithSource('OLD.id')}`))}
    DELETE FROM symptom_summary_runs WHERE ${completeSummaryDeletion} AND id IN (${citing} AND NOT ${memoryRemovedWithSource('OLD.id')}); END`,
  );
  await replaceTriggerDefinition(
    tx,
    // A same-ID memory edit keeps the saved report; its marker closes it.
    `CREATE TRIGGER summary_memory_changed AFTER UPDATE ON agent_memory_records
    WHEN OLD.id IS NOT NEW.id BEGIN
    DELETE FROM symptom_summary_runs WHERE ${completeSummaryDeletion} AND id IN (SELECT summary_id FROM symptom_summary_sources WHERE record_kind = 'reviewed_memory' AND record_id = OLD.id); END`,
  );
  const sourceTables = {
    ...Object.fromEntries(
      Object.entries(STORAGE_TABLES).map(([kind, value]) => [
        kind,
        value.table,
      ]),
    ),
    manual_history: 'manual_history_entries',
    reviewed_memory: 'agent_memory_records',
  };
  await settleOrphanSummaries(tx, sourceTables);
  await setupLegacySummaryPeriodQuarantine(tx);
}
