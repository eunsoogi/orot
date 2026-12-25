import type { LanguageModelRequest } from '@orot/model-runtime';
import type { ModelCallOutcome, ModelTextObserver } from './modelCall';
import { callModelWithEvidenceFreshness } from './modelCallFreshness';
import type { RuntimeContext } from './runtimeContext';
import type { WorkflowState } from './state';
import type { VerifiedModelReplay } from './verifiedModelReplay';

/** Every selected model shows its answer while it is written, when the task and
 * the adapter can project it. The final answer still passes the terminal checks. */
const lookupObserver = (display?: ModelTextObserver): ModelTextObserver =>
  Object.assign((event: Parameters<ModelTextObserver>[0]) => display?.(event), {
    ...display,
    lookupAnswer: true as const,
  });

/** Match the answer to a current validated local read, never a mutation or initial
 * proposal. Consent and the recipient are checked again on every call. */
export function isLookupAnswer<T>(context: RuntimeContext<T>, offered: LanguageModelRequest) {
  const { options } = context;
  const { provider } = options;
  if (
    !options.lookupAnswer ||
    options.photoInput ||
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

/** One request without a time limit: it ends when the model answers, the person
 * stops it or a real error arrives. */
export async function callLookupAnswer<T>(
  context: RuntimeContext<T>,
  state: WorkflowState,
  offered: LanguageModelRequest,
  replay?: VerifiedModelReplay,
  display?: ModelTextObserver,
): Promise<{ outcome: ModelCallOutcome | undefined; state: WorkflowState; recovered?: never }> {
  const outcome = await callModelWithEvidenceFreshness(
    context,
    offered,
    lookupObserver(display),
    replay,
  );
  if (context.midTurnSteeringBudget?.used) state = { ...state, modelCalls: state.modelCalls + 1 };
  context.midTurnSteeringBudget = undefined;
  return { outcome, state };
}
