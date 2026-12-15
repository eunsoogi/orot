import type { LanguageModelRequest } from '@orot/model-runtime';
import type { TaskResponderInput } from './contracts';
import { executionLimit } from './executionLimits';
import type { RuntimeContext } from './runtimeContext';
import { runStagedNativeAnalysis } from './stagedNativeAnalysis';
import type { WorkflowState } from './state';

const reselectionUsed = new WeakSet<object>();

/** A failed required native selection did not dispatch any local reader. Ask for
 * a fresh choice within the exact admitted catalog; never replay a callback. */
export async function recoverInitialNativeRead<TResult>(
  context: RuntimeContext<TResult>,
  state: WorkflowState,
  request: LanguageModelRequest,
  input: TaskResponderInput,
  failedLookup: LanguageModelRequest | undefined,
): Promise<Partial<WorkflowState> | undefined> {
  const { options, signal } = context;
  if (
    !options.task.recoverInitialNativeReadError ||
    options.execution.remoteProcessing ||
    options.actions?.length ||
    options.journalVerifiedModelDecisions ||
    signal.aborted ||
    reselectionUsed.has(context) ||
    state.phase !== 'task_response' ||
    state.toolCalls ||
    state.evidenceReferences.length ||
    input.evidence.items.length ||
    input.evidence.coverage.length ||
    input.evidence.conflicts.length ||
    !input.research?.canRequestEvidence ||
    context.pendingNativeToolCallId ||
    context.nativeToolMessages?.length ||
    failedLookup?.toolChoice !== 'required' ||
    !failedLookup.tools?.length ||
    failedLookup.tools.some(
      (definition) =>
        !options.tools.some(
          (candidate) =>
            candidate.id === definition.name &&
            candidate.execution === 'local_read_only' &&
            !candidate.prepareAuthorizedSearch &&
            !candidate.additionalModelCalls,
        ),
    ) ||
    state.modelCalls + 3 > executionLimit(state.budget, 'maxModelCalls')
  )
    return;
  reselectionUsed.add(context);
  const scoutState = { ...state, modelCalls: state.modelCalls + 1 };
  const retried = await runStagedNativeAnalysis(context, scoutState, request, input, {
    failedLookupTools: failedLookup.tools,
  });
  // No verified source existed initially, so only a native read may follow.
  if ('state' in retried && retried.state) {
    const recovered: Partial<WorkflowState> = retried.state;
    return {
      ...recovered,
      modelCalls: Math.max(scoutState.modelCalls, recovered.modelCalls ?? 0),
    };
  }
}
