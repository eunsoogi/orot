export const operationJournalTableSql = `CREATE TABLE IF NOT EXISTS conversation_operation_journal (
      request_id TEXT NOT NULL, run_id TEXT NOT NULL, operation_id TEXT NOT NULL,
      input TEXT, refs TEXT, status TEXT NOT NULL, revision INTEGER NOT NULL,
      claim TEXT, result TEXT, purpose TEXT, PRIMARY KEY(request_id, run_id, operation_id))`;

export const journalRequestRemovedSql = (
  table: string,
  key: string,
) => `CREATE TRIGGER IF NOT EXISTS journal_${table}_removed
      AFTER DELETE ON ${table} BEGIN DELETE FROM conversation_operation_journal
      WHERE request_id = OLD.${key}; END`;

/** Nothing reads the model inputs and results of a request that ended. They can
 * hold the text of any record, so they go with it. */
export const journalRequestFinishedSql = `CREATE TRIGGER IF NOT EXISTS journal_request_finished
      AFTER UPDATE OF status ON conversation_requests
      WHEN NEW.status NOT IN ('active', 'interrupted') BEGIN
      UPDATE conversation_operation_journal
      SET status = 'invalidated', input = NULL, refs = NULL, result = NULL, claim = NULL
      WHERE request_id = NEW.id; END`;

export const steeringRequestCompletedSql = `CREATE TRIGGER IF NOT EXISTS steering_request_completed
      AFTER UPDATE OF status ON conversation_requests WHEN NEW.status = 'completed' BEGIN
      UPDATE conversation_steering SET status = 'not_applied'
      WHERE request_id = NEW.id AND status NOT IN ('applied', 'delivery_pending'); END`;

/** What the person typed stays. The model input that it was bound to can hold the
 * text of any record, and nothing reads it once the request ended. */
export const steeringRequestFinishedSql = `CREATE TRIGGER IF NOT EXISTS steering_request_finished
      AFTER UPDATE OF status ON conversation_requests
      WHEN NEW.status NOT IN ('active', 'interrupted') BEGIN
      DELETE FROM conversation_steering_bindings WHERE request_id = NEW.id; END`;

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
  journalRequestRemovedSql('conversation_requests', 'id'),
  journalRequestRemovedSql('conversation_workflow_resumes', 'request_id'),
  journalRequestFinishedSql,
  steeringRequestCompletedSql,
  steeringRequestFinishedSql,
  steeringTableSql,
  steeringBindingsSql,
  liveSteeringTableSql,
  steeringReceiptTimesSql,
  steeringReceiptRemovedSql,
  liveSteeringRemovedSql,
  steeringRequestRemovedSql('conversation_requests', 'id'),
  steeringRequestRemovedSql('conversation_workflow_resumes', 'request_id'),
  workflowResumeTableSql,
  workflowResumeRemovedSql,
  workflowResumeStoppedSql,
  workflowResumeCancelledSql,
];
