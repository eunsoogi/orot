import type { JsonObject } from '@orot/model-runtime';
import type { MultiAgentWorkflowOptions } from './contracts';
import {
  bindOwnedLiveConversationTools,
  sameLiveDelegation,
  type LiveDelegation,
  type LiveToolBatch,
  type LiveToolCall,
} from './ownedLiveConversationTools';
import { nativeToolMessagesForRequest } from './nativeTools';
import { makeGraph } from './workflowGraph';
import { initialState, validBudget, validIdentity } from './workflowSupport';
import { createWorkflowRunControl } from './workflowRunControl';
import { observeUntilAbort } from './operationObservation';
import type { RuntimeContext } from './runtimeContext';
import {
  consumeStoredTarget,
  issuedStoredTarget,
  matchesStoredTarget,
  type StoredTargetRequest,
} from './ownedLiveStoredTarget';
import type { WorkflowState } from './state';

type FinalizedRequestIdentity = LiveDelegation & Readonly<{ socketEpoch: string; inputId: string }>;

// Only the context-free path may omit the finalized input identity.
type ExecutionOwner = LiveDelegation &
  Partial<Pick<FinalizedRequestIdentity, 'socketEpoch' | 'inputId'>>;

function sameFinalizedRequest(first: FinalizedRequestIdentity, second: ExecutionOwner) {
  return (
    sameLiveDelegation(first, second) &&
    first.socketEpoch === second.socketEpoch &&
    first.inputId === second.inputId
  );
}

type FinalizedRequest = Readonly<{
  kind: 'app-finalized';
  owner: FinalizedRequestIdentity;
  request: string;
  current(): boolean;
}>;

const finalizedRequests = new WeakSet<FinalizedRequest>();

/** Called by the trusted app owner after it finalizes the current user input.
 * Socket captions and model tool arguments can never issue this receipt. */
export function bindOwnedLiveFinalizedRequest(input: {
  readonly kind: 'confirmed-user-request';
  readonly owner: FinalizedRequestIdentity;
  readonly request: string;
  readonly signal: AbortSignal;
  readonly activeRequest: () => FinalizedRequestIdentity | undefined;
}): FinalizedRequest | undefined {
  const { request, signal, activeRequest } = input;
  const owner = Object.freeze({ ...input.owner });
  // Re-read the app-owned request after dispatch or approval has yielded.
  const current = () => {
    if (signal.aborted) return false;
    const active = activeRequest();
    return !signal.aborted && active !== undefined && sameFinalizedRequest(owner, active);
  };
  if (
    input.kind !== 'confirmed-user-request' ||
    !request.trim() ||
    !owner.socketEpoch.trim() ||
    !owner.inputId.trim() ||
    !current()
  )
    return;
  const receipt: FinalizedRequest = Object.freeze({
    kind: 'app-finalized',
    owner,
    request,
    current,
  });
  finalizedRequests.add(receipt);
  return receipt;
}

export interface OwnedLiveGraphToolOptions<TResult> {
  readonly workflow: MultiAgentWorkflowOptions<TResult>;
  readonly owner: ExecutionOwner;
  readonly signal: AbortSignal;
  /** Deltas and model tool arguments cannot stand in for a finalized user request. */
  readonly utterance:
    { readonly kind: 'context-free'; current(): boolean } | FinalizedRequest | StoredTargetRequest;
  readonly current: () => boolean;
  /** App admission for exact registered read adapters with separate outbound consent. */
  readonly permitsExternalRead?: (
    tool: MultiAgentWorkflowOptions<TResult>['tools'][number],
  ) => boolean;
  readonly nativeChallengeCurrent: (call: LiveToolCall) => boolean;
  readonly select: (
    declarations: readonly {
      readonly name: string;
      readonly description?: string;
      readonly parameters: JsonObject;
    }[],
    signal: AbortSignal,
  ) => Promise<LiveToolBatch | undefined>;
}

// Protected action preparation can itself open sources. Check the issued
// receipt before that work; only graph admission consumes it.
export function canPrepareLiveActions<TResult>(input: OwnedLiveGraphToolOptions<TResult>) {
  const { utterance, workflow } = input;
  const issued =
    utterance.kind === 'app-finalized'
      ? finalizedRequests.has(utterance) &&
        sameFinalizedRequest(utterance.owner, input.owner) &&
        utterance.request === workflow.request
      : utterance.kind === 'stored-target' &&
        issuedStoredTarget(utterance, input.owner) &&
        workflow.request === '';
  return issued && !input.signal.aborted && input.current() && utterance.current();
}

