import { useLayoutEffect, useRef } from 'react';
import type { useOverviewOwnedHealthWidgets } from './OverviewOwnedHealthWidgets';
import type { useStartupOverviewReportViews } from './StartupOverviewReportViews';

type ReportKind = 'summary' | 'possibility';

/** A send-model setup failure cannot replace an already admitted archive report.
 * Its startup owner still independently retires on protection or source changes. */
export function useOverviewReportHandoff(
  startup: ReturnType<typeof useStartupOverviewReportViews>,
  health: ReturnType<typeof useOverviewOwnedHealthWidgets>,
  active: boolean,
  runtimeActive: boolean,
) {
  const handedOff = useRef({ summary: false, possibility: false });
  const summarySettled =
    health.summarySettled &&
    !(
      startup.summaryReceipt === 'ready' &&
      health.summarySettledWithoutArchiveLease
    );
  const possibilitySettled =
    health.possibilitySettled &&
    !(
      startup.possibilityReceipt === 'ready' &&
      health.possibilitySettledWithoutArchiveLease
    );
  useLayoutEffect(() => {
    if (runtimeActive && summarySettled) handedOff.current.summary = true;
    if (runtimeActive && possibilitySettled)
      handedOff.current.possibility = true;
  }, [runtimeActive, summarySettled, possibilitySettled]);

  return (kind: ReportKind) =>
    active &&
    !handedOff.current[kind] &&
    (!runtimeActive ||
      !(kind === 'summary' ? summarySettled : possibilitySettled));
}
