import type { SqlExecutor } from '@orot/storage';
import type { ConversationContinuationIdentity } from './conversationWorkflowContinuationIdentity';

/** Exact current visible request/session/run, checked inside the caller's transaction. */
export async function activeConversationOperationOwner(
  sql: SqlExecutor,
  owner: ConversationContinuationIdentity & { operationRunId: string },
) {
  const ownerRow = (
    await sql.execute(
      `SELECT r.id FROM conversation_requests r
      JOIN conversation_workflow_resumes w ON w.request_id = r.id
      JOIN conversation_artifact_sessions s ON s.id = r.session_id
      JOIN conversation_artifact_generation g ON g.singleton = 1
      WHERE r.id = ? AND r.session_id = ? AND r.session_version = ?
      AND r.status = 'active' AND s.hidden = 0 AND s.version = r.session_version
      AND s.generation = g.generation AND json_extract(w.manifest, '$.operationRunId') = ?`,
      [
        owner.requestId,
        owner.sessionId,
        owner.sessionVersion,
        owner.operationRunId,
      ],
    )
  ).rows[0];
  return !!ownerRow;
}
