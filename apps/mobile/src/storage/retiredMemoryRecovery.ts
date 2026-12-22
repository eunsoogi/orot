import type { SqlDatabase, SqlExecutor } from '@orot/storage';
import { exactMemoryMarker } from './agentMemoryDeletionMarkers';
import {
  continuesFromSnapshot,
  mayContinueHere,
  readableJson as json,
} from './conversationRequestContinuation';
import { replaceTriggerDefinition } from './triggerDefinition';

/** The reviewed memories in the evidence that a private snapshot holds. Its
 * registry also lists search candidates that the request never received, so an
 * entry counts only when an evidence batch holds its alias. */
const snapshotReadings = (table: string, path: string) =>
  [`${path}.evidenceBatches`, `${path}.invocation.initialEvidence`].map(
    batches => `SELECT saved.request_id, json_extract(entry.value, '$.original.sourceId') AS memory_id
    FROM ${table} saved, json_each(${json('saved.payload')}, '${path}.registry.entries') entry
    WHERE json_extract(entry.value, '$.original.sourceKind') = 'reviewed_memory' AND EXISTS (
      SELECT 1 FROM json_tree(${json('saved.payload')}, '${batches}') item
      WHERE item.key = 'evidenceId' AND item.atom = json_extract(entry.value, '$.alias.evidenceId'))`,
  );

/** Which request read which memory, by every source ID that is stored. Journal
 * rows and steering bindings name their evidence only by alias. A request whose
 * other rows are gone too is not listed: only its state can decide. `step` limits
 * the tool steps, which are many; CROSS JOIN makes SQLite read them first. */
const readings = (step = '1') =>
  [
    `SELECT artifact_id AS request_id, record_id AS memory_id
    FROM conversation_artifact_sources WHERE record_kind = 'reviewed_memory'`,
    `SELECT step.message_id, used.record_id FROM conversation_tool_events step
    CROSS JOIN conversation_tool_dependencies used ON (step.session_id, step.run_id, step.call_id) = (used.session_id, used.run_id, used.call_id)
    WHERE used.record_kind = 'reviewed_memory' AND ${step}`,
    `SELECT preview.request_id, json_extract(record.value, '$.id')
    FROM conversation_request_previews preview, json_each(${json('preview.template_json')}, '$.sources') source,
      json_each(source.value, '$.records') record
    WHERE json_extract(record.value, '$.kind') = 'reviewed_memory'`,
    ...snapshotReadings('conversation_cold_resumes', '$.reconstruction'),
    ...snapshotReadings(
      'conversation_action_recovery',
      '$.reconstruction.reconstruction',
    ),
  ].join('\n    UNION ALL ');

const tables = [
  'conversation_requests',
  'conversation_artifact_sources',
  'conversation_tool_dependencies',
  'conversation_tool_events',
  'conversation_request_previews',
  'conversation_operation_journal',
  'conversation_steering_bindings',
  'conversation_cold_resumes',
  'conversation_action_recovery',
  'conversation_action_recovery_claims',
  'conversation_workflow_resumes',
  'daily_report_warm_checkpoints',
  'langgraph_checkpoints',
  'typed_deletion_markers',
];

/** What continues a request: full model inputs and results. The question, the
 * answer, its preview and what the person typed are not touched. The claims of
 * an action recovery go with it. */
const eraseRecovery = (requests: string) => [
  `UPDATE conversation_operation_journal
    SET status = 'invalidated', input = NULL, refs = NULL, result = NULL, claim = NULL
    WHERE request_id ${requests}`,
  ...[
    'conversation_steering_bindings',
    'conversation_cold_resumes',
    'conversation_action_recovery',
  ].map(table => `DELETE FROM ${table} WHERE request_id ${requests}`),
];

const waiting = 'recovery_of_deleted_memory';
const waitingFor = (id: string) =>
  `marker_table = '${waiting}' AND kind = 'conversation_request' AND source_id = ${id}`;

const ownSteps =
  '(step.session_id, step.message_id) = (NEW.session_id, NEW.id)';

/** A running request keeps its rows until it stops: erasing them would cut the
 * answer. A waiting request that stops for good is emptied whatever it read. An
 * app that ended is covered too, because the next opening marks its running
 * requests as interrupted before any of them can continue. */
