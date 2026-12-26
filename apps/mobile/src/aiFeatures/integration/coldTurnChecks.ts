import type { SqlDatabase } from '@orot/storage';
import type { ConversationContinuationIdentity } from '../../storage/conversationWorkflowContinuationIdentity';
import type { ConversationModelIdentity } from '../../storage/continuousConversationStorage';
import type { RagConversationServiceDependencies } from './ragConversationServiceDependencies';
import { offeredTurnObserver } from './restoredTurnObserver';
import { resumeColdRagConversation } from './resumeColdRagConversation';

/** Whether a tap would continue the request. It runs the tap's own checks over
 * the saved point, without a claim, a stored change or a model request. */
export async function canContinueColdRequest(
  input: Omit<Parameters<typeof offeredTurnObserver>[0], 'data'> & {
    readonly dependencies: RagConversationServiceDependencies;
  },
): Promise<boolean> {
  const { database, descriptor, dependencies, signal } = input;
  const { requestId, sessionId, sessionVersion } = descriptor.manifest;
  const check = new AbortController();
  const stop = () => check.abort();
  signal.addEventListener('abort', stop, { once: true });
  if (signal.aborted) stop();
  try {
    const observer = await offeredTurnObserver({
      ...input,
      signal: check.signal,
      data: await dependencies.loadLocalData(),
    });
    const { status } = await resumeColdRagConversation({
      checkOnly: true,
      database,
      identity: { requestId, sessionId, sessionVersion },
      dependencies,
      observer,
      signal: check.signal,
    });
    return status === 'ready' && !signal.aborted;
  } catch {
    return false;
  } finally {
    signal.removeEventListener('abort', stop);
    // Retires every owner and watch that the check made.
    stop();
  }
}

/** Proves again, right before a save of a continued request, that its model is
 * the selected one and that the request still runs in its conversation. After
 * the write of an approved save, a stop may already have interrupted it. While
 * the tap prepares the request, nothing has claimed its saved point yet. */
export const coldTurnOwnership =
  (
    dependencies: Pick<RagConversationServiceDependencies, 'selectedAi'>,
    openDatabase: () => Promise<SqlDatabase>,
  ) =>
  async (
    identity: ConversationContinuationIdentity,
    model: ConversationModelIdentity,
    signal: AbortSignal,
    afterWrite = false,
  ) => {
    const selected = await dependencies.selectedAi();
    if (
      signal.aborted ||
      selected.provider.id !== model.providerId ||
      selected.modelId !== model.modelId
    )
      return false;
    const { rows } = await (
      await openDatabase()
    ).execute(
      `SELECT 1 AS current FROM conversation_requests r
       JOIN conversation_artifact_sessions s ON s.id = r.session_id AND s.version = r.session_version
       JOIN conversation_artifact_generation g ON g.singleton = 1 AND g.generation = s.generation
       WHERE r.id = ? AND r.session_id = ? AND r.session_version = ? AND s.hidden = 0
         AND NOT EXISTS (SELECT 1 FROM conversation_artifact_removed_sessions d WHERE d.id = s.id)
         AND (r.status IN ('active'${afterWrite ? ", 'interrupted'" : ''})
           OR (r.status = 'interrupted' AND EXISTS (SELECT 1 FROM conversation_workflow_resumes w WHERE w.request_id = r.id AND w.claimed = 0)))`,
      [identity.requestId, identity.sessionId, identity.sessionVersion],
    );
    return !signal.aborted && rows[0]?.current === 1;
  };
