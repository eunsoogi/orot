import { stableJson } from '../../aiFeatures/integration/evidenceUtils';
import type { ArchivedCitationTarget } from '../../ragConversation/useArchivedCitationOpen';
import type {
  OverviewSummaryCandidate,
  OverviewSummaryStorage,
} from './overviewHealthSummaryRead';

type Lease = { readonly id: string; readonly version: number };

/** Read one located Summary as saved. Undefined when the presentation reader
 * cannot show it; 'mismatch' when it is the live turn's own Summary but its
 * stored copy differs. */
export async function readSavedOverviewSummary(
  storage: OverviewSummaryStorage,
  selected: string,
  owner: Lease,
  expected: OverviewSummaryCandidate | undefined,
  current: () => boolean,
) {
  const [row] = await storage.readSessionPresentationMany(
    owner.id,
    owner.version,
    [selected],
  );
  if (
    !current() ||
    row?.status !== 'complete' ||
    row.id !== selected ||
    row.sessionId !== owner.id ||
    !row.healthSummary
  )
    return undefined;
  const { healthSummary } = row;
  const saved = healthSummary.analysis.savedSummary;
  if (
    saved?.status === 'saved' &&
    saved.id !== healthSummary.reference.summaryId
  )
    return 'mismatch' as const;
  if (
    expected &&
    (stableJson(healthSummary.reference) !== stableJson(expected.reference) ||
      (expected.revision &&
        healthSummary.archivedSummaryRevision &&
        expected.revision !== healthSummary.archivedSummaryRevision))
  )
    return 'mismatch' as const;
  if (
    !healthSummary.archivedSummaryRevision ||
    (expected?.revision &&
      expected.revision !== healthSummary.archivedSummaryRevision) ||
    saved?.status !== 'saved'
  )
    return undefined;
  // The archive already admitted the exact committed body. Source freshness
  // affects later evidence use, not whether the stored report is readable.
  const target: ArchivedCitationTarget = {
    sessionId: owner.id,
    sessionVersion: owner.version,
    turnId: row.id,
    createdAt: row.createdAt,
    summary: {
      id: healthSummary.reference.summaryId,
      revision: healthSummary.archivedSummaryRevision,
    },
  };
  return { status: 'saved', result: healthSummary, target } as const;
}