export async function setupRetiredMemoryRecovery(tx: SqlExecutor) {
  await replaceTriggerDefinition(
    tx,
    `CREATE TRIGGER conversation_deleted_memory_recovery AFTER UPDATE OF status ON conversation_requests
    WHEN OLD.status = 'active' AND NEW.status IS NOT 'active' AND (
      EXISTS (SELECT 1 FROM typed_deletion_markers WHERE ${waitingFor('NEW.id')}
        AND (NEW.status IS NOT 'interrupted' OR NOT (${continuesFromSnapshot('NEW.id')}
          OR (NEW.interruption_reason IS NOT 'process-interrupted' AND ${mayContinueHere('NEW.id')}))))
      OR EXISTS (SELECT 1 FROM typed_deletion_markers JOIN (${readings(ownSteps)}) reading ON reading.memory_id = source_id
        WHERE ${exactMemoryMarker} AND reading.request_id = NEW.id)) BEGIN
    ${eraseRecovery('= NEW.id').join(';\n    ')};
    DELETE FROM typed_deletion_markers WHERE ${waitingFor('NEW.id')}; END`,
  );
}

/** Every request that read the memory or still holds model input, and whether
 * it must keep that for now. */
const requestsWithInput = `SELECT held.id, request.status, MAX(held.read) AS read,
    request.status IS 'interrupted' AND ${continuesFromSnapshot('held.id')} AS continues,
    request.status IS 'interrupted' AND ${mayContinueHere('held.id')} AS here
  FROM (SELECT request_id AS id, 1 AS read FROM (${readings()}) WHERE memory_id = ?
    UNION ALL SELECT request_id, 0 FROM conversation_operation_journal WHERE input IS NOT NULL OR result IS NOT NULL
    UNION ALL SELECT request_id, 0 FROM conversation_steering_bindings) held
  LEFT JOIN conversation_requests request ON request.id = held.id
  GROUP BY held.id`;

async function eraseRequests(tx: SqlExecutor, requests: readonly string[]) {
  if (!requests.length) return;
  const ids = JSON.stringify(requests);
  for (const sql of eraseRecovery('IN (SELECT value FROM json_each(?))'))
    await tx.execute(sql, [ids]);
}

/** Erase the recovery data that can hold a memory which the person deleted, in
 * the transaction that erases the memory: that of every request that read it,
 * and of every finished request, whose data nothing reads again. A request that
 * can still continue names its evidence, so it stays unless it read the memory.
 * The recovery epoch stays: advancing it would also discard the recovery data
 * of every other request. `starting` says that no earlier process still runs. */
export async function eraseRetiredMemoryRecovery(
  tx: SqlExecutor,
  memoryId: string,
  starting = false,
) {
  // The app creates all of these at startup. Without them nothing was journaled.
  const present = await tx.execute(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN (SELECT value FROM json_each(?))",
    [JSON.stringify(tables)],
  );
  if (present.rows.length !== tables.length) return;
  const { rows } = await tx.execute(requestsWithInput, [memoryId]);
  const erased: string[] = [];
  for (const row of rows) {
    const id = String(row.id);
    if (row.status !== 'active' && row.read === 1) erased.push(id);
    else if (row.continues === 1) continue;
    else if (row.status === 'active' || (row.here === 1 && !starting))
      await tx.execute(
        `INSERT OR IGNORE INTO typed_deletion_markers (marker_table, source_id, kind)
          VALUES ('${waiting}', ?, 'conversation_request')`,
        [id],
      );
    else erased.push(id);
  }
  await eraseRequests(tx, erased);
}

/** Waiting requests that stopped, once no earlier process can continue them. */
const stoppedWaiting = `SELECT source_id AS id FROM typed_deletion_markers
  LEFT JOIN conversation_requests request ON request.id = source_id
  WHERE ${waitingFor('source_id')} AND request.status IS NOT 'active'
    AND NOT (request.status IS 'interrupted' AND ${continuesFromSnapshot('source_id')})`;

/** Empty them at startup. Without such a request this writes nothing. */
export async function eraseStoppedWaitingRequests(database: SqlDatabase) {
  if (!(await database.execute(stoppedWaiting)).rows.length) return;
  await database.transaction(async tx => {
    const { rows } = await tx.execute(stoppedWaiting);
    const ids = rows.map(row => String(row.id));
    await eraseRequests(tx, ids);
    for (const id of ids)
      await tx.execute(
        `DELETE FROM typed_deletion_markers WHERE ${waitingFor('?')}`,
        [id],
      );
  });
}
