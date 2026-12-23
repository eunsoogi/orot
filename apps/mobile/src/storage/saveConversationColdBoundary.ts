import type { EvidenceBatch } from '@orot/agent-runtime';
import type { JsonObject } from '@orot/model-runtime';
import type { SqlDatabase } from '@orot/storage';
import type { EvidenceRegistrySnapshot } from '../aiFeatures/integration/evidenceRegistrySnapshot';
import {
  memoriesReadBefore,
  readMemories,
} from '../aiFeatures/integration/readMemories';
import type { ConversationContinuationCapture } from './conversationContinuationCapture';
import {
  continuationInput,
  continuationManifest,
  type ConversationContinuationIdentity,
} from './conversationWorkflowContinuationIdentity';
import { createConversationColdResumeStorage } from './conversationColdResumeStorage';

/** The memories that a reconstruction which was not saved would have named. */
function memoriesOf(reconstruction: JsonObject) {
  const { registry, evidenceBatches } = reconstruction as unknown as {
    registry?: EvidenceRegistrySnapshot;
    evidenceBatches?: readonly EvidenceBatch[];
  };
  return readMemories(registry?.entries ?? [], evidenceBatches ?? []);
}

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
    try {
      const sourceEpoch = await store.sourceEpoch();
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
      // this says which memories that input can hold, before the request stops.
      const memories = reconstruction
        ? memoriesOf(reconstruction)
        : memoriesReadBefore(error);
      if (memories.length)
        await database.execute(
          `UPDATE conversation_workflow_resumes
          SET boundary = json_set(boundary, '$.readMemories', json(?))
          WHERE request_id = ? AND attempt = ? AND checkpoint_id = ?`,
          [
            JSON.stringify(memories),
            identity.requestId,
            input.attempt,
            input.checkpointId,
          ],
        );
      throw error;
    }
  };
}
