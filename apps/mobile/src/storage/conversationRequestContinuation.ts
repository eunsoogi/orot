/** A stored value that does not parse holds nothing to compare. */
export const readableJson = (value: string) =>
  `CASE WHEN json_valid(${value}) THEN ${value} ELSE '{}' END`;

const saved = (path: string) =>
  `json_extract(${readableJson('saved.payload')}, '${path}')`;

/** SQL condition: a stopped request can continue also after the app ended.
 * Stored model input is read only for an active request, and only two owners
 * make a stopped one active again without the memory of the process that ran it:
 * a pause (createConversationColdResumeStorage) and a finished save
 * (readCommittedActionRecovery). Each needs its snapshot at the boundary that
 * the owner still names. The other checks of both can only refuse more. */
export const continuesFromSnapshot = (id: string) => `(EXISTS (
      SELECT 1 FROM conversation_cold_resumes saved
      JOIN conversation_workflow_resumes own ON own.request_id = saved.request_id
      WHERE saved.request_id = ${id} AND own.claimed = 0
        AND own.attempt = ${saved('$.attempt')} AND own.checkpoint_id = ${saved('$.checkpointId')})
    OR EXISTS (
      SELECT 1 FROM conversation_action_recovery saved
      JOIN conversation_workflow_resumes own ON own.request_id = saved.request_id
      WHERE saved.request_id = ${id} AND saved.status = 'committed'
        AND own.attempt = ${saved('$.attempt')} AND own.claimed = ${saved('$.claimed')}
        AND ${saved('$.checkpointId')} = (
          SELECT checkpoint_id FROM langgraph_checkpoints
          WHERE thread_id = json_extract(${readableJson('own.manifest')}, '$.threadId') AND checkpoint_ns = ''
          ORDER BY checkpoint_id DESC LIMIT 1)
        AND NOT EXISTS (SELECT 1 FROM conversation_action_recovery_claims taken WHERE taken.request_id = saved.request_id)
        AND NOT EXISTS (SELECT 1 FROM conversation_operation_journal call WHERE call.request_id = saved.request_id
          AND call.run_id = json_extract(${readableJson('own.manifest')}, '$.operationRunId')
          AND call.status IN ('pending', 'invalidated'))))`;

/** SQL condition: the process that ran a stopped request may still hold it, and
 * continue it without a snapshot. Never true once that process has ended. The
 * boundary names the memories that the request read only after the pause was
 * captured. Before that, and when they are unknown, the request can end with
 * the text of a deleted memory, so it does not count. */
export const mayContinueHere = (id: string) => `(EXISTS (
      SELECT 1 FROM conversation_workflow_resumes own
      WHERE own.request_id = ${id} AND own.claimed = 0
        AND json_type(${readableJson('own.boundary')}, '$.readMemories') = 'array')
    OR EXISTS (
      SELECT 1 FROM daily_report_warm_checkpoints warm
      WHERE warm.request_id = ${id} AND warm.phase IN ('armed', 'paused')))`;
