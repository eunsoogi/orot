import type { LanguageModelMessage } from '@orot/model-runtime';
import { canonicalJson, utf8ByteLength } from './protocol';
import type {
  EvidenceBatch,
  EvidenceReference,
  EvidenceSearchTool,
  ExternalMedicalQueryConsentRequest,
} from './evidenceContracts';
import { observeUntilAbort } from './operationObservation';
import {
  appendNativeToolResultMessage,
  stageNativeToolResultMessage,
} from './nativeToolResultPublication';
import { referencesFromBatch } from './evidence';
import { evidenceIsFresh } from './toolResultEvidenceFreshness';
import { completeState, finishToolEvent, reportAcceptedSearch, stop } from './runtimeContext';
import type { searchToolStatus } from './coveragePolicy';
import type { RuntimeContext } from './runtimeContext';
import type { WorkflowState } from './state';

export type NativePublicMedicalResultReceiver = (offer: {
  readonly operationRunId: string;
  readonly operationKey: string;
  readonly nativeCallId: string;
  readonly signal: AbortSignal;
  readonly isCurrent: () => boolean;
  /** No input bytes or approval value. The original native owner consumes once. */
  take(): string | undefined;
}) => boolean | Promise<boolean>;

type Authorization = {
  readonly current: () => boolean;
  readonly signal: AbortSignal;
  close(): void;
  abort(): void;
};
type Proof = {
  readonly request: ExternalMedicalQueryConsentRequest;
  readonly receiver: NativePublicMedicalResultReceiver;
  readonly scope: Authorization;
  readonly bytes: string;
  readonly revoke: () => void;
};
const proofs = new WeakMap<EvidenceBatch, Proof>();
const maximumReplayBytes = 65_536;
const activeCanonicalOffers = new WeakSet<object>();

/** Read-only recognition: copied, serialized, retired and caller-made offers cannot bridge. */
export const isCanonicalNativePublicMedicalResult = (offer: object): boolean =>
  activeCanonicalOffers.has(offer);
const canonicalBatch = (batch: EvidenceBatch) => canonicalJson(JSON.parse(JSON.stringify(batch)));

export function bindNativePublicMedicalResult(
  batch: EvidenceBatch,
  request: ExternalMedicalQueryConsentRequest,
  receiver: NativePublicMedicalResultReceiver,
  scope: Authorization,
): boolean {
  if (scope.signal.aborted || !scope.current()) return false;
  const bytes = canonicalBatch(batch);
  if (utf8ByteLength(bytes) > maximumReplayBytes) return false;
  let open = true;
  const revoke = () => {
    if (!open) return;
    open = false;
    clearTimeout(timeout);
    scope.signal.removeEventListener('abort', revoke);
    scope.close();
    scope.abort();
  };
  // Close abandoned/invalid graph results even if their caller keeps its signal
  // alive. This does not extend the original native review/worker authority.
  const timeout = setTimeout(revoke, 120_000);
  scope.signal.addEventListener('abort', revoke, { once: true });
  const proof: Proof = {
    request,
    receiver,
    bytes,
    scope: { ...scope, current: () => open && !scope.signal.aborted && scope.current() },
    revoke,
  };
  proofs.set(batch, proof);
  if (!proof.scope.current()) {
    revoke();
    return false;
  }
  return true;
}

/** The canonical search already clones its output once, without JSON metadata. */
export function transferNativePublicMedicalResult(original: EvidenceBatch, clone: EvidenceBatch) {
  const proof = proofs.get(original);
  if (!proof) return;
  proofs.delete(original);
  proofs.set(clone, proof);
}

