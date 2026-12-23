import type {
  MultiAgentCheckpointState,
  MultiAgentWorkflowOptions,
} from '@orot/agent-runtime';
import type { SqlDatabase } from '@orot/storage';

/** The evidence of a waiting answer changed or was deleted before the person continued.
 * Nothing was dispatched, so the conversation can say that the records changed. */
export class ContinuationSourcesChangedError extends Error {
  constructor() {
    super('Continuation sources changed.');
  }
}

/** Storage invalidates the journal of a request when a record is changed or deleted.
 * A refused evidence check alone is no proof, because a failed read is refused too. */
export async function conversationSourcesChanged(
  database: SqlDatabase,
  requestId: string,
): Promise<boolean> {
  try {
    const { rows } = await database.execute(
      "SELECT 1 FROM conversation_operation_journal WHERE request_id = ? AND status = 'invalidated' LIMIT 1",
      [requestId],
    );
    return rows.length > 0;
  } catch {
    return false;
  }
}

/** Stops a waiting answer whose evidence is not proven current. */
export async function requireUnchanged(
  options: Pick<MultiAgentWorkflowOptions<unknown>, 'revalidateEvidence'>,
  checkpoint: Pick<MultiAgentCheckpointState, 'evidenceReferences'>,
  signal: AbortSignal,
  sourcesChanged: () => Promise<boolean>,
): Promise<void> {
  const references = checkpoint.evidenceReferences;
  if (!references.length) return;
  if (await options.revalidateEvidence(references, signal)) return;
  if (await sourcesChanged()) throw new ContinuationSourcesChangedError();
  throw new Error('Continuation sources could not be confirmed.');
}
