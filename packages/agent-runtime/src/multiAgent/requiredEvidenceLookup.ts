import { executionLimit } from './executionLimits';
import { withNativeTools } from './nativeTools';
import { canStreamOrderedResult, type LanguageModelRequest } from '@orot/model-runtime';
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
    // A lookup prepared for a discarded reply must not change an initial read.
    context.options.task.requiresEvidenceFromStream ||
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
  return lookupOnly(context, offered, input);
}

/** An automatic response can become a mandatory lookup only when the next
 * model slot still offers a read and leaves room for the final answer. */
export function prepareEvidenceRetry<TResult>(
  context: RuntimeContext<TResult>,
  state: WorkflowState,
  request: LanguageModelRequest,
  input: TaskResponderInput,
) {
  const { task, provider } = context.options;
  if (
    !task.requiresEvidenceFromStream ||
    !canStreamOrderedResult(provider) ||
    // A text-only adapter receives the result schema in the messages.
    (provider.capabilities.structuredOutput && !request.responseFormat) ||
    state.modelCalls + 2 > executionLimit(state.budget, 'maxModelCalls') ||
    state.evidenceReferences.length ||
    context.nativeToolMessages?.length ||
    context.pendingNativeToolCallId ||
    input.evidence.conflicts.length
  )
    return;
  const next = { ...state, modelCalls: state.modelCalls + 1 };
  const offered = withNativeTools(context, next, request, true);
  // Keep all eligible scoped readers and their contracts (including separately
  // authorized external searches), never force a local mutation as evidence.
  const tools = offered.tools?.filter(({ name }) =>
    input.research?.candidateTools.some((tool) => tool.id === name),
  );
  if (offered.toolChoice !== 'required' || !tools?.length) return;
  return lookupOnly(context, { ...offered, tools }, input);
}

function lookupOnly<TResult>(
  context: RuntimeContext<TResult>,
  offered: LanguageModelRequest,
  input: TaskResponderInput,
): LanguageModelRequest | undefined {
  const messages = context.options.task.requiredEvidenceLookupMessages?.({
    request: input.request,
    context: input.context,
    toolNames: offered.tools?.map(({ name }) => name) ?? [],
  });
  if (!messages?.length) return;
  // Reuse the existing dispatcher: consent and replay checks see the exact new
  // lookup input. Tool arguments still pass the normal scope and parser gates.
  const lookup = { ...offered };
  Reflect.deleteProperty(lookup, 'responseFormat');
  return { ...lookup, messages };
}
