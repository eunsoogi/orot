import type {
  GeneratedReportCitationSelection,
  GeneratedReportReader,
  SavedDailySourceTarget,
  StandaloneSummarySourceTarget,
} from './types';

type Target = GeneratedReportCitationSelection['target'];
export const requiresCurrentCatalogOwner = (target: Target) =>
  'visitQuestion' in target || 'savedDailyReport' in target;

export function isStandaloneReportSourceTarget(
  target: Target,
): target is SavedDailySourceTarget | StandaloneSummarySourceTarget {
  return 'standaloneSummaryRevision' in target || 'savedDailyReport' in target;
}

/** Both standalone report sources reopen under the existing local child route.
 * A Daily selection never falls through to a conversation archive. */
export function loadStandaloneReportSource(
  reader: GeneratedReportReader,
  selection: GeneratedReportCitationSelection,
  signal: AbortSignal,
  selected: () => boolean,
) {
  const { target, ordinal } = selection;
  if (!isStandaloneReportSourceTarget(target)) return;
  return 'savedDailyReport' in target
    ? reader.savedDailySource?.open(selection, signal, selected)
    : reader.standaloneSummarySources?.(target, ordinal, signal);
}
