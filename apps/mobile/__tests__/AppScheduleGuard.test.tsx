import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { Alert } from 'react-native';
import type { AlertButton } from 'react-native';
import App from '../App';
import type { CalendarBridge, CalendarEvent } from '../src/calendar/types';
import { navigationText } from '../src/i18n/navigation';
import { createAppointmentStore } from '../test-helpers/appointmentStore';

jest.mock('../src/healthkit/commonObservations/importLocal', () => ({
  importLocalCommonObservations: jest.fn(),
}));
jest.mock('../src/healthkit/bloodPressure/importLocal', () => ({
  importLocalBloodPressure: jest.fn(),
  listLocalBloodPressureObservations: jest.fn(),
}));
jest.mock('../src/backup/backupSupport', () => ({
  prepareBackupSupport: jest.fn(async () => 'ready'),
}));
jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);

function createCalendarBridge(event: CalendarEvent): CalendarBridge {
  return {
    listUpcomingEvents: jest.fn(async () => ({
      access: 'fullAccess' as const,
      events: [event],
    })),
    requestAccessAndListUpcomingEvents: jest.fn(async () => ({
      access: 'fullAccess' as const,
      events: [event],
    })),
    findEvent: jest.fn(async () => ({
      access: 'fullAccess' as const,
      event,
    })),
    addEventStoreListener: jest.fn(() => ({ remove: jest.fn() })),
  };
}

test('guards a calendar draft and allows navigation after explicit save', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  const store = createAppointmentStore();
  const effectiveAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
  // Keep this one-day fixture at noon in the event’s Seoul timezone.
  effectiveAt.setUTCHours(3, 0, 0, 0);
  const event: CalendarEvent = {
    calendarEventIdentifier: 'selected-visit',
    effectiveAt: effectiveAt.toISOString(),
    endsAt: new Date(effectiveAt.getTime() + 60 * 60 * 1000).toISOString(),
    calendarEventSnapshot: {
      title: '새봄의원 진료',
      timeZoneIdentifier: 'Asia/Seoul',
      isAllDay: false,
      occurrenceDate: null,
      isDetached: false,
      recurrenceRules: [],
    },
  };
  await render(
    <App
      loadAppointments={async () => store.repository}
      loadRecordings={async () => []}
      calendarBridge={createCalendarBridge(event)}
    />,
  );

  await fireEvent.press(screen.getByTestId('navigation-tab-records'));
  await fireEvent.press(screen.getByTestId('records-open-schedule'));
  expect(screen.queryByTestId('calendar-connect')).toBeNull();
  // The grid opens a preview; only its explicit selection action creates a draft.
  const openEvent = async () =>
    fireEvent.press(
      await screen.findByRole('button', { name: /^새봄의원 진료,/ }),
    );
  await openEvent();
  expect(await screen.findByTestId('schedule-event-detail-time')).toBeTruthy();
  expect(screen.queryByTestId('calendar-selection')).toBeNull();
  await fireEvent.press(screen.getByTestId('schedule-event-sheet-close'));
  expect(screen.queryByTestId('calendar-selection')).toBeNull();
  await openEvent();
  await fireEvent.press(
    await screen.findByTestId('calendar-candidate-selected-visit'),
  );
  expect(screen.getByTestId('schedule-open-appointments')).toBeDisabled();
  expect(screen.getByTestId('open-medical-appointments')).toBeDisabled();

  // The contextual Back owns the transition and cannot discard a selected candidate.
  expect(screen.queryByTestId('navigation-tab-records')).toBeNull();
  expect(screen.queryByTestId('navigation-tab-overview')).toBeNull();
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    await fireEvent.press(screen.getByTestId('navigation-back'));
    await waitFor(() => expect(alert).toHaveBeenCalledTimes(attempt));
    expect(alert.mock.calls[0]?.[0]).toBe(navigationText.leaveUnsaved.title);
    await pressAlertButton(alert, 0);
    expect(screen.getByTestId('calendar-selection')).toBeTruthy();
  }

  await fireEvent.press(screen.getByTestId('calendar-confirm-selected'));
  expect(await screen.findByText('다음 외래 방문을 저장했어요.')).toBeTruthy();
  expect(screen.getByTestId('schedule-open-appointments')).toBeEnabled();
  await fireEvent.press(screen.getByTestId('navigation-back'));
  expect(await screen.findByTestId('records-title')).toBeVisible();
  await fireEvent.press(screen.getByTestId('navigation-tab-overview'));
  await waitFor(() =>
    expect(screen.getByTestId('overview-title')).toBeTruthy(),
  );
  expect(alert).toHaveBeenCalledTimes(2);
});

async function pressAlertButton(alert: jest.SpyInstance, index: number) {
  const buttons = alert.mock.calls.at(-1)?.[2] as AlertButton[] | undefined;
  const press = buttons?.[index]?.onPress;
  if (!press) throw new Error(`Alert button ${index} was not registered.`);
  await act(async () => {
    press();
    await Promise.resolve();
  });
}
