import type { SqlDatabase, SqlExecutor } from '@orot/storage';
import {
  decodeConversationSubmittedInput,
  isConversationPhotoSourceId,
} from '../ragConversation/conversationSubmittedInput';
import type { ConversationArtifact } from './conversationArtifactTypes';
import { stableJson } from '../aiFeatures/integration/evidenceUtils';

/** Verify the database half of photo ownership; native file validation remains separate. */
export async function assertConversationRequestSource(
  tx: SqlExecutor,
  artifact: ConversationArtifact,
) {
  if (!artifact.submittedInput?.ocr) return;
  const result = await tx.execute(
    "SELECT r.input_json, x.source_id FROM conversation_requests r JOIN conversation_request_sources x ON x.request_id = r.id JOIN conversation_artifact_sessions s ON s.id = r.session_id AND s.hidden = 0 AND s.version = r.session_version JOIN conversation_artifact_generation g ON g.singleton = 1 AND g.generation = s.generation WHERE r.id = ? AND r.session_id = ? AND r.status IN ('active', 'completed', 'interrupted')",
    [artifact.id, artifact.sessionId],
  );
  if (
    result.rows[0]?.input_json !== stableJson(artifact.submittedInput) ||
    result.rows[0]?.source_id !== artifact.submittedInput.ocr.source.id
  )
    throw new Error('Conversation attachment is unavailable.');
}

/** Source ownership rows contain opaque IDs; the native file remains separately owned. */
export async function setupConversationRequestSources(tx: SqlExecutor) {
  await tx.execute(
    'CREATE TABLE IF NOT EXISTS conversation_request_sources (request_id TEXT PRIMARY KEY NOT NULL, source_id TEXT NOT NULL)',
  );
  await tx.execute(
    'CREATE TABLE IF NOT EXISTS conversation_request_removed_sources (id TEXT PRIMARY KEY NOT NULL)',
  );
  await tx.execute(
    'CREATE TABLE IF NOT EXISTS conversation_session_photo_cleanup (source_id TEXT PRIMARY KEY NOT NULL, pending INTEGER NOT NULL CHECK (pending IN (0, 1)))',
  );
  const columns = await tx.execute(
    'PRAGMA table_info(conversation_session_photo_cleanup)',
  );
  if (!columns.rows.some(row => row.name === 'pending')) {
    // Pre-status receipts never fenced the catalog. Preserve any owner acquired
    // after those receipts were written before upgrading the remaining claims.
    await tx.execute(
      'DELETE FROM conversation_session_photo_cleanup WHERE EXISTS (SELECT 1 FROM source_records d WHERE d.id = source_id) OR EXISTS (SELECT 1 FROM conversation_request_sources x WHERE x.source_id = conversation_session_photo_cleanup.source_id)',
    );
    await tx.execute(
      'ALTER TABLE conversation_session_photo_cleanup ADD COLUMN pending INTEGER NOT NULL DEFAULT 1 CHECK (pending IN (0, 1))',
    );
  }
  // The native file queue cannot stop the catalog's concurrent SQL commit. A
  // claimed local file ID may never be adopted later, even after cleanup succeeds.
  for (const event of ['INSERT', 'UPDATE OF id']) {
    const suffix = event === 'INSERT' ? 'insert' : 'update';
    await tx.execute(`CREATE TRIGGER IF NOT EXISTS conversation_photo_catalog_claim_${suffix}
      BEFORE ${event} ON source_records
      WHEN EXISTS (SELECT 1 FROM conversation_session_photo_cleanup p WHERE p.source_id = NEW.id)
      BEGIN SELECT RAISE(ABORT, 'Conversation attachment was retired'); END`);
  }
  await tx.execute(
    'CREATE TRIGGER IF NOT EXISTS conversation_request_source_removed AFTER DELETE ON conversation_requests BEGIN DELETE FROM conversation_request_sources WHERE request_id = OLD.id; END',
  );
}

