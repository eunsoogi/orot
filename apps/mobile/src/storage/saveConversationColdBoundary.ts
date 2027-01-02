import type { JsonObject } from '@orot/model-runtime';
import type { SqlDatabase } from '@orot/storage';
import type { AnswerReads } from '../aiFeatures/integration/answerReads';
import { readBefore } from '../aiFeatures/integration/readMemories';
import type { ConversationContinuationCapture } from './conversationContinuationCapture';
import {
  continuationInput,
  continuationManifest,
  type ConversationContinuationIdentity,
} from './conversationWorkflowContinuationIdentity';
import { memoriesInSnapshot } from './memoriesInSnapshot';
import {
  closeAnswerOverDeletedRecord,
  saveWaitingReads,
} from './conversationWaitingReads';
import { createConversationColdResumeStorage } from './conversationColdResumeStorage';

/** Capture private application state, never with a stored grant. */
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
    try {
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
      // The deletion of any memory empties a paused request that does not say it,
      // and so does that of a record.
      const known = reconstruction
        ? {
            memories: memoriesInSnapshot(reconstruction),
            reads: reconstruction.reads as unknown as AnswerReads | undefined,
          }
        : readBefore(error);
      await database.transaction(async tx => {
        if (known)
          await tx.execute(
            `UPDATE conversation_workflow_resumes
          SET boundary = json_set(boundary, '$.readMemories', json(?))
          WHERE request_id = ? AND attempt = ? AND checkpoint_id = ?`,
            [
              JSON.stringify(known.memories),
              identity.requestId,
              input.attempt,
              input.checkpointId,
            ],
          );
        await saveWaitingReads(tx, identity.requestId, known?.reads);
        await closeAnswerOverDeletedRecord(
          tx,
          identity.requestId,
          known?.reads,
        );
      });
      throw error;
    }
  };
}
