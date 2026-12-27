import type { LangGraphCheckpointStorage } from '@orot/storage';
import type { SqlExecutor } from '@orot/storage';

interface ReviewSession {
  version: 1;
  sourceId: string;
  threadId: string;
}
const encoder = new TextEncoder();
const decoder = new TextDecoder();
export const encounterReviewSessionKey = (sourceId: string) =>
  'encounter-review-session:' + encodeURIComponent(sourceId);

/** Bind the full checkpoint identity to its source and exact 128-bit attempt nonce. */
function validateSession(value: unknown, sourceId: string): ReviewSession {
  const prefix = encounterReviewSessionKey(sourceId) + ':';
  if (
    !value ||
    typeof value !== 'object' ||
    Object.keys(value).sort().join(',') !== 'sourceId,threadId,version' ||
    !('version' in value) ||
    value.version !== 1 ||
    !('sourceId' in value) ||
    value.sourceId !== sourceId ||
    !('threadId' in value) ||
    typeof value.threadId !== 'string' ||
    !value.threadId.startsWith(prefix) ||
    !/^[a-f0-9]{32}$/.test(value.threadId.slice(prefix.length))
  )
    throw new Error('Invalid recording review session.');
  return { version: 1, sourceId, threadId: value.threadId };
}

function decodeSession(bytes: Uint8Array, sourceId: string): ReviewSession {
  try {
    return validateSession(JSON.parse(decoder.decode(bytes)), sourceId);
  } catch {
    // Stored descriptors can contain source identifiers; parse errors must not echo their bytes.
    throw new Error('Invalid recording review session.');
  }
}

/** Compare discovery on the canonical approval transaction, including before an idempotent receipt return.
 * Another process can replace an attempt between preview and Save; a JS mutex cannot fence that writer.
 */
export async function requireCurrentEncounterReviewSession(
  sql: SqlExecutor,
  sourceId: string,
  threadId: string,
) {
  const result = await sql.execute(
    "SELECT checkpoint, checkpoint_type FROM langgraph_checkpoints WHERE thread_id = ? AND checkpoint_ns = '' AND checkpoint_id = 'session'",
    [encounterReviewSessionKey(sourceId)],
  );
  const value = result.rows[0]?.checkpoint;
  const bytes =
    value instanceof Uint8Array
      ? value
      : value instanceof ArrayBuffer
        ? new Uint8Array(value)
        : ArrayBuffer.isView(value)
          ? new Uint8Array(value.buffer, value.byteOffset, value.byteLength)
          : undefined;
  if (!bytes || result.rows[0]?.checkpoint_type !== 'json')
    throw new Error('Review session unavailable.');
  const session = decodeSession(bytes, sourceId);
  if (session.threadId !== threadId)
    throw new Error('Review attempt was replaced.');
}

/** Source-keyed discovery uses the existing encrypted, source-deletion-linked checkpoint store.
 * No transcript, approval, model credentials or UI selection is copied into this descriptor.
 */
export function createEncounterReviewSessions(
  storage: LangGraphCheckpointStorage,
  sourceId: string,
) {
  const key = encounterReviewSessionKey;
  return {
    executionId(session: ReviewSession): string {
      // Workflow and consent IDs use only the verified attempt nonce, never the source-bound thread.
      const verified = validateSession(session, sourceId);
      const prefix = key(sourceId) + ':';
      return 'encounter-extraction-' + verified.threadId.slice(prefix.length);
    },
    async read(): Promise<ReviewSession | null> {
      const stored = await storage.loadCheckpoint(key(sourceId), '', 'session');
      if (!stored) return null;
      if (stored.checkpointType !== 'json')
        throw new Error('Invalid session encoding.');
      return decodeSession(stored.checkpoint, sourceId);
    },
    async begin(signal?: AbortSignal): Promise<ReviewSession> {
      // Secure randomness is supplied by the app's existing native crypto polyfill.
      const bytes = crypto.getRandomValues(new Uint8Array(16));
      const attempt = Array.from(bytes, byte =>
        byte.toString(16).padStart(2, '0'),
      ).join('');
      const session: ReviewSession = {
        version: 1,
        sourceId,
        threadId: key(sourceId) + ':' + attempt,
      };
      await storage.saveCheckpoint(
        key(sourceId),
        '',
        {
          checkpointId: 'session',
          parentCheckpointId: null,
          checkpointType: 'json',
          checkpoint: encoder.encode(JSON.stringify(session)),
          metadataType: 'json',
          metadata: encoder.encode('{}'),
        },
        signal,
      );
      return session;
    },
  };
}
