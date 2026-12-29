import { isWithinLocalDays } from '@orot/agent-runtime';
import type { ManualHistoryEvidence, ManualHistoryQuery } from '@orot/domain';
import {
  manualHistoryEvidenceLaneLimits,
  type ManualHistoryRepository,
} from '@orot/storage';
import type { EvidenceCandidateScope } from './evidenceCandidateScope';

const {
  candidates: MAX_MANUAL_HISTORY_CANDIDATES,
  matches: MANUAL_HISTORY_QUERY_LIMIT,
  terms: MAX_MANUAL_HISTORY_TERMS,
  termLength: MAX_MANUAL_HISTORY_TERM_LENGTH,
} = manualHistoryEvidenceLaneLimits;

export interface ManualHistoryCandidateSelection {
  readonly candidates: readonly ManualHistoryEvidence[];
  readonly hasMoreCandidates: boolean;
  /** An entry without a date matches the search and is not in the period. */
  readonly undatedMatch?: true;
}

export function manualHistoryCandidateDates(
  scope?: EvidenceCandidateScope,
): Pick<
  ManualHistoryQuery,
  'dateStatus' | 'effectiveDateFrom' | 'effectiveDateThrough'
> {
  if (!scope?.timeRange) return {};
  const from = Date.parse(scope.timeRange.fromInclusive);
  const to = Date.parse(scope.timeRange.toExclusive);
  if (!Number.isFinite(from) || !Number.isFinite(to) || from >= to) {
    throw new RangeError('Evidence time range must advance.');
  }
  if (scope.localDays)
    return {
      dateStatus: 'known',
      effectiveDateFrom: scope.localDays.first,
      effectiveDateThrough: scope.localDays.last,
    };
  return {
    dateStatus: 'known',
    effectiveDateFrom: new Date(from).toISOString().slice(0, 10),
    effectiveDateThrough: new Date(to - 1).toISOString().slice(0, 10),
  };
}

function dateOverlapsRange(
  entry: ManualHistoryEvidence,
  scope?: EvidenceCandidateScope,
): boolean {
  if (!scope?.timeRange) return true;
  if (entry.effectiveDate.status !== 'known') return false;
  if (scope.localDays)
    return isWithinLocalDays(entry.effectiveDate.date, scope.localDays);
  const start = Date.parse(`${entry.effectiveDate.date}T00:00:00.000Z`);
  const end = start + 24 * 60 * 60 * 1000;
  const from = Date.parse(scope.timeRange.fromInclusive);
  const to = Date.parse(scope.timeRange.toExclusive);
  return end > from && start < to;
}

export function manualHistoryCandidateTerms(query: string): string[] {
  const terms = query.normalize('NFKC').match(/[\p{L}\p{M}\p{N}]{2,}/gu) ?? [];
  return [...new Set(terms)]
    .slice(0, MAX_MANUAL_HISTORY_TERMS)
    .map(term => term.slice(0, MAX_MANUAL_HISTORY_TERM_LENGTH));
}

function isUndatedMatch(
  entry: ManualHistoryEvidence,
  terms: readonly string[],
): boolean {
  const text = entry.text.normalize('NFKC').toLowerCase();
  return (
    entry.effectiveDate.status === 'unknown' &&
    terms.some(term => text.includes(term.toLowerCase()))
  );
}

/** Reads a small current-only window, with matching older entries alongside recent entries. */
export async function readManualHistoryCandidates(
  repository: ManualHistoryRepository,
  query: string,
  signal: AbortSignal | undefined,
  scope?: EvidenceCandidateScope,
): Promise<ManualHistoryCandidateSelection> {
  if (signal?.aborted)
    throw new Error('The local evidence request was cancelled.');
  if (
    scope?.selection === 'health_overview' ||
    scope?.selection === 'medical_documents'
  )
    return { candidates: [], hasMoreCandidates: false };

  const range = manualHistoryCandidateDates(scope);
  const terms = manualHistoryCandidateTerms(query);
  let undatedMatch = false;
  let candidates: ManualHistoryEvidence[] = [];
  let hasMoreCandidates = false;
  if (scope?.sourceIds) {
    const ids = [...new Set(scope.sourceIds)];
    hasMoreCandidates = ids.length > MAX_MANUAL_HISTORY_CANDIDATES;
    const selected = (
      await Promise.all(
        ids
          .slice(0, MAX_MANUAL_HISTORY_CANDIDATES)
          .map(id => repository.getEvidence(id)),
      )
    ).filter(entry => entry !== null);
    candidates = selected.filter(entry => dateOverlapsRange(entry, scope));
    undatedMatch =
      scope.localDays !== undefined &&
      selected.some(entry => isUndatedMatch(entry, terms));
  } else {
    const lanes = (dates: ReturnType<typeof manualHistoryCandidateDates>) =>
      repository.listEvidenceLanes
        ? repository.listEvidenceLanes(dates, terms)
        : readIndividualLanes(repository, dates, terms);
    const { recent, matching } = await lanes(range);
    // Only the fact that a match exists leaves this read. Its text, its
    // identity and the number of matches do not.
    if (scope?.localDays && terms.length > 0)
      undatedMatch = (await lanes({ dateStatus: 'unknown' })).matching.some(
        entries => entries.length > 0,
      );
    hasMoreCandidates =
      recent.length > MAX_MANUAL_HISTORY_CANDIDATES ||
      matching.some(entries => entries.length >= MANUAL_HISTORY_QUERY_LIMIT);
    const byId = new Map<string, ManualHistoryEvidence>();
    for (const entries of matching) {
      for (const entry of entries) byId.set(entry.sourceEntryId, entry);
    }
    for (const entry of recent) byId.set(entry.sourceEntryId, entry);
    candidates = [...byId.values()].slice(0, MAX_MANUAL_HISTORY_CANDIDATES);
    hasMoreCandidates ||= byId.size > MAX_MANUAL_HISTORY_CANDIDATES;
  }

  if (signal?.aborted)
    throw new Error('The local evidence request was cancelled.');
  return {
    candidates,
    hasMoreCandidates,
    ...(undatedMatch && { undatedMatch }),
  };
}

/** Preserve the existing read sequence for adapters without the bounded SQL capability. */
async function readIndividualLanes(
  repository: ManualHistoryRepository,
  range: ReturnType<typeof manualHistoryCandidateDates>,
  terms: readonly string[],
) {
  const recent = await repository.listEvidence({
    ...range,
    limit: MAX_MANUAL_HISTORY_CANDIDATES + 1,
  });
  const matching = await Promise.all(
    terms.map(search =>
      repository.listEvidence({
        ...range,
        search,
        limit: MANUAL_HISTORY_QUERY_LIMIT,
      }),
    ),
  );
  return { recent, matching };
}
