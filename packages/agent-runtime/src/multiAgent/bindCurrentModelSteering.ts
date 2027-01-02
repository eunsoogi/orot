import type { LanguageModelRequest } from '@orot/model-runtime';
import type { RuntimeContext } from './runtimeContext';
import type { WorkflowOperationJournal } from './workflowOperationJournal';

/** Bind the current steering store after asynchronous offer preparation. A refused
 * binding is never a silently successful steering acknowledgement. */
export async function bindCurrentModelSteering<TResult>(
  context: RuntimeContext<TResult>,
  journal: WorkflowOperationJournal,
  operationId: string,
  request: LanguageModelRequest,
) {
  const steering =
    context.modelCallPurpose === 'preview_review' || context.correctingNativeRead
      ? undefined
      : journal.steering;
  if (!steering) return { request };
  const bound = await steering.bind(operationId, request);
  return bound && { request: bound, steering };
}
