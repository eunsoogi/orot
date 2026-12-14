import type { LanguageModelRequest } from '@orot/model-runtime';
import type { TaskResponderInput } from './contracts';
import type { RuntimeContext } from './runtimeContext';
import type { WorkflowState } from './state';

/** A mandatory first read is not a final writing request. Keep its complete
 * approved tool contract and scope; defer answer-only guidance and schema. */
export function compactRequiredEvidenceLookup<TResult>(
  context: RuntimeContext<TResult>,
  state: WorkflowState,
  offered: LanguageModelRequest,
  input: TaskResponderInput,
): LanguageModelRequest | undefined {
  if (
    state.budget.contextProfile !== 'analysis_8k' ||
    offered.toolChoice !== 'required' ||
    !offered.tools?.length ||
    context.options.actions?.length ||
    offered.tools.some(
      (definition) =>
        !context.options.tools.some(
          (tool) =>
            tool.id === definition.name &&
            tool.execution === 'local_read_only' &&
            !tool.prepareAuthorizedSearch &&
            !tool.additionalModelCalls,
        ),
    ) ||
    state.toolCalls !== 0 ||
    state.evidenceReferences.length ||
    context.nativeToolMessages?.length ||
    input.evidence.items.length ||
    input.evidence.coverage.length ||
    input.evidence.conflicts.length
  )
    return;
  const messages = context.options.task.requiredEvidenceLookupMessages?.({
    request: input.request,
    context: input.context,
  });
  if (!messages?.length) return;
  // Reuse the existing dispatcher: consent and replay checks see the exact new
  // lookup input. Tool arguments still pass the normal scope and parser gates.
  const lookup = { ...offered };
  Reflect.deleteProperty(lookup, 'responseFormat');
  return { ...lookup, messages };
}
