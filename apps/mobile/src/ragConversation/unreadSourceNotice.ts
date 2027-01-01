import {
  isUnavailableLiteratureCoverage,
  isUnavailableReadCoverage,
  type EvidenceCoverage,
  type MultiAgentCheckpointState,
} from '@orot/agent-runtime';
import { PUBLIC_WEB_SOURCE_ID } from '../externalMedicalEvidence/publicWebSources';
import { publicSearchFailureGaps } from '../aiFeatures/integration/publicSearchFailure';
import { answerNotice } from './answerNotices';
import { unreadSourceTitle } from './unreadSourceTitles';
import { appendConversationAppNotice } from './conversationA2UIAppNotices';
import type { RagConversationOutcome } from './outcome';

type Answer = Extract<RagConversationOutcome, { status: 'answer' }>;

/** Only the public web search can be left out as an optional external read, and
 * only it has these closed gaps. Literature reports its own failure instead. */
function isFailedPublicSearch(entry: EvidenceCoverage): boolean {
  return (
    entry.sourceKind === 'external_medical' &&
    entry.returnedCount === 0 &&
    !isUnavailableLiteratureCoverage(entry) &&
    (isUnavailableReadCoverage(entry) ||
      Object.values<string>(publicSearchFailureGaps).includes(entry.gaps[0]!))
  );
}

const isUsedPublicSearch = (entry: EvidenceCoverage) =>
  entry.returnedCount > 0 &&
  entry.searchedSourceIds.includes(PUBLIC_WEB_SOURCE_ID);

export type WebSearchStatus =
  MultiAgentCheckpointState['initialSearchStatus'] | 'later_unavailable';

/** The status behind the app's one web search notice. When only a later search
 * failed, the notice must not deny the web results that the answer already uses. */
export function webSearchStatus(result: {
  readonly checkpoint: Pick<MultiAgentCheckpointState, 'initialSearchStatus'>;
  readonly coverage?: readonly EvidenceCoverage[];
}): WebSearchStatus {
  const { initialSearchStatus } = result.checkpoint;
  if (
    (initialSearchStatus ?? 'success') !== 'success' ||
    !result.coverage?.some(isFailedPublicSearch)
  )
    return initialSearchStatus;
  return initialSearchStatus === 'success' ||
    result.coverage.some(isUsedPublicSearch)
    ? 'later_unavailable'
    : 'unavailable';
}

/** Names, in the app language, the local sources this run could not read.
 * The runtime validated each local marker or explicit literature failure
 * before admitting it. Model prose cannot add or hide a missing source. */
export function unreadSourceNames(
  coverage: readonly EvidenceCoverage[],
): readonly string[] {
  return [
    ...new Set(
      coverage
        .filter(
          entry =>
            (entry.unavailable === true && !isFailedPublicSearch(entry)) ||
            isUnavailableLiteratureCoverage(entry),
        )
        .map(unreadSourceTitle),
    ),
  ];
}

/** Shows an app-owned notice beside an accepted answer whenever a source was
 * unreadable, so the gap stays visible even if the model never mentions it. */
export function withUnreadSourceNotice<T extends RagConversationOutcome>(
  outcome: T,
  coverage: readonly EvidenceCoverage[],
): T | Answer {
  if (outcome.status !== 'answer') return outcome;
  const names = unreadSourceNames(coverage);
  const excluded = answerNotice(
    'ragConversation.unreadSource.memoryPartlyExcluded',
  );
  const notices = [
    ...(names.length
      ? [
          answerNotice('ragConversation.unreadSource.notice', {
            sources: names.join(', '),
          }),
        ]
      : []),
    ...(coverage.some(entry => entry.limitations?.includes(excluded))
      ? [excluded]
      : []),
  ];
  return notices.reduce<T | Answer>(
    (answer, notice) => appendConversationAppNotice(answer as Answer, notice),
    outcome,
  );
}
