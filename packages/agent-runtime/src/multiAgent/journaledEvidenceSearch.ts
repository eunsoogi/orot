import { ExternalReadOutcomeUnknownError } from './externalReadFailure';
import { settleWorkflowOperation } from './workflowOperationJournal';
import type {
  EvidenceBatch,
  EvidenceSearchOutcome,
  EvidenceSearchRequest,
  EvidenceSearchRuntime,
  EvidenceSearchTool,
} from './evidenceContracts';
import { canonicalJson, utf8ByteLength } from './protocol';
import { referencesFromBatch, validateEvidenceBatch } from './evidence';
import { observeUntilAbort } from './operationObservation';
import type { RuntimeContext } from './runtimeContext';

/** An external read whose dispatch is durable must complete or close its exact claim; it never replays. */
export function journalsEvidenceSearch<TResult>(
  context: RuntimeContext<TResult>,
  tool: EvidenceSearchTool,
): boolean {
  return Boolean(
    tool.execution === 'external_read_only' &&
    context.options.operationJournal?.loadPrepared &&
    tool.prepareAuthorizedSearch &&
    context.options.checkpointer &&
    context.pause,
  );
}

/** Query approval is separate from a durable dispatch intent; only the former may safely pause. */
export async function journaledEvidenceSearch<TResult>(
  context: RuntimeContext<TResult>,
  tool: EvidenceSearchTool,
  request: EvidenceSearchRequest,
  runtime?: EvidenceSearchRuntime,
  /** A closed gap for an explicit provider failure; it is journaled like any other result. */
  settledFailure?: (error: unknown) => EvidenceBatch | undefined,
): Promise<EvidenceSearchOutcome | { readonly status: 'paused' }> {
  const journal = context.options.operationJournal;
  if (
    !journalsEvidenceSearch(context, tool) ||
    !journal ||
    !tool.prepareAuthorizedSearch ||
    !context.pause
  ) {
    return tool.search(request, runtime);
  }
  const identity = {
    operationId: `${request.operationKey}:search`,
    input: canonicalJson({
      toolId: tool.id,
      execution: context.options.execution,
      request: { ...request, signal: undefined },
    }),
    evidenceReferences: referencesFromBatch(context.currentEvidence),
  };
  const saved = await journal.loadOrCreate(identity);
  if (saved.status === 'completed') {
    const batch = JSON.parse(saved.result) as EvidenceBatch;
    if (
      (request.executionLimits !== 'unbounded' &&
        utf8ByteLength(saved.result) > request.maxPayloadBytes) ||
      batch.readMetadata !== undefined ||
      validateEvidenceBatch(batch, request.allowedScope, context.options.execution.budget) ||
      !(await context.options.revalidateEvidence(referencesFromBatch(batch), context.signal))
    ) {
      throw new Error('Completed evidence is no longer current.');
    }
    return batch;
  }
  if (saved.status === 'closed_unknown') {
    const gap = settledFailure?.(new ExternalReadOutcomeUnknownError());
    if (
      !gap ||
      request.signal.aborted ||
      validateEvidenceBatch(gap, request.allowedScope, context.options.execution.budget)
    )
      throw new Error('Closed external dispatch cannot be resumed.');
    return gap;
  }
  if (saved.status !== 'ready')
    throw new Error('External dispatch outcome cannot be safely replayed.');
  const approval = context.pause.approvalSignal(request.signal);
  const notify = (waiting: boolean) => {
    try {
      if (tool.approvalWait === 'checkpoint-only')
        context.onApprovalWait?.(waiting, 'checkpoint-only');
      else context.onApprovalWait?.(waiting);
    } catch {
      /* UI is not authority. */
    }
  };
  try {
    notify(true);
    await approval.returned();
    const observed = await observeUntilAbort(
      tool.prepareAuthorizedSearch({ ...request, signal: approval.signal }, runtime),
      approval.signal,
    );
    await approval.returned();
    approval.finishApproval();
    notify(false);
    if (approval.signal.aborted && !request.signal.aborted) {
      if (tool.approvalWait === 'checkpoint-only')
        context.pause.confirmCooperativeDecisionFreeWait();
      return { status: 'paused' as const };
    }
    if (
      observed.kind !== 'value' ||
      observed.value.status !== 'authorized' ||
      request.signal.aborted
    ) {
      return { status: 'consent_required' as const };
    }
    const claim = await journal.begin({ ...identity, revision: saved.revision });
    if (claim.status !== 'claimed') throw new Error('External dispatch ownership was invalidated.');
    let unknown: ExternalReadOutcomeUnknownError | undefined;
    const result = await observed.value.dispatch().catch((error: unknown) => {
      const gap = request.signal.aborted ? undefined : settledFailure?.(error);
      if (!gap) throw error;
      if (error instanceof ExternalReadOutcomeUnknownError) unknown = error;
      return gap;
    });
    if (!('status' in result)) {
      const raw = JSON.stringify(result);
      if (
        (request.executionLimits !== 'unbounded' &&
          utf8ByteLength(raw) > request.maxPayloadBytes) ||
        result.readMetadata !== undefined ||
        validateEvidenceBatch(result, request.allowedScope, context.options.execution.budget)
      ) {
        throw new Error('External evidence could not be saved safely.');
      }
      const completion = { ...identity, claim: claim.claim };
      const current = unknown?.current;
      const settled = unknown
        ? current &&
          current() &&
          (await journal.closeUnknownExternal?.(completion, current)) &&
          current()
        : (await settleWorkflowOperation(journal, { ...completion, result: raw })) !== 'denied';
      if (!settled) throw new Error('External evidence could not be saved safely.');
    }
    return result;
  } finally {
    notify(false);
    approval.dispose();
  }
}
