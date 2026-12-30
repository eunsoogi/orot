import { searchToolStatus } from './coveragePolicy';
import { serializedReferenceKey, validateEvidenceBatch } from './evidence';
import type { EvidenceBatch } from './contracts';
import { executionLimit } from './executionLimits';
import { AIMessage, ToolMessage } from '@langchain/core/messages';
import { toLangChainMessages, toNativeMessages } from '../langchain/messages';
import { canonicalJson, utf8ByteLength } from './protocol';
import { declaredResultTurn } from './declaredResultTurn';
import type { RuntimeContext } from './runtimeContext';
import type { WorkflowState } from './state';
import { unchangedNativeReadResult } from './settleNativeEvidenceRead';

function sortedUniqueStrings(value: unknown): value is string[] {
  return (
    Array.isArray(value) &&
    value.every((item): item is string => typeof item === 'string') &&
    value.every((item, i) => i === 0 || value[i - 1]! < item)
  );
}
function checkedNativeHistory<T>(
  context: RuntimeContext<T>,
  state: WorkflowState,
  raw: unknown,
  last: unknown,
  purpose: 'progress' | 'completed_conversation_read' = 'progress',
): { seen?: Set<string>; last?: string; lastToolId?: string } | undefined {
  if (raw === undefined && last === undefined) return {};
  if (
    (purpose === 'progress'
      ? !context.options.task.nativeEvidenceProgress
      : !context.options.conversationReply) ||
    (last !== undefined && typeof last !== 'string')
  )
    return;
  const entries = raw === undefined ? [last] : raw;
  if (!sortedUniqueStrings(entries) || !entries.length || entries.length > state.toolCalls) return;
  if (last !== undefined && !entries.includes(last)) return;
  const refs = new Map(state.evidenceReferences.map((ref) => [serializedReferenceKey(ref), ref]));
  const scope = context.options.execution.allowedScope;
  let lastToolId: string | undefined;
  for (const entry of entries) {
    const p = JSON.parse(entry);
    if (
      !Array.isArray(p) ||
      p.length !== 4 ||
      typeof p[0] !== 'string' ||
      !sortedUniqueStrings(p[1]) ||
      !Array.isArray(p[2]) ||
      !Array.isArray(p[3]) ||
      canonicalJson(p) !== entry
    )
      return;
    const tool = context.options.tools.find((candidate) => candidate.id === p[0]);
    if (!tool) return;
    const items: EvidenceBatch['items'][number][] = [];
    for (const key of p[1]) {
      const ref = refs.get(key);
      if (!ref || ref.sourceKind !== tool.sourceKind) return;
      items.push({ ...ref, content: 'checked' });
    }
    const rows = p[2] as EvidenceBatch['coverage'];
    if (
      !rows.length ||
      rows.some((row) => row?.sourceKind !== tool.sourceKind) ||
      p[3].some((conflict) => typeof conflict !== 'string')
    )
      return;
    const coverage = rows.map((row) =>
      scope.timeRange && canonicalJson(row.requestedTimeRange) === canonicalJson(scope.timeRange)
        ? { ...row, requestedTimeRange: scope.timeRange }
        : row,
    );
    const batch: EvidenceBatch = { items, coverage, conflicts: p[3] };
    if (
      validateEvidenceBatch(batch, scope, state.budget) ||
      (purpose === 'completed_conversation_read' && searchToolStatus(batch) !== 'completed')
    )
      return;
    if (entry === last) lastToolId = tool.id;
  }
  return { seen: new Set(entries), last, lastToolId };
}

