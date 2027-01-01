import {
  isUnavailableReadCoverage,
  type EvidenceCoverage,
} from '@orot/agent-runtime';
import { publicSearchFailureGaps } from '../aiFeatures/integration/publicSearchFailure';
import { PUBLIC_WEB_SOURCE_ID } from '../externalMedicalEvidence/publicWebSources';

const softPublicGaps: ReadonlySet<string> = new Set(
  Object.values(publicSearchFailureGaps),
);

/** Only a completed, inventory-backed local search can establish that the
 * report found no evidence. Optional public failure cannot establish that.
 */
export function possibilityCheckedEmpty(coverage: readonly EvidenceCoverage[]) {
  const completeZero = (item: EvidenceCoverage) =>
    item.returnedCount === 0 &&
    item.unavailable !== true &&
    !item.truncated &&
    item.gaps.length === 0 &&
    item.nextCursor === undefined;
  return (
    coverage.some(
      item =>
        item.sourceKind === 'personal_record' &&
        item.selectionMethod === 'ranked_retrieval' &&
        completeZero(item),
    ) &&
    coverage.every(
      item =>
        completeZero(item) ||
        (item.sourceKind === 'external_medical' &&
          item.returnedCount === 0 &&
          (isUnavailableReadCoverage(item) ||
            (item.unavailable !== true &&
              item.truncated &&
              item.nextCursor === undefined &&
              item.searchedSourceIds.length === 1 &&
              item.searchedSourceIds[0] === PUBLIC_WEB_SOURCE_ID &&
              item.gaps.length === 1 &&
              softPublicGaps.has(item.gaps[0]!)))),
    )
  );
}
