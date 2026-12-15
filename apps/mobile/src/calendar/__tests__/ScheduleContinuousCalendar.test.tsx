import { fireEvent, render, waitFor } from '@testing-library/react-native';
import { Dimensions } from 'react-native';
import type { AppointmentRepository } from '@orot/storage';
import CalendarLinkingScreen from '../CalendarLinkingScreen';
import { ScheduleContinuousCalendar } from '../ScheduleContinuousCalendar';
import { event } from '../testSupport/calendarLinkingTestFixtures';
import type { CalendarBridge } from '../types';
import { useScheduleVisibleEvents } from '../useScheduleVisibleEvents';
import {
  SCHEDULE_WEEK_COUNT,
  schedulePinchAnchor,
  schedulePinchOffset,
  scheduleWeekAtOffset,
  scheduleWeekDays,
  scheduleWeekIndex,
  scheduleWeekHeight,
  scheduleWeekMonth,
  scheduleWeekOffset,
} from '../scheduleWeekLayout';

it('joins month and year boundaries without duplicating dates or allocating all weeks', () => {
  const index = scheduleWeekIndex('2035-12-31');
  expect(scheduleWeekDays(index).map(day => day.dateKey)).toEqual([
    '2035-12-30',
    '2035-12-31',
    '2036-01-01',
    '2036-01-02',
    '2036-01-03',
    '2036-01-04',
    '2036-01-05',
  ]);
  expect(scheduleWeekMonth(index)).toEqual({ year: 2036, month: 0 });
  expect(scheduleWeekDays(index + 1)[0].dateKey).toBe('2036-01-06');
  expect(
    scheduleWeekOffset(index + 1, 92, 44) - scheduleWeekOffset(index, 92, 44),
  ).toBe(136);
  expect(scheduleWeekIndex('1880-01-01')).toBeLessThan(index);
  expect(SCHEDULE_WEEK_COUNT).toBeGreaterThan(index + 5200);
});

it('expands above and below the midpoint, preserving the exact fractional week', () => {
  const title = 44;
  const center = scheduleWeekIndex('2035-12-31');
  const finger = 380;
  const y = scheduleWeekOffset(center, 92, title) + title + 23;
  const base = y - finger;
  const anchor = schedulePinchAnchor(y, 92, title);
  const next = schedulePinchOffset(anchor, 160, title, finger);
  expect(scheduleWeekAtOffset(next + finger, 160, title)).toBe(center);
  expect(anchor.fraction).toBe(0.25);
  expect(scheduleWeekOffset(center - 1, 160, title) - next).toBeLessThan(
    scheduleWeekOffset(center - 1, 92, title) - base,
  );
  expect(scheduleWeekOffset(center + 1, 160, title) - next).toBeGreaterThan(
    scheduleWeekOffset(center + 1, 92, title) - base,
  );
  expect(schedulePinchOffset(anchor, 160, title, finger + 21)).toBe(next - 21);
});

it('uses one bounded week list with a fixed weekday header and no horizontal controls or visit summary', async () => {
  const view = await render(<ScheduleRouteFixture />);
  const header = view.getByTestId('calendar-weekday-row');
  const list = view.getByTestId('calendar-screen');
  expect(view.getAllByTestId('calendar-screen')).toHaveLength(1);
  expect(view.queryByTestId('schedule-next-visit-summary')).toBeNull();
  expect(view.queryByTestId('calendar-next-month')).toBeNull();
  expect(view.queryByTestId('calendar-previous-month')).toBeNull();
  const target = scheduleWeekIndex('2030-01-01');
  const scale = Dimensions.get('window').fontScale;
  await fireEvent.scroll(list, {
    nativeEvent: {
      contentOffset: {
        x: 0,
        y: scheduleWeekOffset(
          target,
          scheduleWeekHeight(0, scale),
          Math.ceil(44 * Math.max(1, scale)),
        ),
      },
      contentSize: { width: 390, height: 50000000 },
      layoutMeasurement: { width: 390, height: 550 },
    },
  });
  expect(view.getByTestId('calendar-month-title')).toHaveTextContent(
    '2030년 1월',
  );
  expect(view.getByTestId('calendar-weekday-row')).toBe(header);
});

