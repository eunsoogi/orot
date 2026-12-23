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

const isStalled = (outcome: ModelCallOutcome | undefined) =>
  outcome?.status === 'unavailable' && outcome.errorCode === 'response_stalled';

/** A report reply that stopped moving forward is asked once more in a fresh session,
 * as a lookup answer already is. It applies to every selected model that declares the
 * limits. The checked evidence, consent, budget and final validation do not change,
 * no text of the stopped reply is used, and a second stall ends the run. */
export async function retryStalledReport<T>(
  context: RuntimeContext<T>,
  state: WorkflowState,
  first: ModelCallOutcome | undefined,
  /** The same evidence without an unfinished native handoff. */
  request: LanguageModelRequest,
  nextObserver: () => ModelTextObserver | undefined,
  replay?: VerifiedModelReplay,
): Promise<{ outcome: ModelCallOutcome | undefined; state: WorkflowState }> {
  if (
    !isStalled(first) ||
    context.options.task.nativeEvidenceProgress !== 'until_unchanged' ||
    context.options.photoInput ||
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
  const observer = nextObserver();
  // Clear the partial text of the stopped reply before the next one starts.
  if (observer) reportTaskStreamEvent(context, { type: 'started' });
  reportProgress(context, { type: 'model_started', phase: 'revised_response' });
  const outcome = await callModelWithEvidenceFreshness(context, request, observer, replay);
  if (observer && isStalled(outcome)) reportTaskStreamEvent(context, { type: 'started' });
  const next = { ...state, modelCalls: state.modelCalls + 1 };
  // A request without tools cannot start another read or action.
  if (outcome?.status === 'response' && outcome.response.toolCalls.length && !request.tools?.length)
    return { outcome: first, state: next };
  return { outcome, state: next };
}
