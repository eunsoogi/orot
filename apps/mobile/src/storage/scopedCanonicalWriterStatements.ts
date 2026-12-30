import type { SqlExecutor, SqlValue } from '@orot/storage';
import type { ConversationArtifact } from './conversationArtifactCodec';
import { exactMemoryMarker } from './agentMemoryDeletionMarkers';
import type { ScopedCanonicalWriterIdentity } from './scopedCanonicalWriterIdentity';

// These are the existing stock writer statements, unchanged. Sharing their
// definitions lets the native receipt recognize the actual authorized write,
// rather than accepting any DML on a same-key row under an admitted writer.
export const conversationArtifactInsertSql =
  'INSERT INTO conversation_artifacts (id, session_id, created_at, result_json) VALUES (?, ?, ?, ?)';
export const conversationRequestCompleteSql =
  "UPDATE conversation_requests SET status = 'completed' WHERE id = ? AND status = 'active'";
export const conversationPreviewBoundaryUpdateSql =
  'UPDATE conversation_requests SET preview_boundary = ? WHERE id = ?';
export const conversationCompletionInsertSql =
  'INSERT OR IGNORE INTO conversation_completions (request_id, session_id, message_id) VALUES (?, ?, ?)';
export const agentMemoryUpsertSql = `INSERT INTO agent_memory_records (id, record_json)
      SELECT ?, ? WHERE NOT EXISTS (
        SELECT 1 FROM typed_deletion_markers WHERE ${exactMemoryMarker} AND source_id = ?
      ) ON CONFLICT(id) DO UPDATE SET record_json = excluded.record_json WHERE agent_memory_records.record_json IS NOT excluded.record_json`;
export const agentMemoryAttestSql = `UPDATE agent_memory_records
      SET recent_metadata_version=?, recent_created_at_ms=?, recent_legacy_pending=0
      WHERE id=? AND record_json=? AND
        (recent_metadata_version IS NOT ? OR recent_created_at_ms IS NOT ? OR recent_legacy_pending <> 0)`;
export const agentMemoryDeleteSql =
  'DELETE FROM agent_memory_records WHERE id = ?';

/** The existing canonical append row. Its original writer still owns the
 * surrounding validation, dependency inserts and final commit. */
export function insertConversationArtifactRow(
  tx: SqlExecutor,
  artifact: ConversationArtifact,
  serialized: string,
) {
  return tx.execute(conversationArtifactInsertSql, [
    artifact.id,
    artifact.sessionId,
    artifact.createdAt,
    serialized,
  ]);
}

function snapshot(value: SqlValue | undefined) {
  if (typeof value !== 'string') return;
  try {
    const parsed: unknown = JSON.parse(value);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : undefined;
  } catch {
    return;
  }
}
const counter = (value: SqlValue | undefined) =>
  value === null || (typeof value === 'number' && Number.isSafeInteger(value));
/** Only the precise stock DML and its original owning keys may enter the
 * native event settlement. Do not retain or serialize write bodies here. */
export function admittedCanonicalWriterStatement(
  identity: ScopedCanonicalWriterIdentity,
  sql: string,
  parameters: readonly SqlValue[] = [],
): boolean {
  if (identity.kind === 'conversation-completion') {
    const { artifactId, requestId, sessionId } = identity;
    if (sql === conversationArtifactInsertSql) {
      const body = snapshot(parameters[3]);
      return (
        parameters.length === 4 &&
        parameters[0] === artifactId &&
        parameters[1] === sessionId &&
        typeof parameters[2] === 'string' &&
        !!body &&
        body.id === artifactId &&
        body.sessionId === sessionId &&
        body.createdAt === parameters[2] &&
        body.status === 'complete'
      );
    }
    if (sql === conversationRequestCompleteSql)
      return parameters.length === 1 && parameters[0] === requestId;
    return (
      sql === conversationCompletionInsertSql &&
      parameters.length === 3 &&
      parameters[0] === requestId &&
      parameters[1] === sessionId &&
      parameters[2] === artifactId
    );
  }
  if (identity.kind === 'conversation-preview')
    return (
      sql === conversationPreviewBoundaryUpdateSql &&
      parameters.length === 2 &&
      Number.isSafeInteger(identity.oldBoundary) &&
      identity.oldBoundary >= 0 &&
      Number.isSafeInteger(identity.newBoundary) &&
      identity.newBoundary === identity.oldBoundary + 1 &&
      parameters[0] === identity.newBoundary &&
      parameters[1] === identity.requestId
    );
  const owned = (id: SqlValue | undefined, operation: 'upsert' | 'delete') =>
    typeof id === 'string' &&
    identity.writes.some(
      write => write.id === id && write.operation === operation,
    );
  if (sql === agentMemoryUpsertSql)
    return (
      parameters.length === 3 &&
      owned(parameters[0], 'upsert') &&
      parameters[2] === parameters[0] &&
      snapshot(parameters[1])?.id === parameters[0]
    );
  if (sql === agentMemoryAttestSql)
    return (
      parameters.length === 6 &&
      owned(parameters[2], 'upsert') &&
      snapshot(parameters[3])?.id === parameters[2] &&
      counter(parameters[0]) &&
      counter(parameters[1]) &&
      parameters[0] === parameters[4] &&
      parameters[1] === parameters[5]
    );
  return (
    sql === agentMemoryDeleteSql &&
    parameters.length === 1 &&
    owned(parameters[0], 'delete')
  );
}
