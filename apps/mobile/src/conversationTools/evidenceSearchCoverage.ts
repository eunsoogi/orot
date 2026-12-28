import type {
  EvidenceBatch,
  EvidenceItem,
  EvidenceSearchRequest,
} from '@orot/agent-runtime';

/** Coverage describes returned provider projections without claiming exhaustive raw retrieval. */
function resultCoverage(
  coverage: EvidenceBatch['coverage'],
  request: EvidenceSearchRequest,
  sourceKind: EvidenceItem['sourceKind'],
  items: readonly EvidenceItem[],
  truncated: boolean,
  failure?: string,
) {
  const base = coverage.find(value => value.sourceKind === sourceKind);
  // Preserve non-blocking unavailable markers from snapshot-level optional reads
  // (e.g. reviewed_memory where all rows were excluded) when no rows or hard failure occurred.
  const unavailable = Boolean(
    base?.unavailable && items.length === 0 && !failure,
  );
  return {
    sourceKind,
    // Only the application snapshot can attest that ranked selection covered a complete local inventory.
    ...(base?.selectionMethod && !unavailable
      ? { selectionMethod: base.selectionMethod }
      : {}),
    searchedSourceIds: [...new Set(items.map(item => item.sourceId))],
    ...(request.allowedScope.timeRange
      ? { requestedTimeRange: request.allowedScope.timeRange }
      : {}),
    gaps: [...(base?.gaps ?? []), ...(failure ? [failure] : [])],
    // The rows that were left out stay a stated limit of every read of this source.
    ...(base?.limitations ? { limitations: base.limitations } : {}),
    truncated: unavailable ? false : Boolean(base?.truncated || truncated),
    ...(unavailable ? { unavailable: true as const } : {}),
    resultLimit: request.resultLimit,
    returnedCount: items.length,
  };
}

/** Keep a single request/source identity while observing the latest coverage
 * after a lazily loaded snapshot, including failure fallback. */
export function bindResultCoverage(
  currentCoverage: () => EvidenceBatch['coverage'],
  request: EvidenceSearchRequest,
  sourceKind: EvidenceItem['sourceKind'],
) {
  return (
    items: readonly EvidenceItem[],
    truncated: boolean,
    failure?: string,
  ) =>
    resultCoverage(
      currentCoverage(),
      request,
      sourceKind,
      items,
      truncated,
      failure,
    );
}
