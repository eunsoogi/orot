import { resolveStagedAnalysisCapabilities } from '@orot/model-runtime';
import type { EvidenceBatch } from './contracts';
import { evidenceSearchCapacity } from './evidenceCapacity';
import { executionLimit } from './executionLimits';
import { canonicalJson, utf8ByteLength } from './protocol';
import { canceled, stop, type RuntimeContext } from './runtimeContext';
import type { WorkflowState } from './state';
import type { EvidenceSearchTool } from './evidenceContracts';
import { evidenceIsFresh } from './toolResultEvidenceFreshness';
import { referencesFromBatch } from './evidence';

type OwnedRead = { toolId: string; accepted?: EvidenceBatch; researching?: true };
const reads = new WeakMap<object, OwnedRead>();

/** A new local help request may select an exact read without a provider
 * callback. The regular guarded LangGraph search still reserves and runs it. */
export function beginOwnedInitialConsultedRead<T>(
  context: RuntimeContext<T>,
  state: WorkflowState,
): WorkflowState {
  const { options } = context;
  const { execution, task } = options;
  const plan = task.stagedConsultedResult?.initialLocalRead;
  if (!plan) return state;
  const { allowedScope, budget } = execution;
  if (context.signal.aborted || context.timedOut()) {
    canceled(context);
    return state;
  }
  const tool = options.tools.find((candidate) => candidate.id === plan.toolId);
  const fail = () => {
    stop(context, 'The approved local report read is unavailable.', 'unavailable');
    return state;
  };
  const capabilities = resolveStagedAnalysisCapabilities(
    options.provider,
    budget.contextWindowTokens,
  );
  if (
    !task.stagedNativeAnalysis ||
    !task.retireStagedNativeCallback ||
    !capabilities.toolCalling ||
    capabilities.declaredWindowTokens !== 8192 ||
    !task.stagedConsultedResult?.provesFinalAfterRead ||
    budget.contextProfile !== 'analysis_8k' ||
    budget.contextWindowTokens !== 8192 ||
    budget.nativeContextAdmission !== true ||
    options.initialSearch ||
    options.actions?.length ||
    options.journalVerifiedModelDecisions ||
    state.phase !== 'task_response' ||
    state.modelCalls !== 0 ||
    state.toolCalls !== 0 ||
    state.pendingOperation ||
    state.awaitingAuthorization ||
    !allowedScope.sourceKinds.includes('personal_record') ||
    allowedScope.sourceIds !== undefined ||
    allowedScope.timeRange !== undefined ||
    !tool ||
    tool.execution !== 'local_read_only' ||
    tool.sourceKind !== 'personal_record' ||
    tool.prepareAuthorizedSearch ||
    tool.additionalModelCalls ||
    task.requiredToolEvidenceKinds?.some((kind) => kind !== tool.sourceKind) ||
    evidenceSearchCapacity(budget, 0) < 1 ||
    executionLimit(budget, 'maxToolCalls') < 1 ||
    executionLimit(budget, 'maxModelCalls') < 1
  )
    return fail();
  let input;
  try {
    input = tool.parseInput(plan.input);
    if (!input || utf8ByteLength(canonicalJson(input)) > executionLimit(budget, 'maxPayloadBytes'))
      return fail();
  } catch {
    return fail();
  }
  // A ranked preload was not a result of this explicit read. Never use it
  // for the report, as cold dependencies, or as credit toward the read.
  context.currentEvidence = { items: [], coverage: [], conflicts: [] };
  context.researchInput = input;
  reads.set(context, { toolId: tool.id });
  return { ...state, phase: 'evidence_search', selectedToolId: tool.id, evidenceReferences: [] };
}

/** Recheck the app's existing action/owner gate immediately before the
 * approved adapter can access protected storage, even with no source IDs yet. */
export async function revalidateOwnedInitialConsultedRead<T>(
  context: RuntimeContext<T>,
  state: WorkflowState,
  tool: EvidenceSearchTool,
) {
  const read = reads.get(context);
  if (read?.researching)
    return (
      !!read.accepted &&
      permitsOwnedConsultedTool(context, tool) &&
      !context.timedOut() &&
      (await evidenceIsFresh(context, read.accepted)) &&
      (await evidenceIsFresh(context, context.currentEvidence))
    );
  return (
    firstOwnedRead(context, state, tool) &&
    (await context.options.revalidateEvidence([], context.signal)) &&
    !context.signal.aborted
  );
}

