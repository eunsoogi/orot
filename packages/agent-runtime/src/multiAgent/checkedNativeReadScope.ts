import type { JsonObject, LanguageModelMessage } from '@orot/model-runtime';
import type { EvidenceBatch, EvidenceSearchTool } from './contracts';
import {
  appendNativeToolResultMessage,
  nativeToolMessagesForRequest,
  type NativeToolMessages,
} from './nativeToolMessages';
import type { BaseMessage } from '@langchain/core/messages';
import { rejectNativeToolHandoff } from './nativeToolAdmissionDiagnostic';
import { canceled, completeState, stop } from './runtimeContext';
import type { WorkflowState } from './state';
import { parsedToolInput } from './nativeReadSelection';
import { canonicalJson } from './protocol';
import type { RuntimeContext } from './runtimeContext';

export const unchangedNativeReadResult = {
  status: 'unchanged',
  reason: 'The checked evidence and coverage did not advance.',
} as const;

/** Cursor movement does not prove new evidence, but an authorized next opaque
 * page must stay available to the model as a distinct possible read. */
export function unchangedReadReceipt(coverage: EvidenceBatch['coverage']): JsonObject {
  const pages = coverage.flatMap(({ sourceKind, nextCursor }) =>
    typeof nextCursor === 'string' ? [{ sourceKind, nextCursor }] : [],
  );
  return pages.length
    ? { ...unchangedNativeReadResult, coverage: pages }
    : unchangedNativeReadResult;
}

// A live native document continuation can retire its original call arguments.
// Keep only invocation-local normalized scope identity, never a new persisted field.
const settled = new WeakMap<object, Map<string, JsonObject>>();

function scopeKey<T>(context: RuntimeContext<T>, tool: EvidenceSearchTool, input: JsonObject) {
  return canonicalJson([tool.id, context.options.execution.allowedScope, input]);
}

export function rememberCheckedUnchangedScope<T>(
  context: RuntimeContext<T>,
  tool: EvidenceSearchTool,
  input: JsonObject | undefined,
  receipt: JsonObject,
): boolean {
  if (!input) return false;
  const scopes = settled.get(context) ?? new Map<string, JsonObject>();
  scopes.set(scopeKey(context, tool, input), receipt);
  settled.set(context, scopes);
  return true;
}

function unchangedReceipt(value: unknown): JsonObject | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return;
  const { status, reason, coverage, reused, ...rest } = value as JsonObject;
  if (
    status !== unchangedNativeReadResult.status ||
    reason !== unchangedNativeReadResult.reason ||
    (reused !== undefined && reused !== true) ||
    Object.keys(rest).length
  )
    return;
  const marker = { ...unchangedNativeReadResult, ...(reused === true && { reused: true }) };
  if (coverage === undefined) return marker;
  if (
    !Array.isArray(coverage) ||
    !coverage.length ||
    coverage.some(
      (page) =>
        !page ||
        typeof page !== 'object' ||
        Array.isArray(page) ||
        Object.keys(page).length !== 2 ||
        typeof page.sourceKind !== 'string' ||
        typeof page.nextCursor !== 'string',
    )
  )
    return;
  return { ...marker, coverage };
}

/** Only the exact paired graph-authored result proves this read settled unchanged. */
function unchangedPair(
  assistant: LanguageModelMessage | undefined,
  result: LanguageModelMessage | undefined,
) {
  const call =
    assistant?.role === 'assistant' && assistant.toolCalls?.length === 1
      ? assistant.toolCalls[0]
      : undefined;
  const receipt = result?.role === 'tool' && unchangedReceipt(result.result);
  return call?.id && result?.role === 'tool' && result.toolCallId === call.id && receipt
    ? { call, receipt }
    : undefined;
}

export function lastCheckedUnchangedCall(messages: NativeToolMessages | undefined) {
  const history = nativeToolMessagesForRequest(messages);
  return unchangedPair(history.at(-2), history.at(-1))?.call;
}

/** A cursor is never reconstructed from model arguments; its exact projected
 * coverage must be among the already checked observations for that same tool. */
export function isCheckedUnchangedReceipt(
  value: unknown,
  toolId: string,
  observed: Iterable<string>,
): value is JsonObject {
  const receipt = unchangedReceipt(value);
  if (!receipt) return false;
  const checked = { ...receipt };
  Reflect.deleteProperty(checked, 'reused');
  return [...observed].some((observation) => {
    try {
      const [owner, , coverage] = JSON.parse(observation);
      return (
        owner === toolId &&
        (receipt.coverage === undefined ||
          canonicalJson(unchangedReadReceipt(coverage)) === canonicalJson(checked))
      );
    } catch {
      return false;
    }
  });
}

