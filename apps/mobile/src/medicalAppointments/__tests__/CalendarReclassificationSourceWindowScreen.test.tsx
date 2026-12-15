import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import {
  createAppointmentRepository,
  createRecordRepository,
  runMigrations,
} from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { renderWithRootSafeArea } from '../../../test-support/safeAreaTestProviders';
import { createCalendarBridge } from '../../calendar/calendarBridge';
import { selectedProvider } from '../testSupport/MedicalAppointmentClassificationScreenTestFixtures';
import MedicalAppointmentClassificationScreen from '../MedicalAppointmentClassificationScreen';
import {
  native,
  provider,
  record,
} from '../testSupport/incrementalCalendarFixtures';

/**
 * The screen's events come from the schedule window (local midnight onward),
 * while the default upcoming read starts at the current instant. A run must
 * re-prove the screen's own window, not the narrower default one.
 */
test('classifies schedule-window events that the default upcoming read omits', async () => {
  const lane = openSqliteTestDatabase(':memory:');
  try {
    await runMigrations(lane.database);
    const events = Array.from({ length: 9 }, (_, index) => record(index + 1));
    const synthetic = native(events);
    // The first event already started today, so the default read omits it.
    const defaultRead = synthetic.listUpcomingEvents.getMockImplementation()!;
    synthetic.listUpcomingEvents.mockImplementation(async () => ({
      ...(await defaultRead()),
      events: events.slice(1),
    }));
    const listScheduleUpcomingEvents = jest.fn(
      async (fromInclusive: string, toExclusive: string) => ({
        access: 'fullAccess' as const,
        events,
        query: {
          fromInclusive,
          toExclusive,
          horizonYears: 1 as const,
          resultLimit: null,
          complete: true,
          omittedEventCount: 0,
        },
      }),
    );
    const bridge = createCalendarBridge({
      ...synthetic,
      listScheduleUpcomingEvents,
      requestEventAccess: async () => 'fullAccess',
      addListener: jest.fn(),
      removeListeners: jest.fn(),
    });
    const source = await bridge.listScheduleUpcomingEvents!(
      '2035-06-02T00:00:00.000Z',
      '2036-06-03T00:00:00.000Z',
    );
    const generate = provider();
    const choice = selectedProvider();
    await renderWithRootSafeArea(
      <MedicalAppointmentClassificationScreen
        bridge={bridge}
        calendarSync={{
          access: 'fullAccess',
          events: source.events,
          query: source.query!,
          loading: false,
          error: false,
          updatedAt: '2035-06-02T12:00:00.000Z',
        }}
        selectedProvider={{
          ...choice,
          provider: { ...choice.provider, generate },
        }}
        recipient="synthetic"
        repository={createAppointmentRepository(
          createRecordRepository(lane.database),
          lane.database,
        )}
      />,
    );

    await fireEvent.press(screen.getByTestId('medical-appointment-import'));

    await waitFor(() =>
      expect(screen.getByText(/일정 9건 분류 완료/)).toBeTruthy(),
    );
    expect(generate).toHaveBeenCalledTimes(2);
    expect(listScheduleUpcomingEvents).toHaveBeenCalledWith(
      source.query!.fromInclusive,
      source.query!.toExclusive,
    );
  } finally {
    lane.close();
  }
});
