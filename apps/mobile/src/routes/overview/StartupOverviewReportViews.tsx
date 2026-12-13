import { createContext, useCallback, useContext, useRef } from 'react';
import type {
  StartupOverviewReportProgress,
  StartupOverviewReports,
} from './readStartupOverviewReports';
import { OverviewArtifactWidget } from './OverviewArtifactWidget';
import { OverviewPossibilityArtifact } from './OverviewPossibilityArtifact';
import {
  savedHealthSummaryLauncher,
  type HealthSummaryResult,
} from '../../ragConversation/healthSummary';

/** This phase carries only renderable data from the exact staged owner. A
 * normal route still owns interactive sources and the only conversation store. */
export type StartupOverviewReportInput =
  | {
      readonly state: 'loading';
      /** Widgets whose own read already settled while a sibling still reads. */
      readonly progress?: StartupOverviewReportProgress;
    }
  | { readonly state: 'unavailable' }
  | { readonly state: 'checked'; readonly reports: StartupOverviewReports };
export const StartupOverviewReportInputs = createContext<
  StartupOverviewReportInput | undefined
>(undefined);

/** The acquisition effect follows its live session, not the preview's React
 * lifetime. A retired preview must not reset an already adopted live card. */
export function useStartupReportHandoff() {
  const input = useContext(StartupOverviewReportInputs);
  const live = useRef(input);
  live.current = input;
  return useCallback(() => {
    const latest = live.current;
    return latest?.state === 'checked' ? latest.reports.handoff : undefined;
  }, []);
}

const ignore = () => {};
const savedNotices = (result: HealthSummaryResult) =>
  result.analysis.savedSummary?.status === 'saved'
    ? result.analysis.savedSummary.documentNotices
    : undefined;
/** The first displayed saved reports stay on screen until the live widget
 * settles its own result. The live conversation can be another session than
 * the one the startup read (the latest saved report can belong to any
 * conversation): that only stops the live widget from adopting this result
 * without a read (see `useStartupReportHandoff`). It never replaces what the
 * first display showed with an initial loading state. */
export function useStartupOverviewReportViews() {
  const input = useContext(StartupOverviewReportInputs);
  if (!input) return {};
  // A preview shows what its own read returned. Only an actual failed read,
  // or a changed startup owner (provider selection or database), is an error.
  const trusted = input.state === 'checked' && input.reports.current();
  // A settled widget renders while its sibling still reads, under the same
  // admitted owner check as the final result.
  const progress =
    input.state === 'loading' && input.progress?.current()
      ? input.progress
      : undefined;
  const summary = trusted ? input.reports.summary : progress?.summary;
  const possibility = trusted
    ? input.reports.possibility
    : progress?.possibility;
  const summaryPending = input.state === 'loading' && !summary;
  const possibilityPending = input.state === 'loading' && !possibility;
  return {
    summaryReceipt:
      summary?.status ??
      (summaryPending ? undefined : ('unavailable' as const)),
    possibilityReceipt:
      possibility?.status ??
      (possibilityPending ? undefined : ('unavailable' as const)),
    summarySaved:
      summary?.status === 'ready' && !summary.previous
        ? savedHealthSummaryLauncher(summary.result)
        : undefined,
    possibilitySavedDate:
      possibility?.status === 'ready'
        ? possibility.result.savedReportCreatedAt
        : undefined,
    summary: (
      <OverviewArtifactWidget
        intent="health-summary"
        message={
          summary?.status === 'unavailable' ? summary.message : undefined
        }
        displayOnly
        onCreate={ignore}
        state={
          summary?.status === 'ready'
            ? {
                status: 'settled',
                artifact: {
                  previous: summary.previous,
                  unrecoverable: summary.unrecoverable,
                  summary: {
                    result: summary.result,
                    onOpenSource: ignore,
                    onLinkError: ignore,
                    // Saved source labels, shown as inert chips.
                    openArchivedCitation: ignore,
                    controlsDisabled: true,
                  },
                  documentNotices: savedNotices(summary.result),
                },
              }
            : {
                status: summaryPending
                  ? 'loading'
                  : summary?.status === 'verified-empty'
                    ? 'empty'
                    : 'error',
              }
        }
      />
    ),
    possibility: (
      <OverviewPossibilityArtifact
        displayOnly
        onOpenCitation={ignore}
        verifiedEmpty={possibility?.status === 'verified-empty'}
        artifact={
          possibility?.status === 'ready'
            ? {
                state: 'ready',
                detail: possibility.result,
                create: ignore,
                canCreate: false,
                actionBusy: true,
              }
            : {
                state: possibilityPending
                  ? 'loading'
                  : possibility?.status === 'verified-empty'
                    ? 'empty'
                    : 'error',
                create: ignore,
                canCreate: false,
              }
        }
      />
    ),
  };
}
