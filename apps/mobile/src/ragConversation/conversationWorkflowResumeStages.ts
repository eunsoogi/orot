import {
  SqliteCheckpointSaver,
  type EvidenceBatch,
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
import { retireDeletedConsent } from '../aiFeatures/integration/refuseDeletedReads';
import { createConversationWorkflowResumeStorage } from '../storage/conversationWorkflowResumeStorage';

export function conversationResumeConsentRetirement<T>(
  database: SqlDatabase,
  { manifest }: ConversationColdResumeDescriptor,
  options: MultiAgentWorkflowOptions<T>,
  attempt: number,
) {
  return retireDeletedConsent(options, () =>
    createConversationWorkflowResumeStorage(
      database,
      async () => {},
      async () => false,
    ).refuseDeletedConsent(manifest, attempt),
  );
}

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
    () =>
      !signal.aborted && continuationInput(options) === descriptor.exactInput,
  );
}

export function conversationResumeClaimValidation<T>({
  options,
  descriptor,
  signal,
  source,
  checkpoint,
  validateSelection,
}: {
  options: MultiAgentWorkflowOptions<T>;
  descriptor: ConversationColdResumeDescriptor;
  signal: AbortSignal;
  source: ReturnType<typeof conversationResumeCheckpoint>;
  checkpoint: NonNullable<
    Awaited<ReturnType<SqliteCheckpointSaver['getTuple']>>
  >['checkpoint'];
  validateSelection: () => Promise<void>;
}) {
  const exactCheckpoint = stableJson(checkpoint);
  return async () => {
    await validateSelection();
    const current = await source.checkpointer.getTuple(source.config);
    return (
      !signal.aborted &&
      continuationInput(options) === descriptor.exactInput &&
      stableJson(current?.checkpoint) === exactCheckpoint
    );
  };
}

/** The checks of a claim without the claim. */
export async function resumeCheckResult(validate: () => Promise<boolean>) {
  if (!(await validate()))
    throw new Error('Cold workflow changed since it was saved.');
  return { status: 'ready' as const };
}