/** Only protected request-scoped journal rows contain tool messages or a prepared private query. */
export async function preparePrivateOperationContext<TResult>(
  context: RuntimeContext<TResult>,
  state: WorkflowState,
  operationKey: string,
): Promise<boolean> {
  const journal = context.options.operationJournal;
  if (!journal) return true;
  // A live-only graph still owns its current private context. Never serialize it as a
  // recoverable prefix, and never use it to reconstruct a drained invocation.
  if ((await journal.refreshRecovery?.()) === false) return !state.awaitingAuthorization;
  const operationId = `${operationKey}:context`;
  const binding = JSON.parse(
    JSON.stringify({
      execution: context.options.execution,
      initialSearch: context.options.initialSearch,
      nativeEvidenceProgress: context.options.task.nativeEvidenceProgress,
      phase: state.phase,
      initialSearchStatus: state.initialSearchStatus,
      modelCalls: state.modelCalls,
      toolCalls: state.toolCalls,
      researchCycles: state.researchCycles,
      selectedToolId: state.selectedToolId,
      evidenceNeed: state.evidenceNeed,
      evidenceReferences: state.evidenceReferences,
    }),
  );
  if (!state.awaitingAuthorization) {
    const input = JSON.stringify({
      binding,
      messages: toNativeMessages(context.nativeToolMessages ?? []),
      pendingCallId: context.pendingNativeToolCallId,
      ...(context.nativeArgumentCorrectionUsed && { nativeArgumentCorrectionUsed: true }),
      ...(context.declaredResults?.settled() && { declaredResultsSettled: true }),
      ...(context.extraReplyRequestUsed && { extraReplyRequestUsed: true }),
      researchInput: context.researchInput,
      lastCheckedNativeObservation: context.lastCheckedNativeObservation,
      ...(context.checkedNativeObservations?.size && {
        checkedNativeObservations: [...context.checkedNativeObservations].sort(),
      }),
      ...(context.finalizeAfterUnchangedRead && { finalizeAfterUnchangedRead: true }),
      ...(context.completedConversationRead && {
        completedConversationRead: context.completedConversationRead,
      }),
      ...(context.finalizeForConversationSize && { finalizeForConversationSize: true }),
    });
    if (utf8ByteLength(input) > executionLimit(state.budget, 'maxPayloadBytes')) return false;
    return (
      (
        await journal.loadOrCreate({
          operationId,
          input,
          evidenceReferences: state.evidenceReferences,
        })
      ).status === 'ready'
    );
  }
  const saved = await journal.loadPrepared?.(operationId);
  if (
    !saved ||
    saved.operationId !== operationId ||
    utf8ByteLength(saved.input) > executionLimit(state.budget, 'maxPayloadBytes')
  )
    return false;
  try {
    const decoded = JSON.parse(saved.input);
    if (
      (decoded.nativeArgumentCorrectionUsed !== undefined &&
        decoded.nativeArgumentCorrectionUsed !== true) ||
      (decoded.declaredResultsSettled !== undefined && decoded.declaredResultsSettled !== true) ||
      (decoded.extraReplyRequestUsed !== undefined && decoded.extraReplyRequestUsed !== true) ||
      (decoded.completedConversationRead !== undefined &&
        (typeof decoded.completedConversationRead !== 'string' ||
          !checkedNativeHistory(
            context,
            state,
            [decoded.completedConversationRead],
            decoded.completedConversationRead,
            'completed_conversation_read',
          ))) ||
      (decoded.finalizeForConversationSize !== undefined &&
        (decoded.finalizeForConversationSize !== true ||
          decoded.completedConversationRead === undefined)) ||
      canonicalJson(decoded.binding) !== canonicalJson(binding) ||
      canonicalJson(saved.evidenceReferences) !== canonicalJson(state.evidenceReferences)
    )
      return false;
    const messages = toLangChainMessages(decoded.messages.messages, decoded.messages.metadata);
    const progress = checkedNativeHistory(
      context,
      state,
      decoded.checkedNativeObservations,
      decoded.lastCheckedNativeObservation,
    );
    if (!progress) return false;
    if (decoded.finalizeAfterUnchangedRead !== undefined) {
      const [call, tool] = toNativeMessages(messages.slice(-2)).messages;
      if (
        decoded.finalizeAfterUnchangedRead !== true ||
        !progress.lastToolId ||
        decoded.pendingCallId !== undefined ||
        state.phase !== 'revised_response' ||
        call?.role !== 'assistant' ||
        call.toolCalls?.length !== 1 ||
        call.toolCalls[0]?.name !== progress.lastToolId ||
        tool?.role !== 'tool' ||
        tool.toolCallId !== call.toolCalls[0]?.id ||
        canonicalJson(tool.result) !== canonicalJson(unchangedNativeReadResult)
      )
        return false;
    }
    if (decoded.pendingCallId !== undefined) {
      if (
        typeof decoded.pendingCallId !== 'string' ||
        messages.filter(
          (message) =>
            AIMessage.isInstance(message) &&
            message.tool_calls?.some((call) => call.id === decoded.pendingCallId),
        ).length !== 1 ||
        messages.some(
          (message) =>
            ToolMessage.isInstance(message) && message.tool_call_id === decoded.pendingCallId,
        )
      )
        return false;
    }
    if (state.phase === 'evidence_search' || state.phase === 'local_action') {
      const tool = (
        state.phase === 'local_action' ? context.options.actions : context.options.tools
      )?.find((candidate) => candidate.id === state.selectedToolId);
      const input = tool?.parseInput(decoded.researchInput);
      if (!input || canonicalJson(input) !== canonicalJson(decoded.researchInput)) return false;
      context.researchInput = input;
    }
    if (decoded.nativeArgumentCorrectionUsed) context.nativeArgumentCorrectionUsed = true;
    if (decoded.extraReplyRequestUsed) context.extraReplyRequestUsed = true;
    // Restore only the validated private evidence observation. Public checkpoints
    // must not contain the provider's pending or settled callback result.
    context.checkedNativeObservations = progress.seen;
    context.lastCheckedNativeObservation = progress.last;
    context.finalizeAfterUnchangedRead = decoded.finalizeAfterUnchangedRead;
    context.completedConversationRead = decoded.completedConversationRead;
    context.finalizeForConversationSize = decoded.finalizeForConversationSize;
    context.nativeToolMessages = messages;
    context.pendingNativeToolCallId = decoded.pendingCallId;
    context.declaredResults = declaredResultTurn({
      count: messages.reduce(
        (count, message) =>
          AIMessage.isInstance(message) &&
          message.tool_calls?.some((call) =>
            context.options.declaredResultTools?.some((tool) => tool.id === call.name),
          )
            ? count + 1
            : count,
        0,
      ),
      settled: decoded.declaredResultsSettled === true,
    });
    return true;
  } catch {
    return false;
  }
}
