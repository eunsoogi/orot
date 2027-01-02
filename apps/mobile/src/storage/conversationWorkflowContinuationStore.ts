import { conversationCheckpointPauseReason } from '../ragConversation/conversationCheckpointInterruption';
import {
  conversationPreparedActionCapture,
  exclusiveConversationTransition,
  latestConversationCheckpoint,
  checkpointValuesMatch,
} from './conversationPreparedActionCapture';
import type { ConversationContinuationCapture } from './conversationContinuationCapture';
import {
  isSafeConversationResumePhase,
  type ConversationResumeBoundary,
} from './conversationWorkflowResumeBoundary';
import {
  SqliteCheckpointSaver,
  type MultiAgentCheckpointState,
  type MultiAgentWorkflowOptions,
} from '@orot/agent-runtime';
import {
  createLangGraphCheckpointStorage,
  type SqlDatabase,
  type SqlExecutor,
} from '@orot/storage';
import { stableJson } from '../aiFeatures/integration/evidenceUtils';
import type { ConversationWorkflowContinuation } from '../ragConversation/conversationWorkflowContinuation';
import {
  ReadRecordDeletedError,
  readRecordDeleted,
} from './conversationWaitingReads';
import { createConversationArtifactStorage } from './conversationArtifactStorage';
import {
  createConversationWorkflowResumeStorage,
  type ConversationResumeManifest,
} from './conversationWorkflowResumeStorage';
import { createConversationOperationJournal } from './conversationOperationJournal';
import { setupConversationWorkflowCheckpointGuards } from './conversationWorkflowCheckpointGuards';
import {
  continuationInput,
  continuationManifest,
  type ConversationContinuationIdentity,
} from './conversationWorkflowContinuationIdentity';
/** Protected storage only; cached invocation/evidence belongs to this live owner, never reconstructed after restart. */
export async function createConversationWorkflowContinuationStore(
  database: SqlDatabase,
  identity: ConversationContinuationIdentity,
  capture?: ConversationContinuationCapture,
  actionCapture?: ConversationContinuationCapture,
): Promise<ConversationWorkflowContinuation['persisted']> {
  const artifacts = createConversationArtifactStorage(database);
  await artifacts.currentGeneration();
  const checkpointStorage = createLangGraphCheckpointStorage(database);
  await checkpointStorage.ensureSchema();
  const checkpointer = new SqliteCheckpointSaver(checkpointStorage);
  const threadId = `conversation-resume:${identity.requestId}`;
  const config = { configurable: { thread_id: threadId } };
  let original: MultiAgentWorkflowOptions<unknown> | undefined;
  let snapshotEvidence:
    (() => readonly import('@orot/agent-runtime').EvidenceBatch[]) | undefined;
  let exactInput = '';
  let submittedInput: unknown;
  let manifest: ConversationResumeManifest | undefined;
  let saved: MultiAgentCheckpointState | undefined;
  let checkpointId = '';
  let checkpointBytes = '';
  let attempt = 0;
  const exclusive = exclusiveConversationTransition();
  let operationJournal:
    Awaited<ReturnType<typeof createConversationOperationJournal>> | undefined;
  let claimSignal: AbortSignal | undefined;
  async function validate(
    sql: SqlExecutor,
    m: ConversationResumeManifest,
    id: string,
  ) {
    if (
      !original ||
      !saved ||
      !claimSignal ||
      claimSignal.aborted ||
      id !== checkpointId ||
      continuationInput(original) !== exactInput
    )
      return false;
    const request = (
      await sql.execute(
        'SELECT question, input_json FROM conversation_requests WHERE id = ? AND session_id = ? AND session_version = ?',
        [m.requestId, m.sessionId, m.sessionVersion],
      )
    ).rows[0];
    if (
      !request ||
      request.question !== original.request ||
      request.input_json !== submittedInput
    )
      return false;
    const latestRow = (
      await sql.execute(
        `SELECT checkpoint_id FROM langgraph_checkpoints
      WHERE thread_id = ? AND checkpoint_ns = '' ORDER BY checkpoint_id DESC LIMIT 1`,
        [threadId],
      )
    ).rows[0];
    return latestRow?.checkpoint_id === id;
  }
  const store = createConversationWorkflowResumeStorage(
    database,
    async () => {},
    validate,
  );
  return {
    checkpointer,
    threadId,
    beforeLocalAction: conversationPreparedActionCapture(
      checkpointer,
      threadId,
      () => ({
        original,
        attempt,
        submittedInput,
        evidenceBatches: snapshotEvidence?.(),
      }),
      actionCapture,
    ),
    get operationJournal() {
      return operationJournal;
    },
    async initialize(options, signal, snapshot) {
      if (original) throw new Error('Continuation already initialized.');
      const input = (
        await database.execute(
          'SELECT question, input_json FROM conversation_requests WHERE id = ? AND session_id = ? AND session_version = ?',
          [identity.requestId, identity.sessionId, identity.sessionVersion],
        )
      ).rows[0];
      if (!input || input.question !== options.request)
        throw new Error('Original conversation input changed.');
      submittedInput = input.input_json;
      original = options;
      snapshotEvidence = snapshot;
      exactInput = continuationInput(options);
      manifest = continuationManifest(identity, threadId, options);
      await store.register(manifest);
      await setupConversationWorkflowCheckpointGuards(database);
      if (!signal || signal.aborted)
        throw new Error('Continuation signal unavailable.');
      operationJournal = await createConversationOperationJournal(
        database,
        { ...identity, operationRunId: options.execution.operationRunId },
        () => !signal.aborted && continuationInput(options) === exactInput,
      );
    },
    captureDeletedConsentRetirement() {
      const owner = manifest;
      const currentAttempt = attempt;
      return async () => {
        if (owner) await store.refuseDeletedConsent(owner, currentAttempt);
      };
    },
    async paused(checkpoint, reason) {
      await exclusive(async () => {
        if (
          !original ||
          !manifest ||
          checkpoint.pendingOperation ||
          checkpoint.terminal !== false ||
          checkpoint.operationRunId !== original.execution.operationRunId ||
          checkpoint.providerId !== original.execution.providerId ||
          checkpoint.modelId !== original.execution.modelId ||
          !isSafeConversationResumePhase(checkpoint)
        )
          throw new Error('Workflow has no safe continuation boundary.');
        const { checkpoint: actual } = await latestConversationCheckpoint(
          checkpointer,
          config,
        );
        if (!checkpointValuesMatch(checkpoint, actual.channel_values))
          throw new Error('Paused result does not match durable checkpoint.');
        saved = checkpoint;
        checkpointId = actual.id;
        checkpointBytes = stableJson(actual);
        await store.saveBoundary(
          manifest,
          {
            checkpointId,
            phase: checkpoint.phase as ConversationResumeBoundary['phase'],
            awaitingAuthorization: checkpoint.awaitingAuthorization,
            pendingOperation: false,
            terminal: false,
          },
          attempt,
        );
        await capture?.({
          options: original,
          checkpoint,
          checkpointId,
          attempt,
          submittedInput,
          evidenceBatches: snapshotEvidence?.(),
        });
        await artifacts.interruptRequest(
          identity.requestId,
          identity.sessionId,
          identity.sessionVersion,
          'interrupted',
          reason ??
            conversationCheckpointPauseReason(checkpoint.awaitingAuthorization),
        );
      });
    },
    async claim(signal?: AbortSignal) {
      await exclusive(async () => {
        if (!signal || signal.aborted)
          throw new Error('Continuation cancelled.');
        claimSignal = signal;
        if (
          !original ||
          !manifest ||
          !saved ||
          continuationInput(original) !== exactInput
        )
          throw new Error('Original continuation owner unavailable.');
        const tuple = await latestConversationCheckpoint(checkpointer, config);
        if (
          tuple.checkpoint.id !== checkpointId ||
          stableJson(tuple.checkpoint) !== checkpointBytes
        )
          throw new Error('Workflow checkpoint changed.');
        // Runtime reauthorizes the exact outgoing payload after this transition.
        const claim = await store.claim(manifest, checkpointId, async sql => {
          if (signal.aborted) throw new Error('Continuation cancelled.');
          if (await readRecordDeleted(sql, identity.requestId))
            throw new ReadRecordDeletedError();
          await sql.execute(
            `UPDATE conversation_requests SET status = 'active', interruption_reason = NULL
            WHERE id = ? AND session_id = ? AND session_version = ? AND status = 'interrupted'`,
            [identity.requestId, identity.sessionId, identity.sessionVersion],
          );
        });
        attempt = claim.attempt;
      });
    },
  };
}
export { openConversationWorkflowContinuationStore } from './openConversationWorkflowContinuationStore';
