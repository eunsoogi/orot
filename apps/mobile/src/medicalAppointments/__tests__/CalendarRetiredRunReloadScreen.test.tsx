import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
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
 * A run whose calendar changes after its first batch is retired. Its progress
 * rows must not come back once the shared sync state settles again, whether
 * the reload succeeds or fails. A failed reload shows its notice together with
 * the Settings action, and repeated presses start a single read. All data is
 * synthetic; the sync owner is the app's real one.
 */
test.each(['succeeds', 'fails'] as const)(
  'a retired run stays hidden after a reload that %s',
  async outcome => {
    const lane = openSqliteTestDatabase(':memory:');
    try {
      await runMigrations(lane.database);
      // Seventeen events: after sixteen are edited, a rerun sends two
      // batches next to one reused verdict.
      let current: CalendarEvent[] = Array.from({ length: 17 }, (_, index) =>
        record(index + 1),
      );
      let changeDuringRun = false;
      let gate: Promise<void> | null = null;
      let failRead = false;
      const listScheduleUpcomingEvents = jest.fn(
        async (fromInclusive: string, toExclusive: string) => {
          if (gate) await gate;
          if (failRead) throw new Error('synthetic read failure');
          return {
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
          };
        },
      );
      const bridge: CalendarBridge = createCalendarBridge({
        ...native(current),
        findEvent: jest.fn(async (id: string) => ({
          access: 'fullAccess' as const,
          event:
            current.find(item => item.calendarEventIdentifier === id) ?? null,
        })),
        listScheduleUpcomingEvents,
        requestEventAccess: async () => 'fullAccess',
        addListener: jest.fn(),
        removeListeners: jest.fn(),
      });
      const generate = provider();
      const answer = generate.getMockImplementation()!;
      generate.mockImplementation(async request => {
        // During the rerun's first batch the reused event is deleted
        // silently, so the re-proof before the second batch sees a change.
        if (changeDuringRun) {
          changeDuringRun = false;
          current = current.slice(0, -1);
        }
        return answer(request);
      });
      const choice = selectedProvider();
      const onOpenCalendarSettings = jest.fn();
      const repository = createAppointmentRepository(
        createRecordRepository(lane.database),
        lane.database,
      );
      function Harness() {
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
            onOpenCalendarSettings={onOpenCalendarSettings}
          />
        );
      }
      const ready = () =>
        waitFor(() =>
          expect(
            screen.getByTestId('medical-appointment-import'),
          ).toBeEnabled(),
        );
      const first = await renderWithRootSafeArea(<Harness />);
      await ready();
      await fireEvent.press(screen.getByTestId('medical-appointment-import'));
      await waitFor(() =>
        expect(screen.getByText(/일정 17건 분류 완료/)).toBeTruthy(),
      );
      await first.unmount();

      // Sixteen events are edited; a fresh screen loads them.
      current = current.map((item, index) =>
        index < 16
          ? {
              ...item,
              classificationWitness: {
                occurrence: key(index + 1),
                revision: key(index + 101),
              },
            }
          : item,
      );
      generate.mockClear();
      changeDuringRun = true;
      await renderWithRootSafeArea(<Harness />);
      await ready();
      const shownRows = () =>
        screen.queryAllByTestId('classification-result-row').length;

      await fireEvent.press(screen.getByTestId('medical-appointment-import'));

      // Retired: no results, no completion summary, nothing stored.
      expect(await screen.findByText(changedNotice)).toBeTruthy();
      // Only the first rerun batch was sent before the run was held.
      expect(generate).toHaveBeenCalledTimes(1);
      expect(screen.queryByTestId('medical-appointment-results')).toBeNull();
      expect(screen.queryByText(/분류 완료/)).toBeNull();
      expect(shownRows()).toBe(0);
      const sent = generate.mock.calls.length;

      // Two presses while the reload read is pending start one read.
      let release!: () => void;
      gate = new Promise<void>(resolve => {
        release = resolve;
      });
      failRead = outcome === 'fails';
      const reads = listScheduleUpcomingEvents.mock.calls.length;
      const reload = screen.getByTestId('medical-appointment-calendar-reload');
      await fireEvent.press(reload);
      await fireEvent.press(reload);
      await act(async () => {
        gate = null;
        release();
      });
      await waitFor(() => expect(screen.queryByText(changedNotice)).toBeNull());
      expect(listScheduleUpcomingEvents.mock.calls.length).toBe(reads + 1);

      // The retired run's rows do not come back after the reload settles.
      expect(screen.queryByTestId('medical-appointment-results')).toBeNull();
      expect(screen.queryByText(/분류 완료/)).toBeNull();
      expect(shownRows()).toBe(0);
      expect(generate).toHaveBeenCalledTimes(sent);
      expect(
        screen.getByTestId('medical-appointment-confirmation'),
      ).toBeTruthy();

      if (outcome === 'fails') {
        // The read error and its Settings action appear together.
        expect(screen.getByText(copy.calendarSyncError)).toBeTruthy();
        await fireEvent.press(
          screen.getByTestId('medical-appointment-calendar-settings'),
        );
        expect(onOpenCalendarSettings).toHaveBeenCalledTimes(1);
        expect(screen.getByTestId('medical-appointment-import')).toBeDisabled();
      } else {
        await waitFor(() =>
          expect(
            screen.getByTestId('medical-appointment-import'),
          ).toBeEnabled(),
        );
      }
    } finally {
      lane.close();
    }
  },
  60000,
);
