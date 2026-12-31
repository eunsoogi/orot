import { STORAGE_TABLES } from '@orot/storage';
import { memoryErasureGuard } from './memoryContentChange';
import { onlyMarkingMemory } from './reviewedMemoryDeletion';

export const operationJournalTableSql = `CREATE TABLE IF NOT EXISTS conversation_operation_journal (
      request_id TEXT NOT NULL, run_id TEXT NOT NULL, operation_id TEXT NOT NULL,
      input TEXT, refs TEXT, status TEXT NOT NULL, revision INTEGER NOT NULL,
      claim TEXT, result TEXT, purpose TEXT, PRIMARY KEY(request_id, run_id, operation_id))`;

export const journalEpochTableSql =
  'CREATE TABLE IF NOT EXISTS conversation_journal_epoch (id INTEGER PRIMARY KEY, value INTEGER NOT NULL)';

export const journalRequestRemovedSql = (
  table: string,
  key: string,
) => `CREATE TRIGGER IF NOT EXISTS journal_${table}_removed
      AFTER DELETE ON ${table} BEGIN DELETE FROM conversation_operation_journal
      WHERE request_id = OLD.${key}; END`;

/** The guard of a trigger that ends work in progress. Deleting a memory whose
 * row stays closes the summaries that cite it. That is no change of a source:
 * eraseRetiredMemoryRecovery ends exactly the work that read the memory. */
export const journalSourceGuard = (table: string, event: string) =>
  table === 'conversation_invalid_summaries' && event === 'INSERT'
    ? `WHEN NOT ${onlyMarkingMemory} `
    : memoryErasureGuard(table, event);

export const journalSourceInvalidationSql = (
  table: string,
  event: string,
  trigger: string,
) => `CREATE TRIGGER IF NOT EXISTS ${trigger}
        AFTER ${event} ON ${table} ${journalSourceGuard(table, event)}BEGIN
        UPDATE conversation_journal_epoch SET value = value + 1 WHERE id = 1;
        UPDATE conversation_operation_journal
        SET status = 'invalidated', input = NULL, refs = NULL, result = NULL, claim = NULL; END`;

export const steeringRequestCompletedSql = `CREATE TRIGGER IF NOT EXISTS steering_request_completed
      AFTER UPDATE OF status ON conversation_requests WHEN NEW.status = 'completed' BEGIN
      UPDATE conversation_steering SET status = 'not_applied'
      WHERE request_id = NEW.id AND status NOT IN ('applied', 'delivery_pending'); END`;

export const steeringTableSql = `CREATE TABLE IF NOT EXISTS conversation_steering (
      request_id TEXT NOT NULL, run_id TEXT NOT NULL, id TEXT NOT NULL,
      sequence INTEGER NOT NULL, text TEXT NOT NULL, status TEXT NOT NULL,
      PRIMARY KEY (request_id, run_id, id), UNIQUE(request_id, run_id, sequence))`;

export const steeringBindingsSql = `CREATE TABLE IF NOT EXISTS conversation_steering_bindings (
      request_id TEXT NOT NULL, run_id TEXT NOT NULL, operation_id TEXT NOT NULL,
      base TEXT NOT NULL, payload TEXT NOT NULL, through_sequence INTEGER NOT NULL,
      PRIMARY KEY(request_id, run_id, operation_id))`;

export const liveSteeringTableSql = `CREATE TABLE IF NOT EXISTS conversation_live_steering (
      request_id TEXT NOT NULL, run_id TEXT NOT NULL, id TEXT NOT NULL,
      operation_id TEXT NOT NULL, status TEXT NOT NULL,
      PRIMARY KEY(request_id, run_id, id))`;

export const steeringReceiptTimesSql = `CREATE TABLE IF NOT EXISTS conversation_steering_receipt_times (
      request_id TEXT NOT NULL, run_id TEXT NOT NULL, id TEXT NOT NULL,
      submitted_at TEXT, sent_at TEXT, read_at TEXT, PRIMARY KEY(request_id, run_id, id))`;

export const steeringReceiptRemovedSql = `CREATE TRIGGER IF NOT EXISTS steering_receipt_times_removed
      AFTER DELETE ON conversation_steering BEGIN
      DELETE FROM conversation_steering_receipt_times
      WHERE request_id=OLD.request_id AND run_id=OLD.run_id AND id=OLD.id; END`;