export async function publishGraphNativeToolResult<TResult>(
  context: RuntimeContext<TResult>,
  state: WorkflowState,
  tool: EvidenceSearchTool,
  batch: EvidenceBatch,
  nativeCallId: string,
  message: Extract<LanguageModelMessage, { role: 'tool' }>['result'],
): Promise<boolean> {
  const append = () =>
    appendNativeToolResultMessage(context.nativeToolMessages, nativeCallId, message);
  if (!tool.requiresNativePublicResult) return append();
  const proof = proofs.get(batch);
  proofs.delete(batch);
  if (!proof) return false; // Journal-restored or caller-constructed batch.
  const { request, scope, receiver } = proof;
  const current = () => !context.signal.aborted && scope.current();
  const abort = () => scope.abort();
  context.signal.addEventListener('abort', abort, { once: true });
  let spent = false;
  let activeOffer: object | undefined;
  try {
    if (
      !current() ||
      request.sourceId !== 'europe-pmc' ||
      request.operationKey !== state.pendingOperation?.operationKey ||
      request.operationRunId !== context.options.execution.operationRunId ||
      nativeCallId !== context.pendingNativeToolCallId ||
      tool.sourceKind !== 'external_medical' ||
      batch.items.some(
        (item) => item.sourceKind !== 'external_medical' || item.sourceId !== request.sourceId,
      ) ||
      batch.coverage.some((coverage) =>
        coverage.searchedSourceIds.some((id) => id !== request.sourceId),
      ) ||
      canonicalBatch(batch) !== proof.bytes
    )
      return false;
    const commitToolMessage = stageNativeToolResultMessage(
      context.nativeToolMessages,
      nativeCallId,
      message,
    );
    if (!commitToolMessage) return false;
    const offer = Object.freeze({
      operationRunId: request.operationRunId,
      operationKey: request.operationKey,
      nativeCallId,
      signal: scope.signal,
      isCurrent: current,
      take() {
        if (spent || !current()) return;
        spent = true;
        return proof.bytes;
      },
    });
    activeOffer = offer;
    activeCanonicalOffers.add(offer);
    const accepted = await observeUntilAbort(
      Promise.resolve().then(() => {
        return current() ? receiver(offer) : false;
      }),
      scope.signal,
    );
    return (
      accepted.kind === 'value' &&
      accepted.value === true &&
      spent &&
      current() &&
      commitToolMessage()
    );
  } catch {
    return false;
  } finally {
    if (activeOffer) activeCanonicalOffers.delete(activeOffer);
    context.signal.removeEventListener('abort', abort);
    proof.revoke();
  }
}

export function graphNativeEvidenceMessage(batch: EvidenceBatch, referencesOnly: boolean) {
  return JSON.parse(
    JSON.stringify(
      referencesOnly
        ? {
            contentLocation: 'current_task_messages',
            evidenceIds: batch.items.map((item) => item.evidenceId),
            coverage: batch.coverage,
            conflicts: batch.conflicts,
          }
        : batch,
    ),
  );
}

/** Existing Graph publication; the required native lane consumes the separate live source proof. */
export async function completeNativeEvidencePublication<TResult>(
  context: RuntimeContext<TResult>,
  state: WorkflowState,
  tool: EvidenceSearchTool,
  batch: EvidenceBatch,
  nativeCallId: string,
  next: readonly EvidenceReference[],
  toolStatus: ReturnType<typeof searchToolStatus>,
  hasDuplicate: boolean,
) {
  const combined = {
    items: [...context.currentEvidence.items, ...batch.items],
    coverage: [...context.currentEvidence.coverage, ...batch.coverage],
    conflicts: [...context.currentEvidence.conflicts, ...batch.conflicts],
  };
  if (hasDuplicate) {
    stop(context, 'The tool returned duplicate evidence.', 'invalid_output');
    return completeState();
  }
  if (combined.items.length && !(await evidenceIsFresh(context, combined))) return completeState();
  const result = graphNativeEvidenceMessage(
    batch,
    context.options.task.nativeToolResultMode === 'evidence_references',
  );
  if (
    !(tool.requiresNativePublicResult
      ? await publishGraphNativeToolResult(context, state, tool, batch, nativeCallId, result)
      : appendNativeToolResultMessage(context.nativeToolMessages, nativeCallId, result))
  ) {
    stop(context, 'The evidence result did not match one pending tool call.', 'invalid_output');
    return completeState();
  }
  // The full batch is already checked and remains in currentEvidence; the ToolMessage carries only its call identity and result.
  context.pendingNativeToolCallId = undefined;
  if (toolStatus === 'completed') reportAcceptedSearch(context);
  finishToolEvent(context, toolStatus, next);
  context.currentEvidence = combined;
  return {
    phase: 'revised_response' as const,
    evidenceReferences: referencesFromBatch(combined),
    pendingOperation: undefined,
  };
}
