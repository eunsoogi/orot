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
import { medicalAppointmentCopy as copy } from '../copy.ko';
import {
  native,
  provider,
  record,
} from '../testSupport/incrementalCalendarFixtures';

const messages = {
  changed:
    '분류하는 동안 캘린더 일정이 바뀌었어요. 바뀐 일정이 반영되면 다시 분류해 주세요.',
  access_lost: copy.permissionUnavailable,
  read_failed:
    '캘린더 일정을 다시 확인하지 못했어요. 잠시 후 다시 분류해 주세요.',
} as const;

/**
 * The screen's calendar view is still fullAccess when the run's own re-read
 * fails. Each reason leads to its own notice: reload for changed events,
 * Settings for lost access, and a retry for a failed read; never the generic
 * manual-review text.
 */
test.each(Object.keys(messages) as (keyof typeof messages)[])(
  'shows the %s notice when the run re-read fails',
  async reason => {
    const lane = openSqliteTestDatabase(':memory:');
    try {
      await runMigrations(lane.database);
      const events = Array.from({ length: 9 }, (_, index) => record(index + 1));
      const window = (fromInclusive: string, toExclusive: string) => ({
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
      });
      const listScheduleUpcomingEvents = jest.fn(
        async (from: string, to: string) => window(from, to),
      );
      const bridge = createCalendarBridge({
        ...native(events),
        listScheduleUpcomingEvents,
        requestEventAccess: async () => 'fullAccess',
        addListener: jest.fn(),
        removeListeners: jest.fn(),
      });
      const source = await bridge.listScheduleUpcomingEvents!(
        '2035-06-01T00:00:00.000Z',
        '2036-06-02T00:00:00.000Z',
      );
      // Every re-read during the run fails for this reason.
      listScheduleUpcomingEvents.mockImplementation(async (from, to) => {
        if (reason === 'read_failed') throw new Error('synthetic failure');
        const live = window(from, to);
        return reason === 'access_lost'
          ? { ...live, access: 'denied' as never, events: [] }
          : { ...live, events: events.slice(1) };
      });
      const generate = provider();
      const choice = selectedProvider();
      const onOpenCalendarSettings = jest.fn();
      await renderWithRootSafeArea(
        <MedicalAppointmentClassificationScreen
          bridge={bridge}
          calendarSync={{
            access: 'fullAccess',
            events: source.events,
            query: source.query!,
            loading: false,
            error: false,
            updatedAt: '2035-06-01T12:00:00.000Z',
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
          onOpenCalendarSettings={onOpenCalendarSettings}
        />,
      );

      await fireEvent.press(screen.getByTestId('medical-appointment-import'));

      await waitFor(() =>
        expect(screen.getByText(messages[reason])).toBeTruthy(),
      );
      expect(screen.queryByText(copy.manualReview)).toBeNull();
      expect(generate).not.toHaveBeenCalled();
      const settings = screen.queryByTestId(
        'medical-appointment-calendar-settings',
      );
      if (reason === 'access_lost') {
        await fireEvent.press(settings!);
        expect(onOpenCalendarSettings).toHaveBeenCalledTimes(1);
        expect(screen.getByTestId('medical-appointment-import')).toBeDisabled();
      } else {
        expect(settings).toBeNull();
      }
    } finally {
      lane.close();
    }
  },
  // Screen render and SQLite setup exceed the default 5s on a cold module cache.
  30000,
);