const repository = { list: async () => [] } as unknown as AppointmentRepository;
const bridge: CalendarBridge = {
  requestAccessAndListUpcomingEvents: async () => ({
    access: 'denied',
    events: [],
  }),
  findEvent: async () => ({ access: 'denied', event: null }),
  addEventStoreListener: () => ({ remove() {} }),
};

function ScheduleRouteFixture() {
  return (
    <CalendarLinkingScreen
      repository={repository}
      bridge={bridge}
      continuousSchedule
      flatSchedulePresentation
    />
  );
}

it('arbitrates two-finger pinch without leaving native one-finger scroll disabled', async () => {
  const view = await render(<ScheduleRouteFixture />);
  const region = view.getByTestId('schedule-week-viewport');
  const list = () => view.getByTestId('calendar-screen');
  const touch = (low: number, high: number) => {
    const touches = [
      { identifier: 1, pageY: low },
      { identifier: 2, pageY: high },
    ];
    return { nativeEvent: { touches, changedTouches: touches } };
  };
  const start = touch(100, 200);
  expect(region.props.onStartShouldSetResponderCapture(start)).toBe(true);
  await fireEvent(region, 'responderGrant', start);
  expect(list().props.scrollEnabled).toBe(false);
  await fireEvent(region, 'responderMove', touch(82, 218));
  await fireEvent(region, 'responderTerminate');
  expect(list().props.scrollEnabled).toBe(true);
});

it('reads only adjacent uncovered months with existing Calendar read access', async () => {
  const read = jest.fn(async (_start: string, _end: string) => ({
    access: 'fullAccess' as const,
    events: [],
  }));
  const rangeBridge = { listEventsInRange: read };
  const initial = scheduleWeekIndex('2035-12-29');
  const coverage = { startDay: '2035-12-01', endDay: '2036-01-01' };
  function Range({ granted }: { granted: boolean }) {
    useScheduleVisibleEvents(
      rangeBridge,
      granted ? 'fullAccess' : 'denied',
      initial,
      coverage,
    );
    return null;
  }
  const view = await render(<Range granted={false} />);
  expect(read).not.toHaveBeenCalled();
  await view.rerender(<Range granted />);
  await waitFor(() => expect(read).toHaveBeenCalledTimes(2));
  const spanDays = read.mock.calls.map(
    ([start, end]: [string, string]) =>
      (Date.parse(end) - Date.parse(start)) / 86_400_000,
  );
  expect(spanDays.every(days => days > 27 && days < 32)).toBe(true);
});

it('applies late entry positioning only if the calendar was untouched', async () => {
  const upcoming = event('Delayed visit', '2035-06-02T09:00:00Z');
  function Fixture({ loaded }: { loaded: boolean }) {
    return (
      <ScheduleContinuousCalendar
        access="denied"
        candidatesLoaded={loaded}
        events={loaded ? [upcoming] : []}
        linkedAppointment={null}
        selectedEvent={null}
        selectionDisabled={false}
        selectEvent={jest.fn()}
        rangeBridge={{}}
        coverage={null}
      />
    );
  }
  const untouched = await render(<Fixture loaded={false} />);
  await untouched.rerender(<Fixture loaded />);
  expect(untouched.getByTestId('calendar-month-title')).toHaveTextContent(
    '2035년 6월',
  );
  await untouched.unmount();
  const touched = await render(<Fixture loaded={false} />);
  const initialTitle = touched.getByTestId('calendar-month-title').props
    .children;
  await fireEvent(touched.getByTestId('schedule-week-viewport'), 'touchStart');
  await touched.rerender(<Fixture loaded />);
  expect(touched.getByTestId('calendar-month-title')).toHaveTextContent(
    initialTitle,
  );
});
