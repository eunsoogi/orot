import type { EvidenceBatch, EvidenceSearchTool } from './contracts';
import { hasIncompleteCoverage, isUnavailableReadCoverage } from './evidence';
import type { TaskResponderContract } from './contracts';
import { unavailableSearchBatch } from './initialEvidenceSearch';

/** A known retrieval failure, including an unreadable local source, is shown as
 * a failed tool, never as a quiet success. */
export function searchToolStatus(batch: EvidenceBatch): 'failed' | 'completed' {
  return unavailableSearchBatch(batch) ||
    (batch.items.length === 0 && batch.coverage.some(isUnavailableReadCoverage))
    ? 'failed'
    : 'completed';
}

/** A planned search that found nothing ends research, except when it only
 * reports an unreadable local source and the run already holds evidence: the
 * text research path then answers from that evidence, like native tool calls. */
export function emptySearchStops(batch: EvidenceBatch, priorCount: number): boolean {
  return (
    batch.items.length === 0 &&
    !(
      priorCount > 0 &&
      batch.coverage.length > 0 &&
      batch.coverage.every(isUnavailableReadCoverage)
    )
  );
}

/** Only local read-only tools, or an empty optional external read fallback, may report unavailable as non-blocking. */
export function misplacedUnavailableMarker(tool: EvidenceSearchTool, batch: EvidenceBatch) {
  if (tool.execution === 'local_read_only') return false;
  if (
    tool.execution === 'external_read_only' &&
    batch.items.length === 0 &&
    batch.coverage.every(
      (coverage) =>
        coverage.unavailable === true &&
        coverage.gaps.length === 1 &&
        coverage.gaps[0] === 'external_read_unavailable',
    )
  )
    return false;
  return batch.coverage.some((coverage) => coverage.unavailable !== undefined);
}

/** Distinguishes a ranked result page from missing input; conflicts and gaps always remain blocking. */
export function hasBlockingCoverage(
  batch: EvidenceBatch,
  allowBoundedExternalEvidence = false,
  allowRankedLocalEvidence = false,
  allowPagedGeneratedArtifacts = false,
): boolean {
  if (!allowBoundedExternalEvidence && !allowRankedLocalEvidence && !allowPagedGeneratedArtifacts)
    return hasIncompleteCoverage(batch);
  return hasIncompleteCoverage({
    ...batch,
    coverage: batch.coverage.map((coverage) =>
      (coverage.sourceKind === 'external_medical' && allowBoundedExternalEvidence) ||
      (coverage.sourceKind === 'generated_artifact' &&
        allowPagedGeneratedArtifacts &&
        coverage.selectionMethod === 'paged_retrieval') ||
      (coverage.sourceKind !== 'external_medical' &&
        allowRankedLocalEvidence &&
        coverage.selectionMethod === 'ranked_retrieval')
        ? { ...coverage, truncated: false }
        : coverage,
    ),
  });
}

/** Empty evidence and unstructured conflicts cannot support an opt-in partial result. */
export function canContinueWithPartialEvidence<TResult>(
  task: TaskResponderContract<TResult>,
  batch: EvidenceBatch,
): boolean {
  if (
    task.allowPartialEvidence !== true ||
    !batch.items.length ||
    !batch.coverage.length ||
    batch.conflicts.length
  )
    return false;
  return true;
}
