import type { EvidenceBatch, EvidenceSearchTool } from './contracts';
import type { JsonObject } from '@orot/model-runtime';
import { runOwnedNativeReadContinuation } from './ownedNativeReadContinuation';
import { validateEvidenceBatch, isEvidenceReference } from './evidence';
import { misplacedUnavailableMarker } from './coveragePolicy';
import { reportProgress } from './runtimeContext';
import { canonicalJson, utf8ByteLength } from './protocol';
import { referencesFromBatch, serializedReferenceKey } from './evidence';
import {
  completeState,
  canceled,
  finishToolEvent,
  reportAcceptedSearch,
  stop,
  type RuntimeContext,
} from './runtimeContext';
import type { WorkflowState } from './state';
import { rememberAcceptedStagedRead } from './stagedRepeatedLocalRead';
import { appendNativeToolResultMessage } from './nativeToolMessages';
import { evidenceIsFresh } from './toolResultEvidenceFreshness';
import { combineCheckedEvidencePages } from './checkedEvidencePages';
import { searchToolStatus } from './coveragePolicy';
import { executionLimit } from './executionLimits';
import { exceedsEvidenceCapacity } from './evidenceCapacity';
import {
  advancesNativeEvidence,
  nativeReadObservation,
  rememberCompletedConversationRead,
} from './nativeReadProgress';

import { rememberCheckedUnchangedScope, unchangedReadReceipt } from './checkedNativeReadScope';

/** Bind raw per-read coverage to its exact call, but retain one canonical copy of each fact. */
export async function settleNativeEvidenceRead<TResult>(
  context: RuntimeContext<TResult>,
  state: WorkflowState,
  tool: EvidenceSearchTool,
  checkedBatch: EvidenceBatch,
  normalizedInput: JsonObject | undefined,
  checkedHasDuplicate: boolean,
  authority: { signal: AbortSignal; current(): boolean } = {
    signal: context.signal,
    current: () => true,
  },
) {
  const continuation = await runOwnedNativeReadContinuation(
    context,
    state,
    tool,
    checkedBatch,
    normalizedInput,
  );
  const modelCalls = continuation?.modelCalls ?? state.modelCalls;
  const complete = () => ({ ...completeState(), modelCalls });
  const live = () => {
    if (context.signal.aborted) {
      canceled(context);
      return false;
    }
    if (!authority.current()) {
      stop(context, 'The selected local read is no longer authorized.', 'consent_required');
      return false;
    }
    return true;
  };
  if (!live() || (continuation && !continuation.batch)) return complete();
  const batch = continuation?.batch ?? checkedBatch;
  if (context.signal.aborted) {
    canceled(context);
    return complete();
  }
  if (
    continuation &&
    (validateEvidenceBatch(batch, context.options.execution.allowedScope, state.budget) ||
      batch.items.some(
        (item) => !isEvidenceReference(item) || item.sourceKind !== tool.sourceKind,
      ) ||
      !batch.coverage.length ||
      batch.coverage.some((coverage) => coverage.sourceKind !== tool.sourceKind) ||
      misplacedUnavailableMarker(tool, batch) ||
      utf8ByteLength(canonicalJson(batch)) > executionLimit(state.budget, 'maxPayloadBytes'))
  ) {
    stop(context, 'The owned native read did not produce scoped evidence.', 'invalid_output');
    return complete();
  }
  const current = context.currentEvidence;
  const next = referencesFromBatch(batch);
  const priorKeys = new Set(referencesFromBatch(current).map(serializedReferenceKey));
  const hasDuplicate = continuation
    ? next.some((ref) => priorKeys.has(serializedReferenceKey(ref)))
    : checkedHasDuplicate;
  const toolStatus = searchToolStatus(batch);
  const combined = context.options.task.nativeEvidenceProgress
    ? combineCheckedEvidencePages([current, batch])
    : hasDuplicate
      ? undefined
      : {
          items: [...current.items, ...batch.items],
          coverage: [...current.coverage, ...batch.coverage],
          conflicts: [...current.conflicts, ...batch.conflicts],
        };
  if (!combined) {
    stop(context, 'The tool returned duplicate evidence.', 'invalid_output');
    return complete();
  }
  if (exceedsEvidenceCapacity(state.budget, combined.items.length)) {
    stop(context, 'The evidence item budget was exceeded.', 'budget_exceeded');
    return complete();
  }
  if (combined.items.length) {
    const fresh = await evidenceIsFresh(context, combined, authority.signal);
    if (!live() || !fresh) return complete();
  }
  if (!live()) return complete();
  // A failed or refused read is observed as well, so repeating it cannot continue the run.
  const observation = context.options.task.nativeEvidenceProgress
    ? nativeReadObservation(tool.id, batch)
    : undefined;
  const unchanged =
    !!observation &&
    !advancesNativeEvidence({
      observation,
      batch,
      known: current.items,
      seen:
        context.checkedNativeObservations ??
        (context.lastCheckedNativeObservation ? [context.lastCheckedNativeObservation] : []),
    });
  const unchangedReceipt = unchanged ? unchangedReadReceipt(batch.coverage) : undefined;
  if (!continuation) {
    const callId = context.pendingNativeToolCallId;
    const result =
      unchangedReceipt ??
      JSON.parse(
        JSON.stringify(
          context.options.task.nativeToolResultMode === 'evidence_references'
            ? {
                contentLocation: 'current_task_messages',
                evidenceIds: batch.items.map((item) => item.evidenceId),
                coverage: batch.coverage,
                conflicts: batch.conflicts,
                ...(batch.readMetadata ? { readMetadata: batch.readMetadata } : {}),
              }
            : batch,
        ),
      );
    if (!appendNativeToolResultMessage(context.nativeToolMessages, callId, result)) {
      stop(context, 'The evidence result did not match one pending tool call.', 'invalid_output');
      return complete();
    }
    context.pendingNativeToolCallId = undefined;
  }
  reportProgress(context, {
    type: 'evidence_search',
    status: 'completed',
    sourceKind: tool.sourceKind,
  });
  rememberAcceptedStagedRead(context, state, normalizedInput, batch);
  if (toolStatus === 'completed') {
    rememberCompletedConversationRead(context, tool.id, batch);
    reportAcceptedSearch(context);
  }
  finishToolEvent(context, toolStatus, next);
  context.currentEvidence = combined;
  if (observation) (context.checkedNativeObservations ??= new Set()).add(observation);
  context.lastCheckedNativeObservation = observation;
  // A checked unchanged result exhausts this exact logical scope, not every
  // other currently admitted read. An unprovable scope keeps the old safe ending.
  if (
    unchangedReceipt &&
    !rememberCheckedUnchangedScope(context, tool, normalizedInput, unchangedReceipt)
  )
    context.finalizeAfterUnchangedRead = true;
  return {
    phase: 'revised_response' as const,
    modelCalls,
    evidenceReferences: referencesFromBatch(combined),
    pendingOperation: undefined,
  };
}