function firstOwnedRead<T>(
  context: RuntimeContext<T>,
  state: WorkflowState,
  tool: EvidenceSearchTool,
) {
  const read = reads.get(context);
  return (
    !!read &&
    !read.accepted &&
    state.modelCalls === 0 &&
    state.toolCalls === 1 &&
    state.selectedToolId === read.toolId &&
    tool.id === read.toolId &&
    state.pendingOperation?.operationKey === 'tool-1' &&
    !context.signal.aborted
  );
}

function checkedCompleteBatch(batch: EvidenceBatch) {
  const [coverage, extra] = batch.coverage;
  return (
    !batch.conflicts.length &&
    !!coverage &&
    !extra &&
    coverage.sourceKind === 'personal_record' &&
    !coverage.unavailable &&
    !coverage.selectionMethod &&
    !coverage.truncated &&
    !coverage.gaps.length &&
    coverage.nextCursor === undefined &&
    coverage.returnedCount === batch.items.length &&
    canonicalJson(coverage.requestedTimeRange) === canonicalJson(coverage.coveredTimeRange) &&
    canonicalJson(coverage.searchedSourceIds) ===
      canonicalJson(batch.items.map((item) => item.sourceId))
  );
}

export function allowCheckedEmptyOwnedConsultedRead<T>(
  context: RuntimeContext<T>,
  state: WorkflowState,
  tool: EvidenceSearchTool,
  batch: EvidenceBatch,
) {
  return firstOwnedRead(context, state, tool) && checkedCompleteBatch(batch);
}

export function ownedConsultedResearchInProgress<T>(context: RuntimeContext<T>) {
  return reads.get(context)?.researching === true;
}

/** Undisclosed sources still fence any alternate dispatch; they do not become citations. */
export function ownedConsultedResearchReferences<T>(context: RuntimeContext<T>) {
  const read = reads.get(context);
  return read?.researching && read.accepted ? referencesFromBatch(read.accepted) : undefined;
}

function alternateLocalTool<T>(context: RuntimeContext<T>, tool: EvidenceSearchTool) {
  return (
    tool.id !== reads.get(context)?.toolId &&
    tool.execution === 'local_read_only' &&
    tool.sourceKind === 'personal_record' &&
    context.options.execution.allowedScope.sourceKinds.includes(tool.sourceKind) &&
    !tool.additionalModelCalls &&
    !tool.prepareAuthorizedSearch
  );
}

export function permitsOwnedConsultedTool<T>(context: RuntimeContext<T>, tool: EvidenceSearchTool) {
  return !ownedConsultedResearchInProgress(context) || alternateLocalTool(context, tool);
}

/** Continue the existing staged research only before the first provider call,
 * after a complete, fresh, successfully owned read proved insufficient. Never
 * disclose unqualified facts or turn the app read into a native callback. */
export async function beginOwnedConsultedResearch<T>(
  context: RuntimeContext<T>,
  state: WorkflowState,
  batch: EvidenceBatch,
): Promise<EvidenceBatch | undefined> {
  const read = reads.get(context);
  const current = () =>
    !context.signal.aborted &&
    !context.timedOut() &&
    !context.outcome &&
    !context.pendingNativeToolCallId &&
    !context.nativeToolMessages?.length &&
    !read?.researching &&
    context.currentEvidence === batch &&
    acceptedInitialConsultedRead(context, state, batch) !== undefined;
  if (
    !read ||
    state.modelCalls !== 1 ||
    !checkedCompleteBatch(batch) ||
    !context.options.tools.some((tool) => alternateLocalTool(context, tool)) ||
    state.toolCalls >= executionLimit(state.budget, 'maxToolCalls') ||
    state.modelCalls + 3 > executionLimit(state.budget, 'maxModelCalls') ||
    !current() ||
    !(await evidenceIsFresh(context, batch)) ||
    !current()
  )
    return;
  const empty = { items: [], coverage: [], conflicts: [] };
  context.currentEvidence = empty;
  read.researching = true;
  return empty;
}

/** Only the successfully completed guarded search can present one receipt.
 * There is no fabricated provider call, tool result message or replay marker. */
export function markAcceptedInitialConsultedRead<T>(
  context: RuntimeContext<T>,
  evidence: EvidenceBatch,
) {
  const read = reads.get(context);
  const event = context.activeToolEvent;
  if (read && read.toolId === event?.toolName && event.callId === 'tool-1' && !read.accepted)
    read.accepted = evidence;
}

export function acceptedInitialConsultedRead<T>(
  context: RuntimeContext<T>,
  state: WorkflowState,
  evidence: EvidenceBatch,
): string | undefined {
  const read = reads.get(context);
  if (
    !context.signal.aborted &&
    read &&
    read.accepted === evidence &&
    state.phase === 'revised_response' &&
    state.toolCalls === 1 &&
    state.selectedToolId === read.toolId
  )
    return read.toolId;
}
