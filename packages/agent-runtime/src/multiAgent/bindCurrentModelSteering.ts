import type { LanguageModelRequest } from '@orot/model-runtime';
import type { EvidenceReference } from './evidenceContracts';
import type { RuntimeContext } from './runtimeContext';
import type { WorkflowOperationJournal } from './workflowOperationJournal';

/** Bind the current steering store after asynchronous offer preparation. A lost durable
 * binding can only continue through the original journal's separate positive steering
 * and evidence proofs, never as a silently successful steering acknowledgement. */
export async function bindCurrentModelSteering<TResult>(
  context: RuntimeContext<TResult>,
  journal: WorkflowOperationJournal,
  operationId: string,
  request: LanguageModelRequest,
  evidence: readonly EvidenceReference[],
) {
  await journal.refreshRecovery?.();
  const steering =
    context.modelCallPurpose === 'preview_review' || context.correctingNativeRead
      ? undefined
      : journal.steering;
  if (!steering) return { request };
  const bound = await steering.bind(operationId, request, evidence);
  if (bound) return { request: bound, steering };
  // The storage owner has explicitly lost its recoverable prefix. The subsequent exact
  // live journal claim must prove both source and steering scope before dispatch.
  if ((await journal.refreshRecovery?.()) === false && !journal.steering) return { request };
  return undefined;
}
