import '../../../test-support/mocks/safeArea';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { NavigationGeometryProvider } from '../../navigation/NavigationGeometryProvider';
import { ScheduleMonthGrid } from '../ScheduleMonthGrid';
import { event } from '../testSupport/calendarLinkingTestFixtures';

const currentWindow = '10caf34c-cfb3-41bb-bb97-b8dcdf53b741';
const railReceipt = '262c5a3b-da68-432d-a0e6-819ccaaaccab';
const date = '2035-06-02';
const id = 'Synthetic calendar event';
const opener = `schedule-event-bar-${date}-${id}`;
const sheet = 'schedule-event-sheet';

test.each([
  ['unmeasured', 'pageSheet'],
  ['legacy', 'overFullScreen'],
  ['attached', 'overFullScreen'],
  ['explicitly-detached', 'pageSheet'],
  ['detached-tokenless', 'pageSheet'],
  ['reattached', 'overFullScreen'],
] as const)(
  'a real event press uses the authorized initial mode when %s',
  async (mode, expected) => {
    const selectEvent = jest.fn();
    await render(
      <NavigationGeometryProvider>
        <ScheduleMonthGrid
          days={[{ dateKey: date, dayNumber: 2, belongsToMonth: true }]}
          eventsForDay={() => [
            {
              event: event(id),
              rowKey: id,
              canSelect: false,
              isNextVisit: false,
            },
          ]}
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
    const sensor = screen.getByTestId('navigation-window-geometry-sensor', {
      includeHiddenElements: true,
    });
    const measure = (nativeEvent: object) =>
      fireEvent(sensor, 'geometryChange', { nativeEvent });
    const detach = () => measure({ windowDetached: currentWindow });
    const geometry = {
      windowObservationID: mode === 'legacy' ? undefined : currentWindow,
      windowBounds: { x: 0, y: 0, width: 880, height: 760 },
      safeAreaInsets: { top: 34, right: 0, bottom: 16, left: 0 },
      reservedRegionsSupported: true,
      reservedRegions: [],
      hasHinge: true,
      navigationSide: 'right',
      navigationWidth: 48,
      navigationFrame: { x: 816, y: 42, width: 48, height: 670 },
      attachedRailReceipt: railReceipt,
    };

    if (mode !== 'unmeasured') await measure(geometry);
    if (
      mode === 'explicitly-detached' ||
      mode === 'detached-tokenless' ||
      mode === 'reattached'
    ) {
      await detach();
      if (mode === 'detached-tokenless')
        await measure({ ...geometry, windowObservationID: undefined });
      if (mode === 'reattached') await measure(geometry);
    }

    const displayedEvent = screen.getByTestId(opener);
    await fireEvent.press(displayedEvent);
    const opened = await screen.findByTestId(sheet);
    const initialStyle = opened.props.presentationStyle;
    expect(screen.getByTestId('schedule-event-detail-time')).toBeTruthy();
    if (mode === 'attached') await detach();
    const committedStyle = screen.getByTestId(sheet).props.presentationStyle;
    await fireEvent.press(screen.getByTestId('schedule-event-sheet-close'));
    expect(screen.queryByTestId(sheet)).toBeNull();
    expect(screen.getByTestId(opener)).toBe(displayedEvent);
    expect(selectEvent).not.toHaveBeenCalled();
    expect([initialStyle, committedStyle]).toEqual([expected, expected]);
  },
);
