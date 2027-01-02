import type { EvidenceBatch } from '@orot/agent-runtime';
import type { JsonObject } from '@orot/model-runtime';
import type { RagConversationObserver } from '../../ragConversation/conversationObserver';
import type { ConversationContinuationIdentity } from '../../storage/conversationWorkflowContinuationIdentity';
import type { ColdRagCompletion } from './coldRagCompletion';
import { dialogueReads } from './dialogueReads';
import type { restoreColdRagConversationFactory } from './restoreColdRagConversationFactory';

/** Only the retained owner of the exact request can continue it. */
export function assertRetainedOwner({
  identity,
  observer,
  signal,
}: {
  identity: ConversationContinuationIdentity;
  observer: RagConversationObserver;
  signal: AbortSignal;
}) {
  if (
    observer.retentionRequestId !== identity.requestId ||
    observer.retentionSession?.id !== identity.sessionId ||
    observer.retentionSession.version !== identity.sessionVersion ||
    !observer.onWorkflowPauseController ||
    !observer.onRetentionCandidate ||
    observer.photoInput ||
    signal.aborted
  )
    throw new Error('Cold retained owner unavailable.');
}

/** What a continued request saves when it pauses again. */
export const coldRunCapture =
  (
    factory: Awaited<ReturnType<typeof restoreColdRagConversationFactory>>,
    completion: ColdRagCompletion,
  ) =>
  async (batches: readonly EvidenceBatch[]) => {
    const { generated, localRetrievalFailed } = factory.bundle;
    if (
      generated.hasUnsupportedPagingState() &&
      !generated.artifactPagingSnapshot
    )
      throw new Error('Cold paging reconstruction unavailable.');
    const current = factory.currentCompletion?.() ?? completion;
    return {
      ...(await factory.capture(batches, dialogueReads(current))),
      completion: {
        ...current,
        localRetrievalFailed:
          completion.localRetrievalFailed || localRetrievalFailed(),
      } as unknown as JsonObject,
    };
  };
