import { ExternalReadFailedError, ExternalReadOutcomeUnknownError } from './externalReadFailure';
import type { EvidenceBatch, EvidenceSearchTool } from './contracts';
import type { RuntimeContext } from './runtimeContext';
import type { WorkflowState } from './state';
import { journalsEvidenceSearch } from './journaledEvidenceSearch';

/** Closed gap tokens: no adapter error text or record content reaches the model. */
export const LOCAL_READ_UNAVAILABLE_GAP = 'local_read_unavailable';
export const EXTERNAL_READ_UNAVAILABLE_GAP = 'external_read_unavailable';

export function unavailableReadBatch(tool: EvidenceSearchTool, resultLimit: number): EvidenceBatch {
  const gap =
    tool.execution === 'external_read_only'
      ? EXTERNAL_READ_UNAVAILABLE_GAP
      : LOCAL_READ_UNAVAILABLE_GAP;
  return {
    items: [],
    coverage: [
      {
        sourceKind: tool.sourceKind,
        searchedSourceIds: [],
        gaps: [gap],
        truncated: false,
        resultLimit,
        returnedCount: 0,
        unavailable: true,
      },
    ],
    conflicts: [],
  };
}

/** A first optional search may precede local evidence; the existing graph
 * still requires remaining evidence before an answer. */
export function optionalExternalGap<TResult>(
  context: RuntimeContext<TResult>,
  state: WorkflowState,
  tool: EvidenceSearchTool,
  resultLimit: number,
  error: unknown,
  durableUnknown = false,
): EvidenceBatch | undefined {
  const allowed = context.options.task.allowOptionalExternalFallback;
  if (
    tool.execution !== 'external_read_only' ||
    !(typeof allowed === 'function' ? allowed(tool.id) : allowed)
  )
    return undefined;
  const loaded = context.currentEvidence.items.length > 0;
  const permitted =
    error instanceof ExternalReadFailedError ||
    (durableUnknown && error instanceof ExternalReadOutcomeUnknownError)
      ? loaded || state.initialSearchStatus === 'pending'
      : !(error instanceof ExternalReadOutcomeUnknownError) &&
        loaded &&
        !journalsEvidenceSearch(context, tool);
  return permitted ? unavailableReadBatch(tool, resultLimit) : undefined;
}
