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
  isMultiAgentWorkflowRunnable,
  preparePendingActionRecovery,
  type EvidenceBatch,
  type MultiAgentCheckpointState,
  type MultiAgentInvocation,
  type MultiAgentWorkflowOptions,
} from '@orot/agent-runtime';
import type { SqlDatabase } from '@orot/storage';
import type { JsonObject } from '@orot/model-runtime';
import { stableJson } from '../aiFeatures/integration/evidenceUtils';
import type { ConversationColdResumeDescriptor } from '../storage/conversationColdResumeDescriptor';
import { createConversationActionRecoveryClaim } from '../storage/conversationActionRecoveryClaim';
import type { CommittedActionRecoveryDescriptor } from '../storage/validateCommittedActionRecovery';
import type { ConversationProcessIdentity } from './conversationProcessIdentity';
import { journalVerifiedConversationDecisions } from './journalVerifiedConversationDecisions';

/** Dedicated committed-action recovery. A different verified native process and an
 * atomic domain receipt are mandatory; the interrupted mutation adapter is replaced
 * by a one-use read-only result before invoking the original LangGraph thread. */
export async function runCommittedActionConversationWorkflow<T>(input: {
  /** Ends with `ready` where a tap would claim the saved point. */
  checkOnly?: true;
  database: SqlDatabase;
  descriptor: ConversationColdResumeDescriptor;
  actionRecovery: {
    descriptor: CommittedActionRecoveryDescriptor;
    process: ConversationProcessIdentity;
  };
  options: MultiAgentWorkflowOptions<T>;
  invocation: MultiAgentInvocation;
  validateSelection(signal: AbortSignal): Promise<void>;
  capture(batches: readonly EvidenceBatch[]): Promise<JsonObject>;
  onSteeringReady?: import('./conversationObserver').RagConversationObserver['onSteeringReady'];
  onClaim?(): void;
}) {
  const { database, descriptor: d, options } = input;
  const signal = input.invocation.signal ?? new AbortController().signal;
  const store = createConversationActionRecoveryClaim(database);
  const source = conversationResumeCheckpoint(database, d);
  const { checkpointer, config } = source;
  const tuple = await checkpointer.getTuple(config);
  const state = tuple?.checkpoint.channel_values as
    MultiAgentCheckpointState | undefined;
  if (
    signal.aborted ||
    stableJson(d) !==
      stableJson(input.actionRecovery.descriptor.stage.reconstruction) ||
    !tuple ||
    tuple.checkpoint.id !== d.checkpointId ||
    !state ||
    state.terminal !== false ||
    state.pendingOperation?.kind !== 'tool' ||
    !Array.isArray(state.evidenceReferences) ||
    state.phase !== 'local_action' ||
    !matchesConversationResumeInput(options, d)
  )
    throw new Error('Original cold workflow unavailable.');
  const cache = conversationResumeEvidence(options, d);
  const validate = conversationResumeClaimValidation({
    options,
    descriptor: d,
    signal,
    source,
    checkpoint: tuple.checkpoint,
    validateSelection: () => input.validateSelection(signal),
  });
  if (!isMultiAgentWorkflowRunnable(options))
    throw new Error('Cold workflow cannot run under the current runtime.');
  if (input.checkOnly) return resumeCheckResult(validate);
  const claim = await store.claim(
    input.actionRecovery.descriptor,
    input.actionRecovery.process,
    signal,
    validate,
  );
  try {
    await input.validateSelection(signal);
    if (signal.aborted) throw new Error('Cold workflow cancelled.');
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
      // Committed-action cold recovery continues the same workflow thread and must
      // keep unverified API-key reply prose out of durable journal and tool history.
      journalVerifiedModelDecisions:
        journalVerifiedConversationDecisions(options),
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
        recoveredOperation: state.pendingOperation!.operationKey,
      }),
    };
    const recovered = await preparePendingActionRecovery(
      state,
      durable,
      signal,
      cache.rememberRecoveredResult,
    );
    if (!recovered || signal.aborted)
      throw new Error('Committed action could not be verified.');

    input.onClaim?.();
    if (operationJournal.steering)
      input.onSteeringReady?.(operationJournal.steering);
    // Recovery authorization is bound to the verified options object.
    return await continueClaimedConversationWorkflow({
      database,
      descriptor: d,
      runnerInput: input,
      options,
      workflowOptions: recovered,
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