export function createConversationRequestSources(
  database: SqlDatabase,
  ensure: () => Promise<void>,
) {
  return {
    /** This protected snapshot is not a file-existence check or consent to transmit. */
    async readRequestInput(
      requestId: string,
      sessionId: string,
      version: number,
    ) {
      await ensure();
      const result = await database.execute(
        "SELECT r.id, r.session_id, r.question, r.input_json, x.source_id FROM conversation_requests r JOIN conversation_artifact_sessions s ON s.id = r.session_id AND s.hidden = 0 AND s.version = r.session_version JOIN conversation_artifact_generation g ON g.singleton = 1 AND g.generation = s.generation LEFT JOIN conversation_request_sources x ON x.request_id = r.id WHERE r.id = ? AND r.session_id = ? AND r.session_version = ? AND r.status IN ('active', 'interrupted', 'completed')",
        [requestId, sessionId, version],
      );
      const row = result.rows[0];
      if (!row || row.input_json === null) return null;
      if (typeof row.input_json !== 'string')
        throw new Error('Invalid conversation request input.');
      let value: unknown;
      try {
        value = JSON.parse(row.input_json);
      } catch {
        throw new Error('Invalid conversation request input.');
      }
      const input = decodeConversationSubmittedInput(value);
      if (
        !input ||
        input.requestId !== row.id ||
        input.sessionId !== row.session_id ||
        input.question !== row.question ||
        (input.ocr?.source.id ?? null) !== row.source_id
      )
        throw new Error('Invalid conversation request input.');
      return input;
    },
    /** Reconciliation may protect these originals, including legacy hidden rows
     * until their deletion commits; it must separately validate each file. */
    async retainedRequestSourceIds() {
      await ensure();
      const result = await database.execute(
        "SELECT DISTINCT x.source_id FROM conversation_request_sources x JOIN conversation_requests r ON r.id = x.request_id JOIN conversation_artifact_sessions s ON s.id = r.session_id AND ((s.hidden = 0 AND s.version = r.session_version) OR (s.hidden = 1 AND s.version = r.session_version + 1)) JOIN conversation_artifact_generation g ON g.singleton = 1 AND g.generation = s.generation WHERE r.status IN ('active', 'interrupted', 'completed') ORDER BY x.source_id",
      );
      return result.rows.map(row => {
        if (typeof row.source_id !== 'string' || !row.source_id)
          throw new Error('Invalid conversation attachment source.');
        return row.source_id;
      });
    },
    /** Before any provider call, return an exact checkpoint's original to its staged owner. */
    async releaseUnsentPhotoRequest(input: {
      readonly requestId: string;
      readonly sessionId: string;
      readonly version: number;
      readonly submitted: import('../ragConversation/conversationSubmittedInput').ConversationSubmittedInput;
    }) {
      await ensure();
      await database.transaction(async tx => {
        const result = await tx.execute(
          "SELECT r.status, r.input_json, x.source_id FROM conversation_requests r JOIN conversation_request_sources x ON x.request_id = r.id WHERE r.id = ? AND r.session_id = ? AND r.session_version = ? AND r.status IN ('active', 'interrupted', 'cancelled')",
          [input.requestId, input.sessionId, input.version],
        );
        const row = result.rows[0];
        if (
          !input.submitted.ocr ||
          (row?.input_json !== stableJson(input.submitted) &&
            !(row?.status === 'cancelled' && row.input_json === null)) ||
          row.source_id !== input.submitted.ocr.source.id
        )
          throw new Error('Conversation photo ownership changed.');
        await tx.execute(
          "UPDATE conversation_requests SET status = 'cancelled', question = '', input_json = NULL WHERE id = ?",
          [input.requestId],
        );
        await tx.execute(
          'DELETE FROM conversation_request_sources WHERE request_id = ?',
          [input.requestId],
        );
      });
    },
    /** Fence database ownership before the native owner removes or replaces an original. */
    async invalidateRequestSource(sourceId: string) {
      if (!isConversationPhotoSourceId(sourceId))
        throw new Error('Invalid conversation attachment source.');
      await ensure();
      await database.transaction(async tx => {
        // Fence the opaque original before any native deletion; this survives request removal.
        await tx.execute(
          'INSERT OR IGNORE INTO conversation_request_removed_sources (id) VALUES (?)',
          [sourceId],
        );
        await tx.execute(
          'DELETE FROM conversation_artifacts WHERE id IN (SELECT request_id FROM conversation_request_sources WHERE source_id = ?)',
          [sourceId],
        );
        await tx.execute(
          "UPDATE conversation_requests SET status = 'cancelled', question = '', input_json = NULL WHERE id IN (SELECT request_id FROM conversation_request_sources WHERE source_id = ?)",
          [sourceId],
        );
        await tx.execute(
          'DELETE FROM conversation_request_sources WHERE source_id = ?',
          [sourceId],
        );
      });
    },
  };
}
