import { render, screen } from '@testing-library/react-native';
import { appRouteIsScrollable } from '../../navigation/appContentLayoutPolicy';
import { ScheduleRoute } from '../ScheduleRoute';
import {
  bridge,
  repository,
  syncedCalendar,
} from '../../calendar/testSupport/calendarLinkingTestFixtures';

test('uses one vertical owner and one title across calendar recovery and loaded content', async () => {
  expect(
    appRouteIsScrollable({ key: 'schedule', name: 'schedule' }, 'schedule'),
  ).toBe(false);
  const repo = repository(async () => []);
  function route(appointmentState: 'loading' | 'failed' | 'ready') {
    return (
      <ScheduleRoute
        appointmentRepository={appointmentState === 'ready' ? repo : null}
        appointmentState={appointmentState}
        bridge={bridge()}
        calendarSync={syncedCalendar([])}
        onRetry={jest.fn()}
        onOpenAppointments={jest.fn()}
        onOpenMedicalAppointments={jest.fn()}
        onAppointmentsChanged={jest.fn()}
      />
    );
  }
  const view = await render(route('loading'));
  for (const state of ['failed', 'ready'] as const) {
    await view.rerender(route(state));
    expect(screen.getAllByRole('header', { name: '일정' })).toHaveLength(1);
    if (state === 'ready') {
      expect(screen.getAllByTestId('calendar-screen')).toHaveLength(1);
    } else {
      expect(screen.queryByTestId('calendar-screen')).toBeNull();
    }
    expect(screen.queryByTestId('records-section-tabs')).toBeNull();
  }
  const calendar = screen.getByTestId('schedule-continuous-calendar');
  const scroll = screen.getByTestId('calendar-screen');
  const weekdays = screen.getByTestId('calendar-weekday-row');
  expect(calendar).toContainElement(scroll);
  expect(calendar).toContainElement(weekdays);
  expect(scroll).not.toContainElement(weekdays);
  expect(screen.queryByTestId('navigation-route-scroll')).toBeNull();
});
