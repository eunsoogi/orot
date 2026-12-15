import type { SqlDatabase, SqlExecutor } from '@orot/storage';
import { decodeConversationArtifact } from './conversationArtifactCodec';
import { assertConversationArtifactCurrent } from './conversationArtifactFreshness';
import { assertConversationSourcesNotRemoved } from './conversationArtifactDependencies';
import { conversationPreviewSchemaSnapshot } from './conversationPreviewSchema';
import type { Lease, Template } from './conversationPreviewStorage';
import { eligibleConversationPreviewSources } from './conversationPreviewSources';

/** Remove an invalid or stale preview row for one conversation request. */
export async function deleteConversationPreview(
  tx: SqlExecutor,
  requestId: string,
) {
  await tx.execute(
    'DELETE FROM conversation_request_previews WHERE request_id = ?',
    [requestId],
  );
}

type PreviewInput = {
  readonly createdAt: unknown;
  readonly question: unknown;
  readonly template: Template;
  readonly body: string;
};

function decodePreview(lease: Lease, preview: PreviewInput) {
  const decoded = decodeConversationArtifact(
    JSON.stringify({
      id: lease.requestId,
      sessionId: lease.sessionId,
      createdAt: preview.createdAt,
      question: preview.question,
      status: 'partial',
      answer: preview.body,
      ...preview.template,
      citations: [],
    }),
  );
  return decoded && eligibleConversationPreviewSources(decoded.sources)
    ? decoded
    : undefined;
}

/** Write boundary: validate a preview's decoded artifact and source currency, deleting the preview row if stale or ineligible. */
export async function verifyConversationPreviewBody(
  tx: SqlExecutor,
  database: SqlDatabase,
  lease: Lease,
  preview: PreviewInput,
): Promise<boolean> {
  const decoded = decodePreview(lease, preview);
  if (!decoded) {
    await deleteConversationPreview(tx, lease.requestId);
    return false;
  }
  try {
    await assertConversationArtifactCurrent(tx, database, decoded, true);
  } catch {
    await deleteConversationPreview(tx, lease.requestId);
    return false;
  }
  return true;
}

/** Display boundary (#3144): the preview was validated when it was written.
 * Showing it again checks only durable deletion markers of its sources; no
 * source body, revision, snapshot or period aggregate is read. */
async function previewSourcesRemoved(
  tx: SqlExecutor,
  lease: Lease,
  preview: PreviewInput,
) {
  const decoded = decodePreview(lease, preview);
  if (!decoded) return true;
  try {
    await assertConversationSourcesNotRemoved(tx, decoded);
    return false;
  } catch {
    return true;
  }
}

/** Restore an interrupted preview as it was written. */
export function createConversationPreviewReader(
  database: SqlDatabase,
  ensure: () => Promise<void>,
) {
  return {
    /** Recovered prose remains an incomplete preview and is never a validated answer. */
    async readInterruptedPreview(lease: Lease) {
      await ensure();
      let body: string | null = null;
      await database.transaction(async tx => {
        const result = await tx.execute(
          "SELECT p.template_json, p.schema_snapshot, p.body, r.question, r.created_at FROM conversation_request_previews p JOIN conversation_requests r ON r.id = p.request_id AND r.session_id = p.session_id AND r.session_version = p.session_version AND r.preview_boundary = p.boundary JOIN conversation_artifact_sessions s ON s.id = r.session_id AND s.hidden = 0 AND s.version = r.session_version JOIN conversation_artifact_generation g ON g.singleton = 1 AND g.generation = s.generation WHERE p.request_id = ? AND p.session_id = ? AND p.session_version = ? AND r.status = 'interrupted'",
          [lease.requestId, lease.sessionId, lease.sessionVersion],
        );
        const row = result.rows[0];
        if (!row) return;
        const schema = await conversationPreviewSchemaSnapshot(tx);
        if (
          !schema ||
          schema !== row.schema_snapshot ||
          typeof row.template_json !== 'string' ||
          typeof row.body !== 'string' ||
          !row.body
        ) {
          await deleteConversationPreview(tx, lease.requestId);
          return;
        }
        let template: Template;
        try {
          template = JSON.parse(row.template_json) as Template;
        } catch {
          await deleteConversationPreview(tx, lease.requestId);
          return;
        }
        if (
          await previewSourcesRemoved(tx, lease, {
            createdAt: row.created_at,
            question: row.question,
            template,
            body: row.body,
          })
        ) {
          await deleteConversationPreview(tx, lease.requestId);
          return;
        }
        body = row.body;
      });
      return body;
    },
  };
}
