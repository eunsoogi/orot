import type { ReadSummary } from './OverviewHealthSummaryResult';
import { useEffect, type ReactElement } from 'react';

/** Expose the stock view with its admitted handoff status, not its JSX shape. */
export function startupCanonicalReportPresentation(
  settled: boolean,
  view: ReactElement,
) {
  return { settled, view };
}

/** Retire the local generation guard when this route actually unmounts. */
export function useRetireReportActionOnUnmount(ref: {
  current: Promise<unknown> | undefined;
}) {
  useEffect(
    () => () => {
      ref.current = undefined;
    },
    [ref],
  );
}

export type StartupSummaryReadState =
  | { status: 'loading' | 'empty' | 'error' }
  | { status: 'saved'; value: ReadSummary; key: string }
  | { status: 'source-changed'; key: string };
