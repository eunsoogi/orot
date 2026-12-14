import type { SqlExecutor } from '@orot/storage';
import {
  decodeConversationSubmittedInput,
  isConversationPhotoSourceId,
  type ConversationSubmittedInput,
} from '../ragConversation/conversationSubmittedInput';

/** An attachment-backed completed checkpoint is eligible for exact removal without
 * retaining a plain-text authored question or attachment payload in History. */
export const attachmentArtifactSelection = (
  exactSelection: string,
) => `SELECT r.id, r.session_id, s.generation, r.created_at, r.question, r.input_json, x.source_id
    FROM conversation_requests r
    JOIN conversation_artifact_sessions s ON s.id=r.session_id AND s.hidden=0 AND s.version=r.session_version
    JOIN conversation_artifacts answer ON answer.id=r.id AND answer.session_id=r.session_id AND answer.created_at=r.created_at
    JOIN conversation_completions c ON c.request_id=r.id AND c.session_id=r.session_id AND c.message_id=answer.id
    LEFT JOIN conversation_request_sources x ON x.request_id=r.id
    WHERE r.id IN (${exactSelection})
     AND r.status='completed' AND r.local_outcome_json IS NULL
     AND r.input_json IS NOT NULL AND json_valid(r.input_json)
     AND json_extract(r.input_json,'$.schemaVersion')=1
     AND json_extract(r.input_json,'$.requestId')=r.id
     AND json_extract(r.input_json,'$.sessionId')=r.session_id
     AND json_extract(r.input_json,'$.question')=r.question
     AND CASE WHEN json_valid(answer.result_json) THEN json_extract(answer.result_json,'$.question')=r.question END
     AND NOT EXISTS (SELECT 1 FROM conversation_artifact_removed_sessions rm WHERE rm.id=s.id)`;

/** Validate the canonical submitted input before admitting attachment-backed removal. */
export async function readRemovableAttachmentInput(
  tx: SqlExecutor,
  selection: string,
  args: (string | number)[],
): Promise<ConversationSubmittedInput | null> {
  const { rows } = await tx.execute(
    attachmentArtifactSelection(selection),
    args,
  );
  if (rows.length !== 1) return null;
  const row = rows[0];
  if (typeof row.input_json !== 'string' || typeof row.question !== 'string')
    return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(row.input_json);
  } catch {
    return null;
  }
  const input = decodeConversationSubmittedInput(parsed);
  if (
    !input ||
    input.requestId !== row.id ||
    input.sessionId !== row.session_id ||
    input.question !== row.question ||
    (input.ocr?.source.id ?? null) !== (row.source_id ?? null)
  )
    return null;
  return input;
}

/** Fence only app-owned photo copies exclusive to this request; preserve imported documents and peer requests. */
export async function queueExclusiveAttachmentPhotoCleanup(
  tx: SqlExecutor,
  requestId: string,
) {
  const tables = new Set(
    (
      await tx.execute("SELECT name FROM sqlite_master WHERE type='table'")
    ).rows.map(row => row.name),
  );
  if (
    !tables.has('conversation_request_sources') ||
    !tables.has('conversation_request_removed_sources') ||
    !tables.has('conversation_session_photo_cleanup')
  )
    return;
  const preserveCatalog = tables.has('source_records')
    ? 'AND NOT EXISTS (SELECT 1 FROM source_records d WHERE d.id = x.source_id)'
    : '';
  const { rows } = await tx.execute(
    `SELECT DISTINCT x.source_id FROM conversation_request_sources x
     WHERE x.request_id = ?
       ${preserveCatalog}
       AND NOT EXISTS (SELECT 1 FROM conversation_request_sources linked
         WHERE linked.source_id = x.source_id AND linked.request_id <> x.request_id)`,
    [requestId],
  );
  for (const row of rows) {
    if (!isConversationPhotoSourceId(row.source_id))
      throw new Error('Invalid conversation attachment source.');
    await tx.execute(
      'INSERT OR IGNORE INTO conversation_request_removed_sources (id) VALUES (?)',
      [row.source_id],
    );
    await tx.execute(
      'INSERT OR IGNORE INTO conversation_session_photo_cleanup (source_id, pending) VALUES (?, 1)',
      [row.source_id],
    );
  }
}

/** Verify attachment-backed removal cleared the artifact, request, completion, and source link. */
export async function proveRemovedAttachmentArtifact(
  tx: SqlExecutor,
  id: string,
) {
  const proof = await tx.execute(
    `SELECT 1 WHERE EXISTS (SELECT 1 FROM conversation_deleted_artifacts d WHERE d.id=?)
      AND NOT EXISTS (SELECT 1 FROM conversation_artifacts a WHERE a.id=?)
      AND NOT EXISTS (SELECT 1 FROM conversation_requests r WHERE r.id=?)
      AND NOT EXISTS (SELECT 1 FROM conversation_completions c WHERE c.request_id=? OR c.message_id=?)
      AND NOT EXISTS (SELECT 1 FROM conversation_request_sources x WHERE x.request_id=?)
      AND NOT EXISTS (SELECT 1 FROM conversation_removed_material_questions q WHERE q.id=?)`,
    [id, id, id, id, id, id, id],
  );
  return proof.rows.length === 1;
}
