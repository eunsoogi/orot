import type { LanguageModelRequest } from '@orot/model-runtime';
import { executionLimit } from './executionLimits';
import type { ModelCallOutcome, ModelTextObserver } from './modelCall';
import { callModelWithEvidenceFreshness, revalidateCurrentEvidence } from './modelCallFreshness';
import { canceled, reportProgress, type RuntimeContext } from './runtimeContext';
import type { WorkflowState } from './state';
import type { VerifiedModelReplay } from './verifiedModelReplay';

/** The response is private until it passes the normal terminal checks. */
const observe: ModelTextObserver = Object.assign(() => {}, { watchLookupAnswer: true as const });

/** Match the current validated local read, never a mutation, remote call or initial proposal. */
export function isLocalLookupAnswer<T>(context: RuntimeContext<T>, offered: LanguageModelRequest) {
  const { options } = context;
  const { provider } = options;
  if (
    !options.watchLookupAnswer ||
    options.execution.remoteProcessing ||
    options.photoInput ||
    provider.capabilities.processing !== 'on-device' ||
    !provider.capabilities.lookupAnswerWatchdog ||
    !provider.capabilities.streaming ||
    provider.capabilities.structuredOutputStreaming === false ||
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
): Promise<{ outcome: ModelCallOutcome | undefined; state: WorkflowState; recovered?: never }> {
  const first = await callModelWithEvidenceFreshness(context, offered, observe, replay);
  if (context.midTurnSteeringBudget?.used) state = { ...state, modelCalls: state.modelCalls + 1 };
  context.midTurnSteeringBudget = undefined;
  if (
    first?.status !== 'unavailable' ||
    first.errorCode !== 'response_stalled' ||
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
  const retry = await callModelWithEvidenceFreshness(context, request, observe, replay);
  if (retry?.status === 'response' && retry.response.toolCalls.length)
    return { outcome: { status: 'unavailable', errorCode: 'response_stalled' }, state };
  if (retry?.status === 'unavailable' && retry.errorCode === 'internal_error')
    return { outcome: first, state };
  return { outcome: retry, state };
}
