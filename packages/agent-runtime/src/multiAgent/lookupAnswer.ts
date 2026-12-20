import type { LanguageModelRequest } from '@orot/model-runtime';
import { executionLimit } from './executionLimits';
import type { ModelCallOutcome, ModelTextObserver } from './modelCall';
import { callModelWithEvidenceFreshness, revalidateCurrentEvidence } from './modelCallFreshness';
import {
  canceled,
  reportProgress,
  reportTaskStreamEvent,
  type RuntimeContext,
} from './runtimeContext';
import type { WorkflowState } from './state';
import type { VerifiedModelReplay } from './verifiedModelReplay';

/** The response is private until it passes the normal terminal checks. */
const observe: ModelTextObserver = Object.assign(() => {}, { watchLookupAnswer: true as const });

/** An on-device answer stays private until validated, as before the shared limits.
 * Every other route keeps the live preview that its declarations already allow. */
function watched<T>(context: RuntimeContext<T>, display?: ModelTextObserver) {
  const { execution, provider } = context.options;
  if (!display || (!execution.remoteProcessing && provider.capabilities.processing === 'on-device'))
    return undefined;
  return Object.assign((event: Parameters<ModelTextObserver>[0]) => display(event), {
    ...display,
    watchLookupAnswer: true as const,
  });
}

const stalled = (outcome: ModelCallOutcome | undefined) =>
  outcome?.status === 'unavailable' && outcome.errorCode === 'response_stalled';

/** Match the answer to a current validated local read, never a mutation or initial
 * proposal. The route qualifies by its declared limits, not by name or location:
 * consent and the recipient are checked again on every call. */
export function isLookupAnswer<T>(context: RuntimeContext<T>, offered: LanguageModelRequest) {
  const { options } = context;
  const { provider } = options;
  if (
    !options.watchLookupAnswer ||
    options.photoInput ||
    !provider.capabilities.lookupAnswerWatchdog ||
    !provider.capabilities.streaming ||
    !provider.stream ||
    options.task.nativeToolResultMode !== 'evidence_references' ||
    context.pendingNativeToolCallId ||
    !context.nativeToolMessages?.length
  )
    return false;
  const result = offered.messages.at(-1);
  const assistant = offered.messages.at(-2);
  if (result?.role !== 'tool' || assistant?.role !== 'assistant') return false;
  const call = assistant.toolCalls?.find((candidate) => candidate.id === result.toolCallId);
  return options.tools.some(
    (tool) => tool.id === call?.name && tool.execution === 'local_read_only',
  );
}

export async function callLookupAnswer<T>(
  context: RuntimeContext<T>,
  state: WorkflowState,
  offered: LanguageModelRequest,
  request: LanguageModelRequest,
  replay?: VerifiedModelReplay,
  /** The visible preview of this turn, and a fresh one for the retry. */
  display?: { readonly current?: ModelTextObserver; next(): ModelTextObserver | undefined },
): Promise<{ outcome: ModelCallOutcome | undefined; state: WorkflowState; recovered?: never }> {
  const shown = watched(context, display?.current);
  const first = await callModelWithEvidenceFreshness(context, offered, shown ?? observe, replay);
  // A stopped answer leaves no partial text on screen: clear it as the stop returns.
  if (shown && stalled(first)) reportTaskStreamEvent(context, { type: 'started' });
  if (context.midTurnSteeringBudget?.used) state = { ...state, modelCalls: state.modelCalls + 1 };
  context.midTurnSteeringBudget = undefined;
  if (
    !stalled(first) ||
    context.lookupReplyRetried ||
    state.modelCalls >= executionLimit(state.budget, 'maxModelCalls')
  )
    return { outcome: first, state };

  if (context.signal.aborted) {
    canceled(context);
    return { outcome: undefined, state };
  }
  if (!(await revalidateCurrentEvidence(context, 'not_started')))
    return { outcome: undefined, state };
  context.lookupReplyRetried = true;
  state = { ...state, modelCalls: state.modelCalls + 1 };
  reportProgress(context, { type: 'model_started', phase: 'revised_response' });
  // The base messages already carry the checked batch. Omit native handoffs and tools:
  // the retry starts a fresh session and cannot request another read or action.
  const again = shown && watched(context, display?.next());
  const retry = await callModelWithEvidenceFreshness(context, request, again || observe, replay);
  const toolCall = retry?.status === 'response' && retry.response.toolCalls.length > 0;
  if (again && (toolCall || stalled(retry))) reportTaskStreamEvent(context, { type: 'started' });
  if (toolCall) return { outcome: { status: 'unavailable', errorCode: 'response_stalled' }, state };
  if (retry?.status === 'unavailable' && retry.errorCode === 'internal_error')
    return { outcome: first, state };
  return { outcome: retry, state };
}
