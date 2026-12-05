import { useEffect, type RefObject } from 'react';
import {
  calendarAccessWithdrawnNow,
  subscribeCalendarAccess,
} from '../storage/calendarAccessRecord';
import type { GeneratedReportDetailPresentationState } from './GeneratedReportDetailPresentation';

/** An open calendar-built daily report hides as soon as calendar withdrawal
 * is observed, in memory and before any reread or stored write. */
export function useCalendarBoundWithdrawal(
  stateRef: RefObject<GeneratedReportDetailPresentationState>,
  abort: () => void,
  setState: (state: GeneratedReportDetailPresentationState) => void,
) {
  useEffect(
    () =>
      subscribeCalendarAccess(() => {
        const state = stateRef.current;
        if (
          state.status === 'ready' &&
          state.detail.calendarBound &&
          calendarAccessWithdrawnNow()
        ) {
          abort();
          setState({ status: 'unavailable' });
        }
      }),
    [stateRef, abort, setState],
  );
}
