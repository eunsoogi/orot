import { renderHook } from '@testing-library/react-native';
import {
  forgetCalendarAccessObservation,
  observeCalendarAccess,
} from '../../storage/calendarAccessRecord';
import type { GeneratedReportDetailPresentationState } from '../GeneratedReportDetailPresentation';
import { useCalendarBoundWithdrawal } from '../useCalendarBoundWithdrawal';

const ready = (calendarBound?: true) => ({
  current: {
    status: 'ready',
    generation: 1,
    detail: { paragraphs: [], ...(calendarBound ? { calendarBound } : {}) },
  } as GeneratedReportDetailPresentationState,
});

/** An open calendar-built daily report detail hides in the same turn as an
 * observed withdrawal, before any reread or stored write. Others stay. */
test.each([true, false])(
  'an open daily detail hides at once on observed calendar withdrawal (calendar-built: %s)',
  async calendarBound => {
    forgetCalendarAccessObservation();
    observeCalendarAccess('fullAccess');
    const abort = jest.fn();
    const setState = jest.fn();
    const state = ready(calendarBound ? true : undefined);
    const view = await renderHook(() =>
      useCalendarBoundWithdrawal(state, abort, setState),
    );
    observeCalendarAccess('denied');
    expect(setState.mock.calls).toEqual(
      calendarBound ? [[{ status: 'unavailable' }]] : [],
    );
    expect(abort).toHaveBeenCalledTimes(calendarBound ? 1 : 0);
    await view.unmount();
  },
);
