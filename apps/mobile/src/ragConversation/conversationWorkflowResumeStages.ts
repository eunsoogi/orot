import {
  SqliteCheckpointSaver,
  type EvidenceBatch,
  type MultiAgentCheckpointState,
  type MultiAgentWorkflowOptions,
} from '@orot/agent-runtime';
import {
  createLangGraphCheckpointStorage,
  type SqlDatabase,
} from '@orot/storage';
import { conversationWorkflowEvidenceCache } from '../aiFeatures/integration/conversationWorkflowEvidenceCache';
import { stableJson } from '../aiFeatures/integration/evidenceUtils';
import type { ConversationColdResumeDescriptor } from '../storage/conversationColdResumeDescriptor';
import { continuationInput } from '../storage/conversationWorkflowContinuationIdentity';
import { createConversationOperationJournal } from '../storage/conversationOperationJournal';

export function conversationResumeCheckpoint(
  database: SqlDatabase,
  descriptor: ConversationColdResumeDescriptor,
) {
  const checkpointStorage = createLangGraphCheckpointStorage(database);
  const checkpointer = new SqliteCheckpointSaver(checkpointStorage);
  const config = { configurable: { thread_id: descriptor.manifest.threadId } };
  return { checkpointer, config };
}

export function matchesConversationResumeInput<T>(
  options: MultiAgentWorkflowOptions<T>,
  descriptor: ConversationColdResumeDescriptor,
): boolean {
  return (
    continuationInput(options) === descriptor.exactInput &&
    options.request === descriptor.request &&
    options.execution.operationRunId === descriptor.manifest.operationRunId
  );
}

export function conversationResumeEvidence<T>(
  options: MultiAgentWorkflowOptions<T>,
  descriptor: ConversationColdResumeDescriptor,
) {
  const cache = conversationWorkflowEvidenceCache(
    options,
    descriptor.reconstruction
      .evidenceBatches as unknown as readonly EvidenceBatch[],
  );
  if (!Array.isArray(descriptor.reconstruction.evidenceBatches))
    throw new Error('Protected evidence snapshot unavailable.');
  return cache;
}

export function conversationResumeJournal<T>(
  database: SqlDatabase,
  descriptor: ConversationColdResumeDescriptor,
  options: MultiAgentWorkflowOptions<T>,
  signal: AbortSignal,
) {
  return createConversationOperationJournal(
    database,
    { ...descriptor.manifest },
    async operation =>
      !signal.aborted &&
      continuationInput(options) === descriptor.exactInput &&
      (!operation.evidenceReferences.length ||
        (await options.revalidateEvidence(
          operation.evidenceReferences,
          signal,
        ))),
  );
}

export function conversationResumeClaimValidation<T>({
  options,
  descriptor,
  signal,
  source,
  checkpoint,
  state,
  validateSelection,
}: {
  options: MultiAgentWorkflowOptions<T>;
  descriptor: ConversationColdResumeDescriptor;
  signal: AbortSignal;
  source: ReturnType<typeof conversationResumeCheckpoint>;
  checkpoint: NonNullable<
    Awaited<ReturnType<SqliteCheckpointSaver['getTuple']>>
  >['checkpoint'];
  state: MultiAgentCheckpointState;
  validateSelection: () => Promise<void>;
}) {
  const exactCheckpoint = stableJson(checkpoint);
  return async () => {
    await validateSelection();
    const current = await source.checkpointer.getTuple(source.config);
    return (
      !signal.aborted &&
      continuationInput(options) === descriptor.exactInput &&
      stableJson(current?.checkpoint) === exactCheckpoint &&
      (!state.evidenceReferences.length ||
        (await options.revalidateEvidence(state.evidenceReferences, signal)))
    );
  };
}

/** The checks of a claim without the claim. */
export async function resumeCheckResult(validate: () => Promise<boolean>) {
  if (!(await validate()))
    throw new Error('Cold workflow changed since it was saved.');
  return { status: 'ready' as const };
}
