import { useLayoutEffect, useRef } from 'react';
import type { useOverviewOwnedHealthWidgets } from './OverviewOwnedHealthWidgets';
import type { useStartupOverviewReportViews } from './StartupOverviewReportViews';

/** A send-model setup failure cannot replace an already admitted archive report.
 * Its startup owner still independently retires on protection or source changes.
 * Only Disease Possibility has a startup preview; Health Record Summary was removed. */
export function useOverviewReportHandoff(
  startup: ReturnType<typeof useStartupOverviewReportViews>,
  health: ReturnType<typeof useOverviewOwnedHealthWidgets>,
  active: boolean,
  runtimeActive: boolean,
) {
  const handedOff = useRef(false);
  const possibilitySettled =
    health.possibilitySettled &&
    !(
      (startup.possibilityReceipt === 'ready' ||
        startup.possibilityReceipt === 'verified-empty') &&
      health.possibilitySettledWithoutArchiveLease
    );
  useLayoutEffect(() => {
    if (runtimeActive && possibilitySettled) handedOff.current = true;
  }, [runtimeActive, possibilitySettled]);

  return () =>
    active && !handedOff.current && (!runtimeActive || !possibilitySettled);
}
