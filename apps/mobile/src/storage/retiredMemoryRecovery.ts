import type { SqlExecutor } from '@orot/storage';
import { exactMemoryMarker } from './agentMemoryDeletionMarkers';
import { replaceTriggerDefinition } from './triggerDefinition';

/** A stored value that does not parse holds no readable source ID. */
const json = (value: string) =>
  `CASE WHEN json_valid(${value}) THEN ${value} ELSE '{}' END`;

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
 * other rows are gone too is not listed: its sources are unknown. `step` limits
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
 * answer. This also covers an app that ended, because the next opening marks
 * its running requests as interrupted before any of them can continue. */
export async function setupRetiredMemoryRecovery(tx: SqlExecutor) {
  await replaceTriggerDefinition(
    tx,
    `CREATE TRIGGER conversation_deleted_memory_recovery AFTER UPDATE OF status ON conversation_requests
    WHEN OLD.status = 'active' AND NEW.status IS NOT 'active' AND (
      EXISTS (SELECT 1 FROM typed_deletion_markers WHERE ${waitingFor('NEW.id')})
      OR EXISTS (SELECT 1 FROM typed_deletion_markers JOIN (${readings(ownSteps)}) reading ON reading.memory_id = source_id
        WHERE ${exactMemoryMarker} AND reading.request_id = NEW.id)) BEGIN
    ${eraseRecovery('= NEW.id').join(';\n    ')};
    DELETE FROM typed_deletion_markers WHERE ${waitingFor('NEW.id')}; END`,
  );
}

/** Erase the recovery data of the requests that read a memory which the person
 * deleted, in the transaction that erases the memory. The recovery epoch stays:
 * advancing it would also discard the recovery data of every other request. */
export async function eraseRetiredMemoryRecovery(
  tx: SqlExecutor,
  memoryId: string,
) {
  // The app creates all of these at startup. Without them nothing was journaled.
  const present = await tx.execute(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN (SELECT value FROM json_each(?))",
    [JSON.stringify(tables)],
  );
  if (present.rows.length !== tables.length) return;
  const { rows } = await tx.execute(
    `SELECT DISTINCT reading.request_id AS id, request.status FROM (${readings()}) reading
      LEFT JOIN conversation_requests request ON request.id = reading.request_id
      WHERE reading.memory_id = ?`,
    [memoryId],
  );
  const running = rows.filter(row => row.status === 'active');
  const stopped = rows.filter(row => row.status !== 'active');
  for (const { id } of running)
    await tx.execute(
      `INSERT OR IGNORE INTO typed_deletion_markers (marker_table, source_id, kind)
        VALUES ('${waiting}', ?, 'conversation_request')`,
      [String(id)],
    );
  if (!stopped.length) return;
  const ids = JSON.stringify(stopped.map(row => String(row.id)));
  for (const sql of eraseRecovery('IN (SELECT value FROM json_each(?))'))
    await tx.execute(sql, [ids]);
}
