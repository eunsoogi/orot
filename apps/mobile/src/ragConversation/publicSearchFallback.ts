import type { JsonValue } from '@orot/model-runtime';
import {
  isUnavailableLiteratureCoverage,
  isUnavailableReadCoverage,
  type TaskResponderInput,
} from '@orot/agent-runtime';
import {
  PUBLIC_WEB_SOURCE_ID,
  isPublicWebReference,
} from '../externalMedicalEvidence/publicWebSources';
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

type Coverage = TaskResponderInput['evidence']['coverage'][number];

const searchedOnlyPublicWeb = (entry: Coverage) =>
  entry.searchedSourceIds.length === 1 &&
  entry.searchedSourceIds[0] === PUBLIC_WEB_SOURCE_ID;

/** A web search of this run that returned results without any gap. */
const isAcceptedPublicWeb = (entry: Coverage) =>
  searchedOnlyPublicWeb(entry) &&
  entry.returnedCount > 0 &&
  !entry.gaps.length &&
  entry.unavailable === undefined;

/** Only optional public search availability may be missing from a grounded local-record
 * answer. Citation binding, clinical validation and freshness still run normally.
 * Web results that an earlier search of the run returned stay usable; a result that no
 * such search accounts for, other external evidence, a local coverage gap, a conflict
 * and an explicit web or literature request do not qualify.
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
    !input.evidence.items.length
  )
    return false;
  const web = input.evidence.items.filter(isPublicWebReference);
  const records = input.evidence.items.filter(
    item => !isPublicWebReference(item),
  );
  const local = input.evidence.coverage.filter(
    entry => entry.sourceKind !== 'external_medical',
  );
  const external = input.evidence.coverage.filter(
    entry => entry.sourceKind === 'external_medical',
  );
  const acceptedWeb = external
    .filter(isAcceptedPublicWeb)
    .reduce((count, entry) => count + entry.returnedCount, 0);
  return (
    records.length > 0 &&
    external.length > 0 &&
    web.length <= acceptedWeb &&
    records.every(
      item =>
        ['personal_record', 'reviewed_memory'].includes(item.sourceKind) &&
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
        isAcceptedPublicWeb(entry) ||
        (isUnavailableLiteratureCoverage(entry) &&
          requestsRoutedPossibilityReport(input) &&
          optionalPossibilityLiteratureRequest(
            input.request,
            'possibilities',
            isObject(input.context) &&
              input.context.typedPossibilityReport === true,
          )) ||
        (entry.returnedCount === 0 &&
          searchedOnlyPublicWeb(entry) &&
          entry.gaps.length === 1 &&
          Object.values(publicSearchFailureGaps).some(
            gap => gap === entry.gaps[0],
          )),
    )
  );
}
