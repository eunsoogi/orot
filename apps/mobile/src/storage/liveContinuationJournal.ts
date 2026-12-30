import type {
  MultiAgentWorkflowOptions,
  WorkflowOperationJournal,
} from '@orot/agent-runtime';
import type { SqlDatabase, SqlExecutor } from '@orot/storage';
import { createConversationOperationJournal } from './conversationOperationJournal';
import {
  continuationInput,
  type ConversationContinuationIdentity,
} from './conversationWorkflowContinuationIdentity';
import type { LiveScopedJournalAuthority } from './liveScopedJournalAuthority';
import { journalEpoch } from './scopedLiveJournalState';
import { setupConversationOperationJournal } from './conversationOperationJournalSchema';
import { setupConversationSteering } from './conversationSteeringSchema';
import { createLiveSteeringMutationWitness } from './liveSteeringMutationWitness';
import { createResearchArtifactStorage } from './researchArtifactStorage';
import { setupConversationPreviewSchema } from './conversationPreviewSchema';

/** Bind journal checks to the original immutable invocation and actual request signal. */
export async function createLiveContinuationJournal(
  database: SqlDatabase,
  identity: ConversationContinuationIdentity,
  options: MultiAgentWorkflowOptions<unknown>,
  signal: AbortSignal,
  exactInput: string,
  authority?: LiveScopedJournalAuthority,
) {
  if (authority) {
    await setupConversationOperationJournal(database);
    await setupConversationSteering(database);
    // Raw preview preparation later in this run must not reinstall either
    // catalog after the first protected source read. Prepare the existing
    // storage owners before arming any live mutation witness.
    await database.transaction(setupConversationPreviewSchema);
    await createResearchArtifactStorage(database).currentGeneration();
  }
  const steering =
    authority &&
    (await createLiveSteeringMutationWitness(
      database,
      identity.requestId,
      options.execution.operationRunId,
      signal,
    ));
  try {
    return await createConversationOperationJournal(
      database,
      { ...identity, operationRunId: options.execution.operationRunId },
      async operation => {
        if (signal.aborted || continuationInput(options) !== exactInput)
          return false;
        const valid =
          operation.evidenceReferences.length === 0 ||
          (await options.revalidateEvidence(
            operation.evidenceReferences,
            signal,
          ));
        return valid && !signal.aborted;
      },
      authority,
      steering,
    );
  } catch (error) {
    await steering?.dispose().catch(() => {});
    throw error;
  }
}

/** A lost durable prefix is not a recoverable graph boundary. */
export async function requireConversationRecovery(
  journal?: WorkflowOperationJournal,
) {
  if ((await journal?.refreshRecovery?.()) === false)
    throw new Error('Live-only operation cannot be paused or resumed.');
}

/** Same-executor check for the original durable epoch, never a new epoch from a stale graph. */
export async function continuationRecoveryCurrent(
  sql: SqlExecutor,
  journal?: Awaited<ReturnType<typeof createLiveContinuationJournal>>,
) {
  return (
    journal?.recoverySourceEpoch === undefined ||
    (await journalEpoch(sql)) === journal.recoverySourceEpoch
  );
}
