import { STORAGE_TABLES, type SqlExecutor } from '@orot/storage';
import { removeOrphanSummaries } from './summaryOrphanMaintenance';
import { setupLegacySummaryPeriodQuarantine } from './legacySummaryPeriodQuarantine';
import { setupSummaryPeriods } from './symptomSummaryPeriods';
import { memoryContentChangedPredicate } from './memoryContentChange';
import { setupSummaryParentMutationGuards } from './summaryParentMutationGuards';
import { setupResearchArtifactGuards } from './researchArtifactGuards';
import { setupResearchInputGuards } from './researchInputGuards';
import { completeSummaryDeletion } from './summaryDeletionPolicy';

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
  // Keep only a content-free tombstone when a source deletion removes the active report.
  await tx.execute(
    'CREATE TRIGGER IF NOT EXISTS daily_report_run_deleted AFTER DELETE ON symptom_summary_runs BEGIN UPDATE daily_report_heads SET active_run_id = NULL, deleted = 1 WHERE active_run_id = OLD.id; END',
  );
  await tx.execute(
    'DELETE FROM symptom_summary_sources WHERE NOT EXISTS (SELECT 1 FROM symptom_summary_runs WHERE id = summary_id)',
  );
  await setupSummaryPeriods(tx);
  // Delete derived health text when a cited row is deleted, including direct repository deletion.
  for (const [kind, { table }] of Object.entries(STORAGE_TABLES)) {
    await tx.execute(`DROP TRIGGER IF EXISTS summary_source_deleted_${kind}`);
    await tx.execute(
      `CREATE TRIGGER summary_source_deleted_${kind} AFTER DELETE ON ${table} BEGIN DELETE FROM symptom_summary_runs WHERE ${completeSummaryDeletion} AND id IN (SELECT summary_id FROM symptom_summary_sources WHERE record_kind = '${kind}' AND record_id = OLD.id); END`,
    );
  }
  // Manual history is outside STORAGE_TABLES but carries the same deletion boundary.
  await tx.execute('DROP TRIGGER IF EXISTS summary_manual_history_deleted');
  await tx.execute(
    `CREATE TRIGGER summary_manual_history_deleted AFTER DELETE ON manual_history_entries BEGIN DELETE FROM symptom_summary_runs WHERE ${completeSummaryDeletion} AND id IN (SELECT summary_id FROM symptom_summary_sources WHERE record_kind = 'manual_history' AND record_id = OLD.id); END`,
  );
  // Memory may be opened after history. Install its deletion guard before either can write.
  await tx.execute(
    'CREATE TABLE IF NOT EXISTS agent_memory_records (id TEXT PRIMARY KEY NOT NULL, record_json TEXT NOT NULL)',
  );
  await setupSummaryParentMutationGuards(tx);
  await setupResearchArtifactGuards(tx);
  await setupResearchInputGuards(tx);
  await tx.execute('DROP TRIGGER IF EXISTS summary_memory_deleted');
  await tx.execute(
    `CREATE TRIGGER summary_memory_deleted AFTER DELETE ON agent_memory_records BEGIN DELETE FROM symptom_summary_runs WHERE ${completeSummaryDeletion} AND id IN (SELECT summary_id FROM symptom_summary_sources WHERE record_kind = 'reviewed_memory' AND record_id = OLD.id); END`,
  );
  await tx.execute('DROP TRIGGER IF EXISTS summary_memory_changed');
  await tx.execute(`CREATE TRIGGER summary_memory_changed AFTER UPDATE ON agent_memory_records
    WHEN ${memoryContentChangedPredicate()} BEGIN
    DELETE FROM symptom_summary_runs WHERE ${completeSummaryDeletion} AND id IN (SELECT summary_id FROM symptom_summary_sources WHERE record_kind = 'reviewed_memory' AND record_id = OLD.id); END`);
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
  await removeOrphanSummaries(tx, sourceTables);
  await setupLegacySummaryPeriodQuarantine(tx);
}
