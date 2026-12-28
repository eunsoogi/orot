import { resolveStagedAnalysisCapabilities } from '@orot/model-runtime';
import { createLangChainEvidenceTool } from '../langchain/evidenceTool';
import type { EvidenceBatch } from './contracts';
import { evidenceSearchCapacity } from './evidenceCapacity';
import { executionLimit } from './executionLimits';
import { referencesFromBatch } from './evidence';
import type { RuntimeContext } from './runtimeContext';
import type { WorkflowState } from './state';

const initialReceipts = new WeakSet<object>();

/** App-owned initial evidence does not impersonate a provider-issued ToolMessage.
 * Use the existing adapter validation and run's real deadline/cancellation. */
export async function prepareInitialStagedLocalRead<T>(
  context: RuntimeContext<T>,
  state: WorkflowState,
): Promise<WorkflowState> {
  const { options, signal } = context;
  const { execution, task } = options;
  const { budget, allowedScope } = execution;
  const capabilities = resolveStagedAnalysisCapabilities(
    options.provider,
    budget.contextWindowTokens,
  );
  const current = () => !signal.aborted && !context.timedOut();
  if (
    !task.prepareStagedInitialLocalRead ||
    !task.proveStagedRepeatedRead ||
    !task.retireStagedNativeCallback ||
    !task.stagedNativeAnalysis ||
    !capabilities.toolCalling ||
    capabilities.declaredWindowTokens !== 8192 ||
    budget.contextProfile !== 'analysis_8k' ||
    budget.contextWindowTokens !== 8192 ||
    budget.nativeContextAdmission !== true ||
    options.actions?.length ||
    options.initialSearch ||
    options.journalVerifiedModelDecisions ||
    context.currentEvidence.items.length ||
    context.currentEvidence.coverage.length ||
    context.currentEvidence.conflicts.length ||
    state.toolCalls !== 0 ||
    state.modelCalls !== 0 ||
    state.toolCalls >= executionLimit(budget, 'maxToolCalls') ||
    state.modelCalls >= executionLimit(budget, 'maxModelCalls') ||
    !allowedScope.sourceKinds.includes('personal_record') ||
    allowedScope.sourceIds ||
    allowedScope.timeRange ||
    !current()
  )
    return state;
  const tools = options.tools.filter(({ id }) => id === 'local-health-context');
  const [tool] = tools;
  const resultLimit = evidenceSearchCapacity(budget, 0);
  if (
    tools.length !== 1 ||
    tool?.execution !== 'local_read_only' ||
    tool.sourceKind !== 'personal_record' ||
    tool.prepareAuthorizedSearch ||
    tool.additionalModelCalls ||
    resultLimit < 1
  )
    return state;
  let reserved = false;
  try {
    const read = createLangChainEvidenceTool(tool, {
      signal,
      timedOut: context.timedOut,
      reserveSearch(candidate) {
        if (candidate !== tool || reserved || !current()) return { status: 'cancelled' };
        reserved = true;
        return {
          operationRunId: execution.operationRunId,
          operationKey: 'initial-local-health',
          allowedScope,
          resultLimit,
          maxPayloadBytes: budget.maxPayloadBytes,
          executionLimits: budget.executionLimits,
        };
      },
      revalidateEvidence: options.revalidateEvidence,
    });
    const result = JSON.parse(await read.invoke({ detail: 'summary' })) as
      { status: 'result'; batch: EvidenceBatch } | { status: 'unavailable' };
    if (
      !reserved ||
      !current() ||
      result.status !== 'result' ||
      !task.proveStagedRepeatedRead(result.batch)
    )
      return state;
    context.currentEvidence = result.batch;
    initialReceipts.add(context);
    return { ...state, evidenceReferences: referencesFromBatch(result.batch) };
  } catch {
    // No false no-evidence receipt, coverage, or counter is published.
    return state;
  }
}

export function hasPreparedInitialStagedLocalRead(context: object): boolean {
  return initialReceipts.has(context);
}
