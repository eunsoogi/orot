import type { JsonObject, LanguageModelResponse } from '@orot/model-runtime';
import { AIMessage, type BaseMessage } from '@langchain/core/messages';
import { toLangChainMessages } from '../langchain/messages';
import type { LocalActionTool } from './actionContracts';
import type { EvidenceSearchTool } from './evidenceContracts';
import { executionLimit } from './executionLimits';
import { rejectNativeToolHandoff } from './nativeToolAdmissionDiagnostic';
import { appendNativeToolResultMessage, hasToolCallIdentity } from './nativeToolMessages';
import { canonicalJson, utf8ByteLength } from './protocol';
import type { RuntimeContext } from './runtimeContext';
import type { WorkflowState } from './state';

/**
 * A tool every request offers although this one gives it nothing to act on,
 * such as a bookmark with no saved report. It has no search, authorize or
 * execute function, so a call cannot read, write or ask for a permission.
 * The model gets the declared result and continues its turn.
 */
export interface ToolWithoutTarget {
  readonly id: string;
  readonly description: string;
  readonly inputSchema: JsonObject;
  readonly nativeToolIntegerMinimum?: true;
  readonly nativeToolInputSchema?: JsonObject;
  /** A closed code the model reads. It carries no record content. */
  readonly result: { readonly status: 'nothing_to_act_on'; readonly reason: string };
}

export interface ToolsWithoutTargetOption {
  readonly toolsWithoutTarget?: readonly ToolWithoutTarget[];
}

/** One model-facing ID has one owner: a read, an action or a declared result. */
export function validToolIdentities(
  options: ToolsWithoutTargetOption & {
    readonly tools: readonly EvidenceSearchTool[];
    readonly actions?: readonly LocalActionTool[];
  },
): boolean {
  const { tools, actions = [], toolsWithoutTarget = [] } = options;
  const ids = [...tools, ...actions, ...toolsWithoutTarget].map((tool) => tool.id);
  return (
    new Set(ids).size === ids.length &&
    toolsWithoutTarget.every(
      ({ id, result }) =>
        /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u.test(id) &&
        /^[a-z][a-z_]{0,63}$/u.test(result.reason),
    )
  );
}

/**
 * Answers a call to a tool without a target from its declaration alone. The
 * call is not an evidence lookup: `toolCalls` stays as it was, so it neither
 * uses the read budget nor satisfies a task that requires a lookup first.
 * Undefined means another tool, or a response the ordinary admission rejects.
 */
export function answerToolWithoutTarget<TResult>(
  context: RuntimeContext<TResult>,
  state: WorkflowState,
  response: LanguageModelResponse,
): Partial<WorkflowState> | undefined {
  const { options } = context;
  const [call] = response.toolCalls;
  const tool = options.toolsWithoutTarget?.find((candidate) => candidate.id === call?.name);
  if (
    !tool ||
    !call?.id ||
    !options.provider.capabilities.toolCalling ||
    response.finishReason !== 'tool_calls' ||
    response.toolCalls.length !== 1 ||
    utf8ByteLength(canonicalJson(response)) > executionLimit(state.budget, 'maxPayloadBytes')
  )
    return undefined;
  const messages = (context.nativeToolMessages ??= []);
  if (messages.some((message) => hasToolCallIdentity(message, call.id)))
    return rejectNativeToolHandoff(context, 'identity_reused');
  let assistant: BaseMessage | undefined;
  try {
    // No parser checks these arguments, so neither they nor provider prose
    // enter a journaled context.
    const verified = context.options.journalVerifiedModelDecisions;
    [assistant] = toLangChainMessages([
      {
        role: 'assistant',
        content: verified ? '' : response.text,
        toolCalls: [verified ? { ...call, arguments: {} } : call],
      },
    ]);
  } catch {
    assistant = undefined;
  }
  if (!assistant || !AIMessage.isInstance(assistant))
    return rejectNativeToolHandoff(context, 'message_invalid');
  messages.push(assistant);
  if (!appendNativeToolResultMessage(messages, call.id, { ...tool.result }))
    return rejectNativeToolHandoff(context, 'message_invalid');
  return {
    modelCalls: state.modelCalls,
    phase: 'revised_response',
    pendingOperation: undefined,
  };
}
