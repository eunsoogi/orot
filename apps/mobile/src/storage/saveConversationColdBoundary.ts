import type { JsonObject } from '@orot/model-runtime';
import type { SqlDatabase } from '@orot/storage';
import { memoriesReadBefore } from '../aiFeatures/integration/readMemories';
import type { ConversationContinuationCapture } from './conversationContinuationCapture';
import {
  continuationInput,
  continuationManifest,
  type ConversationContinuationIdentity,
} from './conversationWorkflowContinuationIdentity';
import { memoriesInSnapshot } from './memoriesInSnapshot';
import { createConversationColdResumeStorage } from './conversationColdResumeStorage';

/** Capture private application state with a source epoch before reads, never with a stored grant. */
export function saveConversationColdBoundary(
  database: SqlDatabase,
  identity: ConversationContinuationIdentity,
  reconstruct: (
    input: Parameters<ConversationContinuationCapture>[0],
  ) => Promise<JsonObject>,
): ConversationContinuationCapture {
  const store = createConversationColdResumeStorage(database);
  return async input => {
    let reconstruction: JsonObject | undefined;
    let sourceEpoch: number | undefined;
    try {
      sourceEpoch = await store.sourceEpoch();
      if (
        input.recoverySourceEpoch !== undefined &&
        sourceEpoch !== input.recoverySourceEpoch
      )
        return;
      const exactInput = continuationInput(input.options);
      reconstruction = await reconstruct(input);
      if (continuationInput(input.options) !== exactInput)
        throw new Error(
          'Original invocation changed while capturing recovery.',
        );
      if (
        input.submittedInput !== null &&
        typeof input.submittedInput !== 'string'
      )
        throw new Error('Unsupported submitted input for recovery.');
      await store.save({
        version: 1,
        sourceEpoch,
        exactInput,
        manifest: continuationManifest(
          identity,
          `conversation-resume:${identity.requestId}`,
          input.options,
        ),
        checkpointId: input.checkpointId,
        attempt: input.attempt,
        request: input.options.request,
        submittedInput: input.submittedInput,
        reconstruction,
      });
    } catch (error) {
      // The request still pauses with its model input. Without a snapshot only
      // this says which memories that input can hold, also that it holds none.
      // The deletion of any memory empties a paused request that does not say it.
      const memories = reconstruction
        ? memoriesInSnapshot(reconstruction)
        : memoriesReadBefore(error);
      if (memories && sourceEpoch !== undefined)
        await database.execute(
          `UPDATE conversation_workflow_resumes
          SET boundary = json_set(boundary, '$.readMemories', json(?))
          WHERE request_id = ? AND attempt = ? AND checkpoint_id = ?
          AND (SELECT value FROM conversation_journal_epoch WHERE id = 1) = ?`,
          [
            JSON.stringify(memories),
            identity.requestId,
            input.attempt,
            input.checkpointId,
            sourceEpoch,
          ],
        );
      throw error;
    }
  };
}
