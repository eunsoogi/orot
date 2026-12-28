import type { JsonValue } from '@orot/model-runtime';
import {
  isUnavailableLiteratureCoverage,
  isUnavailableReadCoverage,
  type TaskResponderInput,
} from '@orot/agent-runtime';
import { publicSearchFailureGaps } from '../aiFeatures/integration/publicSearchFailure';
import {
  requestsLiteratureExplanation,
  optionalPossibilityLiteratureRequest,
} from './literatureIntent';
import { requestsRoutedPossibilityReport } from './structuredPossibilityReport';
import { isObject } from './taskHistory';

/** True when the user explicitly asked to search the web or online sources. */
export function requestsExplicitWebSearch(request: string): boolean {
  return /(?:웹|인터넷|온라인).*(?:검색|찾|확인)|(?:search|look up|find).*\b(?:web|internet|online)\b|\b(?:web|internet|online)\b.*(?:search|look up|find)/iu.test(
    request,
  );
}

/** Only optional public search availability may be missing from a grounded local-record
 * answer. Citation binding, clinical validation and freshness still run normally.
 * No external claim, local coverage gap, conflict or literature request qualifies.
 * An explicitly ranked local sample retains its ordinary bounded scope. */
export function acceptsLocalPublicSearchFallback(
  value: JsonValue,
  input: TaskResponderInput,
): boolean {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    !('answerKind' in value) ||
    value.answerKind !== 'grounded' ||
    requestsLiteratureExplanation(input.request) ||
    requestsExplicitWebSearch(input.request) ||
    input.evidence.conflicts.length ||
    !input.evidence.items.length ||
    input.evidence.items.some(
      item => !['personal_record', 'reviewed_memory'].includes(item.sourceKind),
    )
  )
    return false;
  const local = input.evidence.coverage.filter(
    entry => entry.sourceKind !== 'external_medical',
  );
  const external = input.evidence.coverage.filter(
    entry => entry.sourceKind === 'external_medical',
  );
  return (
    local.length > 0 &&
    external.length > 0 &&
    input.evidence.items.every(item =>
      local.some(
        entry =>
          entry.sourceKind === item.sourceKind &&
          entry.searchedSourceIds.includes(item.sourceId),
      ),
    ) &&
    local.some(entry => !isUnavailableReadCoverage(entry)) &&
    local.every(
      entry =>
        isUnavailableReadCoverage(entry) ||
        (!entry.gaps.length &&
          (!entry.truncated || entry.selectionMethod === 'ranked_retrieval')),
    ) &&
    external.every(
      entry =>
        isUnavailableReadCoverage(entry) ||
        (isUnavailableLiteratureCoverage(entry) &&
          requestsRoutedPossibilityReport(input) &&
          optionalPossibilityLiteratureRequest(
            input.request,
            'possibilities',
            isObject(input.context) &&
              input.context.typedPossibilityReport === true,
          )) ||
        (entry.returnedCount === 0 &&
          entry.searchedSourceIds.length === 1 &&
          entry.searchedSourceIds[0] === 'public-web' &&
          entry.gaps.length === 1 &&
          Object.values(publicSearchFailureGaps).some(
            gap => gap === entry.gaps[0],
          )),
    )
  );
}