/** One selected Live tool runs through the stock Conversation graph, then
 * returns a local handoff. This function never sends a provider result. */
export async function runOwnedLiveGraphTool<TResult>(input: OwnedLiveGraphToolOptions<TResult>) {
  const { workflow, utterance } = input;
  const finalized = utterance.kind === 'app-finalized';
  const stored = utterance.kind === 'stored-target';
  const exactUtterance = () =>
    utterance.current() === true &&
    (finalized
      ? utterance.request === workflow.request && sameFinalizedRequest(utterance.owner, input.owner)
      : stored
        ? matchesStoredTarget(utterance, input.owner, workflow)
        : utterance.kind === 'context-free' && !workflow.actions?.length);
  if (
    input.signal.aborted ||
    !input.current() ||
    (finalized && !finalizedRequests.has(utterance)) ||
    !exactUtterance() ||
    !validIdentity(workflow, !finalized) ||
    !validBudget(workflow) ||
    !workflow.provider.capabilities.toolCalling ||
    workflow.task.nativeToolResultMode !== 'evidence_references' ||
    workflow.checkpointer ||
    workflow.operationJournal ||
    workflow.initialSearch ||
    workflow.initialEvidence.items.length ||
    workflow.initialEvidence.coverage.length ||
    workflow.initialEvidence.conflicts.length ||
    workflow.tools.some((tool) =>
      tool.execution === 'external_read_only'
        ? input.permitsExternalRead?.(tool) !== true
        : Boolean(tool.additionalModelCalls),
    )
  )
    return;
  // An approval denial or uncertain completion cannot replay this input receipt.
  if (finalized && !finalizedRequests.delete(utterance)) return;
  if (stored && !consumeStoredTarget(utterance)) return;
  const control = createWorkflowRunControl(input.signal, workflow.execution.budget.timeoutMs);
  let selected: LiveToolCall | undefined;
  const current = () =>
    !control.signal.aborted &&
    input.current() &&
    exactUtterance() &&
    (!selected || input.nativeChallengeCurrent(selected) === true);
  const assertCurrent = () => {
    if (!current()) throw new Error('The owned Live operation retired.');
  };
  const fence = async () => assertCurrent();
  const context: RuntimeContext<TResult> = {
    options: {
      ...workflow,
      actions: workflow.actions?.map((action) => ({
        ...action,
        async authorize(...args) {
          assertCurrent();
          return (await action.authorize(...args)) && current();
        },
        async execute(...args) {
          // Sidecar and ordinary actions need the same owner proof at dispatch.
          assertCurrent();
          return action.execute(...args);
        },
      })),
      // A terminal local action must keep its domain's own proof before dispatch.
      beforeLocalAction: async (state, signal) => {
        await fence();
        await workflow.beforeLocalAction?.(state, signal);
        await fence();
      },
    },
    signal: control.signal,
    timedOut: control.timedOut,
    currentEvidence: workflow.initialEvidence,
    beforeTaskInputChange: fence,
  };
  // Live selection represents the responder's one already active model slot.
  const state = { ...initialState(context.options), modelCalls: 1 };
  let currentState: WorkflowState | undefined = state;
  const bound = bindOwnedLiveConversationTools({
    context,
    state,
    owner: input.owner,
    currentState: () => currentState,
    sharedGrantCurrent: current,
    nativeChallengeCurrent: input.nativeChallengeCurrent,
  });
  try {
    const declarations = bound?.advertise();
    if (!bound || !declarations) return;
    const offered = await observeUntilAbort(
      input.select(declarations, control.signal),
      control.signal,
    );
    if (offered.kind !== 'value' || !offered.value || !current()) return;
    const batch = offered.value;
    const admitted = await bound.accept(batch);
    if (admitted.status !== 'selected') return;
    selected = Object.freeze({ ...batch.calls[0]! });
    if (!current()) return;
    currentState = undefined;
    const settled = await makeGraph(context, { endAfterOwnedTool: true }).invoke({
      ...state,
      ...admitted.handoff,
    });
    if (!current()) return;
    if (admitted.handoff.phase === 'local_action')
      return context.outcome?.status === 'result' || (!context.outcome && settled.committedAction)
        ? { status: 'local_action' as const, call: selected }
        : undefined;
    const message = nativeToolMessagesForRequest(context.nativeToolMessages).find(
      (item) => item.role === 'tool' && item.toolCallId === selected?.toolCallId,
    );
    if (context.outcome || message?.role !== 'tool') return;
    return {
      status: 'evidence_references' as const,
      call: selected,
      result: message.result,
    };
  } finally {
    bound?.retire();
    control.dispose();
  }
}
