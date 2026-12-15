import type { LanguageModelRequest } from '@orot/model-runtime';
import { fitsAnalysisContext } from './analysisContextBudget';
import type { TaskResponderInput } from './contracts';
import { missingNativeEvidenceKind } from './nativeEvidenceRequirements';
import { withNativeTools } from './nativeTools';
import type { RuntimeContext } from './runtimeContext';
import type { WorkflowState } from './state';

/** An explicit local 4K report may split a rejected first required read. No
 * external or already-bound request can change path; normal offers still bind
 * the scout and the subsequent native single-tool dispatch. */
export function shouldStageOverflowingNativeInitialRead<TResult>(
  context: RuntimeContext<TResult>,
  state: WorkflowState,
  request: LanguageModelRequest,
  input: TaskResponderInput,
  revised: boolean,
): boolean {
  const { options } = context;
  const providerWindow = options.provider.capabilities.contextWindowTokens ?? 4096;
  if (
    !options.task.stageNativeInitialReadOnBudgetOverflow ||
    options.execution.remoteProcessing ||
    state.budget.contextWindowTokens !== 4096 ||
    !Number.isSafeInteger(providerWindow) ||
    Math.min(providerWindow, state.budget.contextWindowTokens) !== 4096 ||
    state.budget.contextProfile !== 'analysis_8k' ||
    state.budget.nativeContextAdmission === true ||
    state.phase !== 'task_response' ||
    revised ||
    state.toolCalls ||
    input.evidence.items.length ||
    state.evidenceReferences.length ||
    options.task.nativeToolResultMode !== 'evidence_references' ||
    !options.provider.capabilities.toolCalling ||
    options.actions?.length ||
    options.journalVerifiedModelDecisions ||
    !input.research?.canRequestEvidence ||
    missingNativeEvidenceKind(context) !== 'personal_record' ||
    context.pendingNativeToolCallId ||
    context.nativeToolMessages?.length ||
    context.signal.aborted ||
    !options.tools.every(
      (tool) =>
        tool.sourceKind !== 'external_medical' &&
        tool.execution === 'local_read_only' &&
        !tool.additionalModelCalls,
    )
  )
    return false;
  const ordinary = withNativeTools(context, state, request);
  return (
    ordinary.toolChoice === 'required' &&
    !!ordinary.tools?.length &&
    !fitsAnalysisContext(
      ordinary,
      options.provider.capabilities.contextWindowTokens,
      state.budget.contextWindowTokens,
    )
  );
}