export const liveSteeringRemovedSql = `CREATE TRIGGER IF NOT EXISTS live_steering_removed
      AFTER DELETE ON conversation_steering BEGIN
      DELETE FROM conversation_live_steering WHERE request_id=OLD.request_id AND run_id=OLD.run_id AND id=OLD.id; END`;

export const steeringRequestRemovedSql = (
  table: string,
  key: string,
) => `CREATE TRIGGER IF NOT EXISTS steering_${table}_removed
      AFTER DELETE ON ${table} BEGIN
      DELETE FROM conversation_steering WHERE request_id = OLD.${key};
      DELETE FROM conversation_steering_bindings WHERE request_id = OLD.${key}; END`;

export const steeringEpochChangedSql = `CREATE TRIGGER IF NOT EXISTS steering_epoch_changed
      AFTER UPDATE ON conversation_journal_epoch BEGIN
      DELETE FROM conversation_steering; DELETE FROM conversation_steering_bindings; END`;

export const workflowResumeTableSql = `CREATE TABLE IF NOT EXISTS conversation_workflow_resumes (
    request_id TEXT PRIMARY KEY NOT NULL, manifest TEXT NOT NULL,
    checkpoint_id TEXT, boundary TEXT, attempt INTEGER NOT NULL DEFAULT 0,
    claimed INTEGER NOT NULL DEFAULT 0)`;

export const workflowResumeRemovedSql = `CREATE TRIGGER IF NOT EXISTS conversation_resume_request_removed
    AFTER DELETE ON conversation_requests BEGIN
    DELETE FROM conversation_workflow_resumes WHERE request_id = OLD.id; END`;

export const workflowResumeStoppedSql = `CREATE TRIGGER IF NOT EXISTS conversation_resume_request_stopped
    AFTER UPDATE OF interruption_reason ON conversation_requests
    WHEN NEW.interruption_reason = 'user-stopped' BEGIN
    DELETE FROM conversation_workflow_resumes WHERE request_id = NEW.id; END`;

export const workflowResumeCancelledSql = `CREATE TRIGGER IF NOT EXISTS conversation_resume_request_cancelled
    AFTER UPDATE OF status ON conversation_requests WHEN NEW.status = 'cancelled' BEGIN
    DELETE FROM conversation_workflow_resumes WHERE request_id = NEW.id; END`;

export const fixedWorkflowDefinitions = [
  operationJournalTableSql,
  journalEpochTableSql,
  journalRequestRemovedSql('conversation_requests', 'id'),
  journalRequestRemovedSql('conversation_workflow_resumes', 'request_id'),
  steeringRequestCompletedSql,
  steeringTableSql,
  steeringBindingsSql,
  liveSteeringTableSql,
  steeringReceiptTimesSql,
  steeringReceiptRemovedSql,
  liveSteeringRemovedSql,
  steeringRequestRemovedSql('conversation_requests', 'id'),
  steeringRequestRemovedSql('conversation_workflow_resumes', 'request_id'),
  steeringEpochChangedSql,
  workflowResumeTableSql,
  workflowResumeRemovedSql,
  workflowResumeStoppedSql,
  workflowResumeCancelledSql,
];

export const journalSourceTables = new Set([
  ...Object.values(STORAGE_TABLES).map(value => value.table),
  'agent_memory_records',
  'manual_history_entries',
  'symptom_summary_runs',
  'conversation_artifacts',
  'research_artifacts',
  'transcript_artifact_staleness',
  'research_artifact_invalid',
  'conversation_invalid_parents',
  'conversation_invalid_summaries',
  'source_deletion_tombstones',
  'agent_memory_removed_sources',
]);

export const journalSourceEvents = (table: string) =>
  table.includes('removed') ||
  table.includes('tombstones') ||
  table.includes('staleness') ||
  table.includes('invalid')
    ? ['INSERT', 'UPDATE', 'DELETE']
    : ['UPDATE', 'DELETE'];

/** Exact source-erasure trigger also audited by the scoped native witness. */
export const coldResumeEpochChangedSql = `CREATE TRIGGER IF NOT EXISTS cold_resume_epoch_changed
    AFTER UPDATE OF value ON conversation_journal_epoch BEGIN
    DELETE FROM conversation_cold_resumes; END`;

/** Exact source-erasure trigger also audited by the scoped native witness. */
export const actionRecoveryEpochChangedSql = `CREATE TRIGGER IF NOT EXISTS action_recovery_epoch_changed
    AFTER UPDATE OF value ON conversation_journal_epoch BEGIN
    DELETE FROM conversation_action_recovery; END`;
