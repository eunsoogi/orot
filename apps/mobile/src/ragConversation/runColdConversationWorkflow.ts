import {
  conversationResumeCheckpoint,
  matchesConversationResumeInput,
  conversationResumeEvidence,
  conversationResumeJournal,
  conversationResumeConsentRetirement,
  conversationResumeClaimValidation,
  resumeCheckResult,
} from './conversationWorkflowResumeStages';
import { continueClaimedConversationWorkflow } from './continueClaimedConversationWorkflow';
import { coldConversationActionCapture } from '../storage/coldConversationActionCapture';
import { interruptColdConversationAttempt } from '../storage/interruptColdConversationAttempt';
import {
  isMultiAgentCheckpointResumable,
  isMultiAgentWorkflowRunnable,
  type EvidenceBatch,
  type MultiAgentCheckpointState,
  type MultiAgentInvocation,
  type MultiAgentWorkflowOptions,
} from '@orot/agent-runtime';
import type { SqlDatabase } from '@orot/storage';
import type { JsonObject, JsonValue } from '@orot/model-runtime';
import type { ConversationColdResumeDescriptor } from '../storage/conversationColdResumeDescriptor';
import { createConversationColdResumeStorage } from '../storage/conversationColdResumeStorage';
import { isSafeConversationResumePhase } from '../storage/conversationWorkflowResumeBoundary';
import { journalVerifiedConversationDecisions } from './journalVerifiedConversationDecisions';

/** A fresh app factory supplies live adapters, never a stored provider, grant, or original send callback.
 * This runner activates the existing request once and invokes only its original graph thread. */
export async function runColdConversationWorkflow<T>(input: {
  /** Ends with `ready` where a tap would claim the saved point. */
  checkOnly?: true;
  database: SqlDatabase;
  descriptor: ConversationColdResumeDescriptor;
  options: MultiAgentWorkflowOptions<T>;
  invocation: MultiAgentInvocation;
  validateSelection(signal: AbortSignal): Promise<void>;
  capture(batches: readonly EvidenceBatch[]): Promise<JsonObject>;
  onSteeringReady?: import('./conversationObserver').RagConversationObserver['onSteeringReady'];
  onClaim?(): void;
  onAdmittedContext?(context: JsonValue | undefined): void;
}) {
  const { database, descriptor: d, options } = input;
  const signal = input.invocation.signal ?? new AbortController().signal;
  const store = createConversationColdResumeStorage(database);
  const source = conversationResumeCheckpoint(database, d);
  const { checkpointer, config } = source;
  const tuple = await checkpointer.getTuple(config);
  const state = tuple?.checkpoint.channel_values as
    MultiAgentCheckpointState | undefined;
  if (
    signal.aborted ||
    !tuple ||
    tuple.checkpoint.id !== d.checkpointId ||
    !state ||
    state.terminal !== false ||
    state.pendingOperation ||
    !Array.isArray(state.evidenceReferences) ||
    !isSafeConversationResumePhase(state) ||
    !matchesConversationResumeInput(options, d)
  )
    throw new Error('Original cold workflow unavailable.');
  const cache = conversationResumeEvidence(options, d);
  const operationJournal = await conversationResumeJournal(
    database,
    d,
    options,
    signal,
  );
  const durable = {
    ...cache,
    checkpointer,
    operationJournal,
    journalVerifiedModelDecisions:
      journalVerifiedConversationDecisions(options),
  };
  if (!isMultiAgentCheckpointResumable(state, durable))
    throw new Error('Cold checkpoint cannot resume under the current runtime.');
  const validate = conversationResumeClaimValidation({
    options,
    descriptor: d,
    signal,
    source,
    checkpoint: tuple.checkpoint,
    validateSelection: () => input.validateSelection(signal),
  });
  // A claim uses the point up. Ask first what the run itself would refuse.
  if (!isMultiAgentWorkflowRunnable({ ...options, ...durable }))
    throw new Error('Cold workflow cannot run under the current runtime.');
  if (input.checkOnly) return resumeCheckResult(validate);
  const claim = await store.claim(d, signal, validate);
  try {
    await input.validateSelection(signal);
    if (signal.aborted) throw new Error('Cold workflow cancelled.');
    // The normalized in-memory context is safe to tag only after this
    // original request's exclusive claim and fresh selection validation.
    input.onAdmittedContext?.(cache.context);
    input.onClaim?.();
    if (operationJournal.steering)
      input.onSteeringReady?.(operationJournal.steering);
    const continued = {
      ...durable,
      ...conversationResumeConsentRetirement(
        database,
        d,
        options,
        claim.attempt,
      ),
      beforeLocalAction: coldConversationActionCapture({
        database,
        descriptor: d,
        checkpointer,
        options,
        attempt: claim.attempt,
        snapshot: cache.snapshotEvidence,
        capture: input.capture,
      }),
    };
    return await continueClaimedConversationWorkflow({
      database,
      descriptor: d,
      runnerInput: input,
      options,
      workflowOptions: continued,
      signal,
      config,
      checkpointer,
      claim,
      cache,
    });
  } catch (error) {
    await interruptColdConversationAttempt(database, d.manifest, claim.attempt);
    throw error;
  }
}
