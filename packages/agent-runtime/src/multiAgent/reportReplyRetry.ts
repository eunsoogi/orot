import type { LanguageModelRequest } from '@orot/model-runtime';
import type { ModelCallOutcome, ModelTextObserver } from './modelCall';
import { callModelWithEvidenceFreshness } from './modelCallFreshness';
import { reportProgress, reportTaskStreamEvent, type RuntimeContext } from './runtimeContext';
import { isStalledReply, reserveStalledReplyRetry } from './stalledReplyRetry';
import type { WorkflowState } from './state';
import type { VerifiedModelReplay } from './verifiedModelReplay';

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
  const { task, photoInput } = context.options;
  if (task.nativeEvidenceProgress !== 'until_unchanged' || photoInput)
    return { outcome: first, state };
  const reserved = await reserveStalledReplyRetry(context, state, first);
  if (reserved.status !== 'retry')
    return { outcome: reserved.status === 'keep' ? first : undefined, state };
  const observer = nextObserver();
  // Clear the partial text of the stopped reply before the next one starts.
  if (observer) reportTaskStreamEvent(context, { type: 'started' });
  reportProgress(context, { type: 'model_started', phase: 'revised_response' });
  const outcome = await callModelWithEvidenceFreshness(context, request, observer, replay);
  if (observer && isStalledReply(outcome)) reportTaskStreamEvent(context, { type: 'started' });
  // A request without tools cannot start another read or action.
  const refused =
    outcome?.status === 'response' && outcome.response.toolCalls.length && !request.tools?.length;
  return { outcome: refused ? first : outcome, state: reserved.state };
}
