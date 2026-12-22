import type { JsonObject, LanguageModelResponse } from '@orot/model-runtime';
import { AIMessage, type BaseMessage } from '@langchain/core/messages';
import { toLangChainMessages } from '../langchain/messages';
import type { LocalActionTool } from './actionContracts';
import { declaredResultTurn } from './declaredResultTurn';
import type { EvidenceSearchTool } from './evidenceContracts';
import { executionLimit } from './executionLimits';
import { rejectNativeToolHandoff } from './nativeToolAdmissionDiagnostic';
import { appendNativeToolResultMessage, hasToolCallIdentity } from './nativeToolMessages';
import { canonicalJson, utf8ByteLength } from './protocol';
import type { RuntimeContext } from './runtimeContext';
import type { WorkflowState } from './state';

/**
 * A tool every request offers although this one cannot run it: it has nothing
 * to act on, such as a bookmark with no saved report, or the request's consent
 * does not cover the read. It has no search, authorize or execute function, so
 * a call cannot read, write or ask for a permission. The model gets the
 * declared result and continues its turn.
 */
export interface DeclaredResultTool {
  readonly id: string;
  readonly description: string;
  readonly inputSchema: JsonObject;
  readonly nativeToolIntegerMinimum?: true;
  readonly nativeToolInputSchema?: JsonObject;
  /** A closed code the model reads. It carries no record content. */
  readonly result: DeclaredToolResult;
}

export type DeclaredToolResult =
  | { readonly status: 'nothing_to_act_on'; readonly reason: string }
  | { readonly status: 'outside_consent' };

export interface DeclaredResultToolsOption {
  readonly declaredResultTools?: readonly DeclaredResultTool[];
}

/** True when a call to `id` can start nothing beyond a local read: a bound
 * local reader, or a tool that only answers its declared result. */
export function readsLocallyAtMost(
  options: DeclaredResultToolsOption & { readonly tools: readonly EvidenceSearchTool[] },
  id: string,
): boolean {
  return (
    options.tools.some(
      (tool) =>
        tool.id === id &&
        tool.execution === 'local_read_only' &&
        !tool.prepareAuthorizedSearch &&
        !tool.additionalModelCalls,
    ) || options.declaredResultTools?.some((tool) => tool.id === id) === true
  );
}

/** One model-facing ID has one owner: a read, an action or a declared result. */
export function validToolIdentities(
  options: DeclaredResultToolsOption & {
    readonly tools: readonly EvidenceSearchTool[];
    readonly actions?: readonly LocalActionTool[];
  },
): boolean {
  const { tools, actions = [], declaredResultTools = [] } = options;
  const ids = [...tools, ...actions, ...declaredResultTools].map((tool) => tool.id);
  return (
    new Set(ids).size === ids.length &&
    declaredResultTools.every(
      ({ id, result }) =>
        /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u.test(id) &&
        (result.status === 'outside_consent' || /^[a-z][a-z_]{0,63}$/u.test(result.reason)),
    )
  );
}

/**
 * Answers a call to a declared-result tool from its declaration alone. The
 * call is not an evidence lookup: `toolCalls` stays as it was, so it neither
 * uses the read budget nor satisfies a task that requires a lookup first.
 * A repeated call settles the turn: `withNativeTools` then lists no tool.
 * Undefined means another tool, or a response the ordinary admission rejects.
 */
export function answerDeclaredResultTool<TResult>(
  context: RuntimeContext<TResult>,
  state: WorkflowState,
  response: LanguageModelResponse,
): Partial<WorkflowState> | undefined {
  const { options } = context;
  const [call] = response.toolCalls;
  const tool = options.declaredResultTools?.find((candidate) => candidate.id === call?.name);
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
  (context.declaredResults ??= declaredResultTurn()).returned(call);
  return {
    modelCalls: state.modelCalls,
    phase: 'revised_response',
    pendingOperation: undefined,
  };
}
