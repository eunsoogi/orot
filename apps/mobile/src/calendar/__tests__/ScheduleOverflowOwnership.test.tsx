import '../../../test-support/mocks/safeArea';
import {
  act,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { NavigationGeometryProvider } from '../../navigation/NavigationGeometryProvider';
import { mockMeasuredModalBody } from '../../layout/testSupport/measuredModalBodyFixture';
import {
  firstShortModal,
  modalWindowSensorID,
  tallModalPresenter,
} from '../../layout/testSupport/firstShortModalGeometryFixture';
import { ScheduleMonthGrid } from '../ScheduleMonthGrid';
import { event } from '../testSupport/calendarLinkingTestFixtures';

const id = 'schedule-event-sheet-close';
const escapeID = id + '-escape';
const date = '2035-06-02';
const entries = Array.from({ length: 7 }, (_, i) => ({
  event: event('Synthetic day row ' + i),
  rowKey: 'synthetic-' + i,
  canSelect: false,
  isNextVisit: false,
}));
it.each(['left', 'right', 'compact'] as const)(
  'owns the overflow-day Close in %s without selecting an event',
  async side => {
    const lifetime = mockMeasuredModalBody();
    try {
      lifetime.resize(416);
      const selectEvent = jest.fn();
      await render(
        <NavigationGeometryProvider>
          <ScheduleMonthGrid
            days={[{ dateKey: date, dayNumber: 2, belongsToMonth: true }]}
            eventsForDay={() => entries}
            todayDate={date}
            focusedDate={date}
            focusDate={jest.fn()}
            width={880}
            largeText={false}
            selectedEvent={null}
            selectionDisabled={false}
            selectEvent={selectEvent}
          />
        </NavigationGeometryProvider>,
      );
      if (side !== 'compact') {
        const parent = screen.getByTestId(modalWindowSensorID, {
          includeHiddenElements: true,
        });
        await fireEvent(parent, 'geometryChange', {
          nativeEvent: tallModalPresenter(side),
        });
      }
      const opener = screen.getByTestId('schedule-date-event-overflow');
      await fireEvent.press(opener);
      const sheet = await screen.findByTestId('schedule-event-sheet');
      expect(sheet).toHaveProp(
        'presentationStyle',
        side === 'compact' ? 'pageSheet' : 'overFullScreen',
      );
      expect(sheet).toHaveProp('allowSwipeDismissal', side === 'compact');
      expect(within(sheet).getByText('Synthetic day row 6')).toBeVisible();
      const early = Boolean(within(sheet).queryByTestId(id));
      if (side === 'compact') {
        expect(early).toBe(true);
        await fireEvent.press(within(sheet).getByTestId(id));
      } else {
        const sensor = within(sheet).getByTestId(modalWindowSensorID, {
          includeHiddenElements: true,
        });
        const first = {
          ...firstShortModal(side),
          dockedKeyboardFrame: undefined,
        };
        await fireEvent(sensor, 'geometryChange', { nativeEvent: first });
        const short = within(sheet).queryByTestId(escapeID);
        if (short) expect(short).toHaveStyle({ bottom: 16 });
        const stale = within(sheet).queryByTestId(id)?.props.onPress;
        await fireEvent(sensor, 'geometryChange', {
          nativeEvent: firstShortModal(side),
        });
        expect(within(sheet).queryByTestId(escapeID)).toBeNull();
        await fireEvent(sensor, 'geometryChange', {
          nativeEvent: { windowDetached: first.windowObservationID },
        });
        const detached = Boolean(within(sheet).queryByTestId(id));
        if (typeof stale === 'function') await act(async () => stale());
        expect(within(sheet).getByText('Synthetic day row 6')).toBeVisible();
        await fireEvent(sensor, 'geometryChange', { nativeEvent: first });
        if (short) await fireEvent.press(within(sheet).getByTestId(id));
        else await fireEvent(sheet, 'requestClose');
        expect({ early, short: Boolean(short), detached }).toEqual({
          early: false,
          short: true,
          detached: false,
        });
      }
      expect(screen.queryByTestId('schedule-event-sheet')).toBeNull();
      expect(screen.getByTestId('schedule-date-event-overflow')).toBe(opener);
      expect(selectEvent).not.toHaveBeenCalled();
    } finally {
      lifetime.restore();
    }
  },
);
