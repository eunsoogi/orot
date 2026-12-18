import type { LanguageModelRequest } from '@orot/model-runtime';
import type { TaskResponderInput } from './contracts';
import { hasStagedConsultedProof } from './stagedConsultedFinal';
import { isStagedToolCallbackDrained } from './stagedToolCallbackDrain';
import type { RuntimeContext } from './runtimeContext';
import type { WorkflowState } from './state';

/** A source grant, an initial ranked hit or an unacknowledged native call
 * never closes research. An optional tool declaration is not an explicit
 * research request; initial and required reads remain separately enforced. */
export function canFinishAfterConsultedRead<T>(
  context: RuntimeContext<T>,
  state: WorkflowState,
  final: { readonly input: TaskResponderInput; readonly wire?: LanguageModelRequest } | undefined,
) {
  const { options, signal } = context;
  const prove = options.task.stagedConsultedResult?.provesFinalAfterRead;
  if (
    !prove ||
    signal.aborted ||
    options.execution.remoteProcessing ||
    options.initialSearch ||
    options.actions?.length ||
    state.phase !== 'revised_response' ||
    state.toolCalls !== 1 ||
    !state.selectedToolId ||
    !isStagedToolCallbackDrained(context, state) ||
    !final?.wire ||
    !hasStagedConsultedProof(final.input) ||
    options.task.requiredToolEvidenceKinds?.some(
      (kind) => !final.input.evidence.items.some((item) => item.sourceKind === kind),
    )
  )
    return false;
  const chosen = options.tools.find((tool) => tool.id === state.selectedToolId);
  if (chosen?.execution !== 'local_read_only' || chosen.sourceKind !== 'personal_record')
    return false;
  try {
    return prove(chosen.id, final.input.evidence) === true;
  } catch {
    return false;
  }
}
