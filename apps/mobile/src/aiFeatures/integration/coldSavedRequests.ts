import type { SqlDatabase } from '@orot/storage';
import type { OrdinaryConversationMemoryPort } from '../../ragConversation/ordinaryConversationMemoryTask';
import type { ConversationColdResumeDescriptor } from '../../storage/conversationColdResumeDescriptor';
import type { ConversationContinuationIdentity } from '../../storage/conversationWorkflowContinuationIdentity';
import { openConversationRecovery } from '../../storage/openConversationRecovery';
import { coldContinuationReady } from './coldContinuationOffer';
import { readColdConversationSearch } from './coldConversationSearch';
import { COLD_RAG_FACTORY_VERSION } from './coldRagConversationState';
import { canContinueColdRequest, coldTurnOwnership } from './coldTurnChecks';
import type { RagConversationServiceDependencies } from './ragConversationServiceDependencies';
import { readTurnOrigin } from './savedTurnOrigin';

/** What is stored of an interrupted request, and whether it can go on now. */
export function coldSavedRequests(
  dependencies: RagConversationServiceDependencies,
  openDatabase: () => Promise<SqlDatabase>,
  memory?: OrdinaryConversationMemoryPort,
) {
  async function restorable(
    identity: ConversationContinuationIdentity,
    signal: AbortSignal,
  ) {
    if (signal.aborted) return undefined;
    const saved = (
      await openConversationRecovery(await openDatabase(), identity, signal)
    )?.descriptor;
    if (
      signal.aborted ||
      saved?.reconstruction.factoryVersion !== COLD_RAG_FACTORY_VERSION ||
      !saved.reconstruction.completion ||
      !saved.reconstruction.invocation
    )
      return undefined;
    try {
      readColdConversationSearch(saved.reconstruction);
    } catch {
      return undefined;
    }
    return saved;
  }
  return {
    restorable,
    async savedOrigin(saved: ConversationColdResumeDescriptor) {
      try {
        return readTurnOrigin(saved, await dependencies.loadLocalData());
      } catch {
        return undefined;
      }
    },
    /** A saved request whose own model can receive it now, and that no check of
     * a tap would refuse. A shown button never leads to a refusal. */
    async readyToContinue(
      identity: ConversationContinuationIdentity,
      signal: AbortSignal,
    ) {
      const saved = await restorable(identity, signal);
      if (
        !saved ||
        !(await coldContinuationReady(saved, dependencies, signal)) ||
        !(await canContinueColdRequest({
          database: await openDatabase(),
          descriptor: saved,
          dependencies,
          memory,
          signal,
        }))
      )
        return undefined;
      return { attempt: saved.attempt };
    },
    ownsTurn: coldTurnOwnership(dependencies, openDatabase),
  };
}
