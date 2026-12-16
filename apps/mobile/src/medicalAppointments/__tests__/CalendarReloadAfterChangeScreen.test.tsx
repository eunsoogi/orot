import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import {
  createAppointmentRepository,
  createRecordRepository,
  runMigrations,
} from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { renderWithRootSafeArea } from '../../../test-support/safeAreaTestProviders';
import { createCalendarBridge } from '../../calendar/calendarBridge';
import type { CalendarBridge, CalendarEvent } from '../../calendar/types';
import { useCalendarAutoSync } from '../../calendar/useCalendarAutoSync';
import { selectedProvider } from '../testSupport/MedicalAppointmentClassificationScreenTestFixtures';
import MedicalAppointmentClassificationScreen from '../MedicalAppointmentClassificationScreen';
import { medicalAppointmentCopy as copy } from '../copy.ko';
import {
  key,
  native,
  provider,
  record,
} from '../testSupport/incrementalCalendarFixtures';

const changedNotice =
  '분류하는 동안 캘린더 일정이 바뀌었어요. 캘린더 다시 불러오기를 누른 뒤 다시 분류해 주세요.';

/**
 * End-to-end over the app's real calendar sync owner. The calendar changes
 * without a change notification, so the screen's view is stale: the run's
 * recheck reports the change, the notice offers the reload action, the reload
 * reuses the shared refresh, and the next run sends only the edited event.
 */
test('changed calendar: notice, reload, then reclassify only the edited event', async () => {
  const lane = openSqliteTestDatabase(':memory:');
  try {
    await runMigrations(lane.database);
    let current: CalendarEvent[] = Array.from({ length: 9 }, (_, index) =>
      record(index + 1),
    );
    const synthetic = native(current);
    const bridge: CalendarBridge = createCalendarBridge({
      ...synthetic,
      findEvent: jest.fn(async (id: string) => ({
        access: 'fullAccess' as const,
        event:
          current.find(item => item.calendarEventIdentifier === id) ?? null,
      })),
      listScheduleUpcomingEvents: jest.fn(
        async (fromInclusive: string, toExclusive: string) => ({
          access: 'fullAccess' as const,
          events: current,
          query: {
            fromInclusive,
            toExclusive,
            horizonYears: 1 as const,
            resultLimit: null,
            complete: true,
            omittedEventCount: 0,
          },
        }),
      ),
      requestEventAccess: async () => 'fullAccess',
      addListener: jest.fn(),
      removeListeners: jest.fn(),
    });
    const generate = provider();
    const choice = selectedProvider();
    const repository = createAppointmentRepository(
      createRecordRepository(lane.database),
      lane.database,
    );
    function Harness() {
      // The production owner: shared state plus its existing refresh.
      const calendarSync = useCalendarAutoSync(bridge);
      return (
        <MedicalAppointmentClassificationScreen
          bridge={bridge}
          calendarSync={calendarSync}
          selectedProvider={{
            ...choice,
            provider: { ...choice.provider, generate },
          }}
          recipient="synthetic"
          repository={repository}
          onOpenCalendarSettings={jest.fn()}
        />
      );
    }
    await renderWithRootSafeArea(<Harness />);
    const start = () =>
      fireEvent.press(screen.getByTestId('medical-appointment-import'));
    await waitFor(() =>
      expect(screen.getByTestId('medical-appointment-import')).toBeEnabled(),
    );

    // 1. First run classifies all nine events in two batches.
    await start();
    await waitFor(() =>
      expect(screen.getByText(/일정 9건 분류 완료/)).toBeTruthy(),
    );
    expect(generate).toHaveBeenCalledTimes(2);
    const cache = repository.classificationCache!;
    const keys = current.map(item => item.classificationWitness!.occurrence);
    const original = (await cache.read(keys, new AbortController().signal))
      .rows;
    expect(original).toHaveLength(9);

    // 2. One event changes; no change notification reaches the sync owner.
    current = current.map((item, index) =>
      index === 0
        ? {
            ...item,
            calendarEventSnapshot: {
              ...item.calendarEventSnapshot,
              title: '변경된 합성 일정',
            },
            classificationWitness: {
              occurrence: key(1),
              revision: key(101),
            },
          }
        : item,
    );
    await fireEvent.press(
      screen.getByRole('button', { name: '다시 분류하기' }),
    );
    await start();

    // 3. The notice names the visible reload action; start waits for it.
    expect(await screen.findByText(changedNotice)).toBeTruthy();
    expect(screen.queryByText(copy.manualReview)).toBeNull();
    expect(screen.getByTestId('medical-appointment-import')).toBeDisabled();
    expect(
      screen.queryByTestId('medical-appointment-calendar-settings'),
    ).toBeNull();
    expect(generate).toHaveBeenCalledTimes(2);
    expect((await cache.read(keys, new AbortController().signal)).rows).toEqual(
      original,
    );

    // 4. Reload through the shared refresh, then reclassify.
    await fireEvent.press(
      screen.getByTestId('medical-appointment-calendar-reload'),
    );
    await waitFor(() => expect(screen.queryByText(changedNotice)).toBeNull());
    await waitFor(() =>
      expect(screen.getByTestId('medical-appointment-import')).toBeEnabled(),
    );
    // The held run's rows stay gone: the reload lands on the confirmation.
    expect(screen.getByTestId('medical-appointment-confirmation')).toBeTruthy();
    expect(screen.queryByTestId('medical-appointment-results')).toBeNull();
    await start();
    await waitFor(() =>
      expect(
        screen.getByText(/기존 분류 8건 재사용 새로 분류 1건/),
      ).toBeTruthy(),
    );

    // Only the edited event reached the model, exactly once.
    expect(generate).toHaveBeenCalledTimes(3);
    expect(JSON.stringify(generate.mock.calls[2])).toContain(
      '변경된 합성 일정',
    );
    const after = (await cache.read(keys, new AbortController().signal)).rows;
    expect(after).toHaveLength(9);
    // The eight unchanged verdicts are kept as they were.
    expect(after.filter(row => row.occurrence !== key(1))).toEqual(
      original.filter(row => row.occurrence !== key(1)),
    );
  } finally {
    lane.close();
  }
}, 60000);
