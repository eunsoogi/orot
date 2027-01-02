import { conversationCheckpointPauseReason } from './conversationCheckpointInterruption';
import {
  runMultiAgentWorkflow,
  type EvidenceBatch,
  type MultiAgentInvocation,
  type MultiAgentWorkflowOptions,
  type SqliteCheckpointSaver,
} from '@orot/agent-runtime';
import type { SqlDatabase } from '@orot/storage';
import type { JsonObject } from '@orot/model-runtime';
import { stableJson } from '../aiFeatures/integration/evidenceUtils';
import type { ConversationColdResumeDescriptor } from '../storage/conversationColdResumeDescriptor';
import { createConversationWorkflowResumeStorage } from '../storage/conversationWorkflowResumeStorage';
import { createConversationArtifactStorage } from '../storage/conversationArtifactStorage';
import type { ConversationResumeBoundary } from '../storage/conversationWorkflowResumeBoundary';
import { saveConversationColdBoundary } from '../storage/saveConversationColdBoundary';
import { retireDeletedConsent } from '../aiFeatures/integration/refuseDeletedReads';

/** Both runners enter here only after their own claim and recovery checks. */
export async function continueClaimedConversationWorkflow<T>({
  database,
  descriptor: d,
  runnerInput,
  options,
  workflowOptions,
  signal,
  config,
  checkpointer,
  claim,
  cache,
}: {
  database: SqlDatabase;
  descriptor: ConversationColdResumeDescriptor;
  runnerInput: {
    invocation: MultiAgentInvocation;
    capture(batches: readonly EvidenceBatch[]): Promise<JsonObject>;
  };
  options: MultiAgentWorkflowOptions<T>;
  workflowOptions: MultiAgentWorkflowOptions<T>;
  signal: AbortSignal;
  config: { configurable: { thread_id: string } };
  checkpointer: SqliteCheckpointSaver;
  claim: { readonly attempt: number };
  cache: { snapshotEvidence(): readonly EvidenceBatch[] };
}) {
  const resume = createConversationWorkflowResumeStorage(
    database,
    async () => {},
    async () => false,
  );
  const result = await runMultiAgentWorkflow(
    {
      ...workflowOptions,
      ...retireDeletedConsent(workflowOptions, () =>
        resume.refuseDeletedConsent(d.manifest, claim.attempt),
      ),
    },
    { ...runnerInput.invocation, signal, config },
  );
  if (result.status !== 'paused') return result;
  const latest = await checkpointer.getTuple(config);
  if (
    !latest ||
    Object.entries(result.checkpoint).some(
      ([key, value]) =>
        stableJson(latest.checkpoint.channel_values[key] ?? null) !==
        stableJson(value ?? null),
    )
  )
    throw new Error('Cold continuation checkpoint changed.');
  await resume.saveBoundary(
    d.manifest,
    {
      checkpointId: latest.checkpoint.id,
      phase: result.checkpoint.phase as ConversationResumeBoundary['phase'],
      awaitingAuthorization: result.checkpoint.awaitingAuthorization,
      pendingOperation: false,
      terminal: false,
    },
    claim.attempt,
  );
  try {
    await saveConversationColdBoundary(database, d.manifest, async () => ({
      ...(await runnerInput.capture(cache.snapshotEvidence())),
      evidenceBatches:
        cache.snapshotEvidence() as unknown as JsonObject['evidenceBatches'],
    }))({
      options,
      checkpoint: result.checkpoint,
      checkpointId: latest.checkpoint.id,
      attempt: claim.attempt,
      submittedInput: d.submittedInput,
    });
  } catch (error) {
    // An unsupported new private state cannot leave an older descriptor reusable.
    await database.execute(
      'DELETE FROM conversation_cold_resumes WHERE request_id = ?',
      [d.manifest.requestId],
    );
    throw error;
  } finally {
    // Even capture failure must end the active request; it never means retry the external dispatch.
    await createConversationArtifactStorage(database).interruptRequest(
      d.manifest.requestId,
      d.manifest.sessionId,
      d.manifest.sessionVersion,
      'interrupted',
      conversationCheckpointPauseReason(
        result.checkpoint.awaitingAuthorization,
      ),
    );
  }
  return result;
}
