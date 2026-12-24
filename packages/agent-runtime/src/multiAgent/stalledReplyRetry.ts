import { executionLimit } from './executionLimits';
import type { ModelCallOutcome } from './modelCall';
import { revalidateCurrentEvidence } from './modelCallFreshness';
import { canceled, type RuntimeContext } from './runtimeContext';
import type { WorkflowState } from './state';

export const isStalledReply = (outcome: ModelCallOutcome | undefined) =>
  outcome?.status === 'unavailable' && outcome.errorCode === 'response_stalled';

/** One more request for a reply that stopped moving forward: once per run, inside the
 * original call budget, and only while the run and its evidence are still current. */
export async function reserveStalledReplyRetry<T>(
  context: RuntimeContext<T>,
  state: WorkflowState,
  first: ModelCallOutcome | undefined,
): Promise<{ status: 'keep' | 'ended' } | { status: 'retry'; state: WorkflowState }> {
  if (
    !isStalledReply(first) ||
    context.lookupReplyRetried ||
    state.modelCalls >= executionLimit(state.budget, 'maxModelCalls')
  )
    return { status: 'keep' };
  if (context.signal.aborted) {
    canceled(context);
    return { status: 'ended' };
  }
  if (!(await revalidateCurrentEvidence(context, 'not_started'))) return { status: 'ended' };
  context.lookupReplyRetried = true;
  return { status: 'retry', state: { ...state, modelCalls: state.modelCalls + 1 } };
}
