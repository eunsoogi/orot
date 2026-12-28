import { AIMessage, type BaseMessage } from '@langchain/core/messages';
import type { LanguageModelResponse, ToolCall } from '@orot/model-runtime';
import { toLangChainMessages } from '../langchain/messages';
import { executionLimit } from './executionLimits';
import { rejectNativeToolHandoff } from './nativeToolAdmissionDiagnostic';
import { appendNativeToolResultMessage, hasToolCallIdentity } from './nativeToolMessages';
import { canonicalJson, utf8ByteLength } from './protocol';
import type { RuntimeContext } from './runtimeContext';
import type { WorkflowState } from './state';

/**
 * Allows at most one recovery turn when valid evidence is already loaded,
 * no required evidence kind is missing, and the model requests an unoffered
 * optional tool instead of aborting the whole turn.
 */
export function recoverUnofferedToolCall<TResult>(
  context: RuntimeContext<TResult>,
  state: WorkflowState,
  response: LanguageModelResponse,
  call: ToolCall | undefined,
): Partial<WorkflowState> | undefined {
  if (
    !call?.id ||
    context.options.task.allowUnofferedToolRecovery !== true ||
    context.unofferedToolRecovered ||
    context.currentEvidence.items.length === 0 ||
    !context.options.provider.capabilities.toolCalling ||
    response.finishReason !== 'tool_calls' ||
    state.modelCalls >= executionLimit(state.budget, 'maxModelCalls') ||
    utf8ByteLength(canonicalJson(response)) > executionLimit(state.budget, 'maxPayloadBytes')
  )
    return undefined;
  const messages = (context.nativeToolMessages ??= []);
  if (
    context.retiredNativeToolCallIds?.has(call.id) ||
    messages.some((message) => hasToolCallIdentity(message, call.id))
  )
    return rejectNativeToolHandoff(context, 'identity_reused');
  let recoveryAssistant: BaseMessage | undefined;
  try {
    const verified = context.options.journalVerifiedModelDecisions;
    [recoveryAssistant] = toLangChainMessages([
      {
        role: 'assistant',
        content: verified ? '' : response.text,
        toolCalls: [verified ? { ...call, arguments: {} } : call],
      },
    ]);
  } catch {
    recoveryAssistant = undefined;
  }
  if (!recoveryAssistant || !AIMessage.isInstance(recoveryAssistant))
    return rejectNativeToolHandoff(context, 'message_invalid');
  context.unofferedToolRecovered = true;
  messages.push(recoveryAssistant);
  if (
    !appendNativeToolResultMessage(messages, call.id, {
      status: 'tool_unavailable',
      reason: 'not_offered',
    })
  )
    return rejectNativeToolHandoff(context, 'message_invalid');
  return {
    modelCalls: state.modelCalls,
    phase: 'revised_response',
    pendingOperation: undefined,
  };
}