/** Derive an exhausted scope from existing checked observation and paired private
 * history. In particular, never infer it from changed cursor or different query. */
function priorUnchangedReceipt(
  tool: EvidenceSearchTool,
  input: JsonObject,
  history: readonly LanguageModelMessage[],
  observed: Iterable<string>,
) {
  for (let index = history.length - 2; index >= 0; index--) {
    const pair = unchangedPair(history[index], history[index + 1]);
    if (
      pair?.call.name !== tool.id ||
      pair.receipt.reused === true ||
      !isCheckedUnchangedReceipt(pair.receipt, tool.id, observed)
    )
      continue;
    const normalized = parsedToolInput(tool, pair.call.arguments);
    if (normalized !== undefined && canonicalJson(normalized) === canonicalJson(input))
      return pair.receipt;
  }
}

export function checkedUnchangedScopeReceipt<T>(
  context: RuntimeContext<T>,
  tool: EvidenceSearchTool,
  input: JsonObject,
) {
  if (!context.options.task.nativeEvidenceProgress) return;
  return (
    settled.get(context)?.get(scopeKey(context, tool, input)) ??
    priorUnchangedReceipt(
      tool,
      input,
      nativeToolMessagesForRequest(context.nativeToolMessages),
      context.checkedNativeObservations ?? [],
    )
  );
}

/** The cached finalization pair is allowed to follow other productive reads.
 * On restore it must match a previous checked unchanged logical scope and receipt. */
export function reusesPriorUnchangedReceipt<T>(
  context: RuntimeContext<T>,
  messages: NativeToolMessages,
  observed: Iterable<string>,
) {
  const history = nativeToolMessagesForRequest(messages);
  const pair = unchangedPair(history.at(-2), history.at(-1));
  const tool = pair && context.options.tools.find((candidate) => candidate.id === pair.call.name);
  const normalized = parsedToolInput(tool, pair?.call.arguments);
  const previous =
    tool && normalized && priorUnchangedReceipt(tool, normalized, history.slice(0, -2), observed);
  return (
    !!pair &&
    pair.receipt.reused === true &&
    !!previous &&
    canonicalJson(pair.receipt) === canonicalJson({ ...previous, reused: true })
  );
}

/** Historical actual finalization kept the old marker. A new cached result
 * always declares reuse and must prove its exact preceding logical scope. */
export function validRestoredUnchangedFinalization<T>(
  context: RuntimeContext<T>,
  messages: NativeToolMessages,
  lastToolId: string,
  lastObservation: string | undefined,
  observed: Iterable<string>,
) {
  const history = nativeToolMessagesForRequest(messages);
  const pair = unchangedPair(history.at(-2), history.at(-1));
  return (
    !!pair &&
    isCheckedUnchangedReceipt(pair.receipt, pair.call.name, observed) &&
    (pair.receipt.reused === true
      ? reusesPriorUnchangedReceipt(context, messages, observed)
      : pair.call.name === lastToolId &&
        (pair.receipt.coverage === undefined ||
          (lastObservation !== undefined &&
            isCheckedUnchangedReceipt(pair.receipt, pair.call.name, [lastObservation]))))
  );
}

/** Settle the exact cached receipt, with no new read and the existing final writer. */
export function settleReusedNativeRead<T>(
  context: RuntimeContext<T>,
  toolId: string,
  callId: string,
  assistant: BaseMessage,
  receipt: JsonObject,
  localRead: boolean,
  modelCalls: number,
): Partial<WorkflowState> {
  if (
    context.signal.aborted ||
    (localRead && context.nativeLocalReadAuthority?.current() === false)
  ) {
    if (context.signal.aborted) canceled(context);
    else stop(context, 'The selected local read is no longer authorized.', 'consent_required');
    return completeState();
  }
  context.nativeToolMessages?.push(assistant);
  if (
    !appendNativeToolResultMessage(context.nativeToolMessages, callId, { ...receipt, reused: true })
  )
    return rejectNativeToolHandoff(context, 'message_invalid');
  context.finalizeAfterUnchangedRead = true;
  return {
    modelCalls,
    phase: 'revised_response',
    selectedToolId: toolId,
    pendingOperation: undefined,
  };
}
