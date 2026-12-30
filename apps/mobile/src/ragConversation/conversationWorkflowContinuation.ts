import {
  conversationCheckpointPauseReason,
  type ConversationCheckpointPauseReason,
} from './conversationCheckpointInterruption';
import {
  type EvidenceBatch,
  createMultiAgentPauseController,
  runMultiAgentWorkflow,
  type MultiAgentInvocation,
  type MultiAgentRunResult,
  type MultiAgentWorkflowOptions,
} from '@orot/agent-runtime';
import { conversationWorkflowEvidenceCache } from '../aiFeatures/integration/conversationWorkflowEvidenceCache';
import { bindConversationProviderExecution } from '../aiFeatures/integration/observeConversationProviderExecution';
import { inheritLivePossibilityAttempt } from '../conversationTools/possibilityOriginalReceipt';
import type {
  ConversationGraphBackgroundStatus,
  RagConversationObserver,
} from './conversationObserver';
import { journalVerifiedConversationDecisions } from './journalVerifiedConversationDecisions';

export type ConversationGraphInvocation = MultiAgentInvocation &
  Pick<RagConversationObserver, 'backgroundStatusForLease'>;
type StatusFactory = ConversationGraphInvocation['backgroundStatusForLease'];

/** Each graph invocation receives closed callbacks from its own acquired lease. Only an open
 * decision outlives one, and it moves to the lease that is acquired on return. */
function runOwnedGraph<T>(
  options: MultiAgentWorkflowOptions<T>,
  invocation: MultiAgentInvocation,
  lease: { readonly status?: ConversationGraphBackgroundStatus },
) {
  if (!lease.status || invocation.signal?.aborted)
    return runMultiAgentWorkflow(options, invocation);
  return runMultiAgentWorkflow(
    {
      ...options,
      provider: bindConversationProviderExecution(options.provider, signal =>
        lease.status?.onProviderExecution?.(signal),
      ),
      onAcceptedSearch(event) {
        try {
          lease.status?.onAcceptedSearch?.(event);
        } finally {
          options.onAcceptedSearch?.(event);
        }
      },
    },
    {
      ...invocation,
      onToolEvent(event) {
        try {
          lease.status?.onBackgroundTool?.(event);
        } finally {
          invocation.onToolEvent?.(event);
        }
      },
    },
  );
}

/** UI binding is explicit and lifetime-scoped. A process restart cannot silently recreate this owner. */
export interface ConversationWorkflowContinuation {
  readonly evidenceRefusal?: import('../aiFeatures/integration/evidenceRefusal').EvidenceRefusal;
  readonly liveScopedAuthority?: import('../storage/liveScopedJournalAuthority').LiveScopedJournalAuthority;
  readonly validateSelection?: (signal: AbortSignal) => Promise<void>;
  readonly bindPause: (requestPause: () => void) => void;
  /** Keeps a decision open that no saved copy could continue, until the app is back. */
  readonly keepDecisionOpen?: () => Promise<boolean>;
  readonly waitForContinue: (
    reason?: ConversationCheckpointPauseReason,
  ) => Promise<boolean>;
  readonly persisted: {
    readonly checkpointer: NonNullable<
      MultiAgentWorkflowOptions['checkpointer']
    >;
    readonly threadId: string;
    readonly beforeLocalAction?: MultiAgentWorkflowOptions['beforeLocalAction'];
    readonly operationJournal?: import('@orot/agent-runtime').WorkflowOperationJournal;
    initialize(
      options: MultiAgentWorkflowOptions<unknown>,
      signal: AbortSignal,
      snapshotEvidence?: () => readonly EvidenceBatch[],
      authority?: import('../storage/liveScopedJournalAuthority').LiveScopedJournalAuthority,
    ): Promise<void>;
    paused(
      checkpoint: Extract<
        MultiAgentRunResult<unknown>,
        { status: 'paused' }
      >['checkpoint'],
      reason?: ConversationCheckpointPauseReason,
    ): Promise<void>;
    claim(signal: AbortSignal): Promise<void>;
    /** True only when storage proves that a record changed or was deleted. */
    sourcesChanged?(): Promise<boolean>;
  };
}

/** Invoke the same durable LangGraph thread; never call the original send pipeline or replay tool events. */
export async function runContinuableConversationWorkflow<T>(
  requested: MultiAgentWorkflowOptions<T>,
  invocation: MultiAgentInvocation,
  continuation?: ConversationWorkflowContinuation,
  background?: StatusFactory,
): Promise<MultiAgentRunResult<T>> {
  if (!continuation)
    return runOwnedGraph(requested, invocation, {
      status: invocation.signal?.aborted ? undefined : background?.(),
    });
  const options = continuation.evidenceRefusal?.watch(requested) ?? requested;
  const signal = invocation.signal ?? new AbortController().signal;
  const original = conversationWorkflowEvidenceCache(options);
  inheritLivePossibilityAttempt(
    options.context,
    original.context,
    options.request,
    signal,
  );
  await continuation.persisted.initialize(
    options as MultiAgentWorkflowOptions<unknown>,
    signal,
    original.snapshotEvidence,
    continuation.liveScopedAuthority,
  );
  const durable = {
    ...original,
    checkpointer: continuation.persisted.checkpointer,
    operationJournal: continuation.persisted.operationJournal,
    journalVerifiedModelDecisions:
      journalVerifiedConversationDecisions(options),
    beforeLocalAction: continuation.persisted.beforeLocalAction,
  };
  try {
    while (!signal.aborted) {
      const { keepDecisionOpen } = continuation;
      const lease = { status: background?.() };
      const pause = createMultiAgentPauseController(
        keepDecisionOpen &&
          (async () => {
            const returned = await keepDecisionOpen();
            if (returned) lease.status = background?.();
            return returned;
          }),
      );
      continuation.bindPause(() => pause.requestPause());
      const result = await runOwnedGraph(
        durable,
        {
          ...invocation,
          signal,
          pause,
          config: {
            configurable: { thread_id: continuation.persisted.threadId },
          },
        },
        lease,
      );
      if (result.status !== 'paused') return result;
      const reason =
        result.pauseReason ??
        conversationCheckpointPauseReason(
          result.checkpoint.awaitingAuthorization,
        );
      await continuation.persisted.paused(result.checkpoint, reason);
      if (signal.aborted || !(await continuation.waitForContinue(reason)))
        return result;
      // Atomic ownership and live session/source/approval fences precede every resumed dispatch.
      await continuation.validateSelection?.(signal);
      await continuation.persisted.claim(signal);
      await continuation.validateSelection?.(signal);
    }
    // A hard OS cancellation must follow the normal non-resumable abort path, not pretend to be a pause.
    return runMultiAgentWorkflow(durable, {
      ...invocation,
      config: { configurable: { thread_id: continuation.persisted.threadId } },
    });
  } finally {
    await continuation.persisted.operationJournal?.disposeLiveScope?.();
  }
}
