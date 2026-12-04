import {
  AppState,
  DeviceEventEmitter,
  type AppStateStatus,
} from 'react-native';
import { bridge } from '../calendar/calendarTestUtils';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { createRecordRepository, runMigrations } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../packages/storage/__tests__/sqliteTestDatabase';
import { t } from '../i18n';
import { independentReadMutation } from '../storage/protectedReadEpoch';
import { isCurrentLocalAgentMemoryDatabase } from '../storage/secureDatabase';
import { notifyLocalSourceDeleted } from '../storage/localDataClearEvents';
import { HealthTimelineScreen } from './HealthTimelineScreen';
import { readProtectedTimeline } from './timelineReadAccess';

jest.mock('../storage/secureDatabase', () => ({
  isCurrentLocalAgentMemoryDatabase: jest.fn(),
}));

test.each(['same owner'])(
  'timeline app and tab return keep the page with no EventKit status lookup: %s',
  async scenario => {
    const original = AppState.currentState;
    AppState.currentState = 'active';
    const { database, close } = openSqliteTestDatabase(':memory:');
    let owner = database;
    jest
      .mocked(isCurrentLocalAgentMemoryDatabase)
      .mockImplementation(candidate => candidate === owner);
    const phases = new Set<(phase: AppStateStatus) => void>();
    const appState = jest
      .spyOn(AppState, 'addEventListener')
      .mockImplementation((_event, listen) => {
        phases.add(listen);
        return { remove: () => phases.delete(listen) };
      });
    const move = (phase: AppStateStatus) => {
      AppState.currentState = phase;
      for (const listen of phases) listen(phase);
    };
    await runMigrations(database);
    const repository = createRecordRepository(database);
    const at = new Date().toISOString();
    await repository.put('symptom_entry', {
      id: 'synthetic-symptom',
      description: 'Synthetic symptom detail',
      effectiveAt: at,
      recordedAt: at,
      ingestedAt: at,
      provenance: { origin: 'user_reported', sourceRecordIds: [] },
      reviewState: { status: 'unreviewed' },
      status: 'active',
      severity: 0,
    });
    let fail = false;
    let reads = 0;
    const read: typeof readProtectedTimeline = (operation, session) => {
      if (session) {
        session.owner = owner;
        session.mutation = independentReadMutation(owner);
      }
      reads++;
      return fail
        ? Promise.reject(new Error('synthetic read failure'))
        : operation(owner);
    };
    const lookup = jest.fn(async () => ({
      access: 'fullAccess' as const,
      generation: 'stable',
    }));
    const calendar = bridge({
      readEventSourceState: lookup,
      listUpcomingEvents: jest
        .fn()
        .mockResolvedValueOnce({ access: 'fullAccess', events: [] })
        .mockImplementation(async () => {
          if (scenario === 'replaced owner')
            throw new Error('EventKit unavailable');
          return { access: 'fullAccess', events: [] };
        }),
    });
    const route = (active: boolean) => (
      <HealthTimelineScreen
        active={active}
        calendarBridge={calendar}
        read={read}
      />
    );
    const view = await render(route(true));
    try {
      const title = '날짜별 건강 기록';
      expect(screen.getByRole('header', { name: title })).toBeVisible();
      await fireEvent.press(
        await screen.findByTestId('health-timeline-source'),
      );
      expect(
        await screen.findByText(t('legacySymptom.severity', { value: 0 })),
      ).toBeVisible();
      const row = screen.getByTestId('health-timeline-source');
      const list = screen.getByTestId('health-timeline-list');
      const detail = screen.getByTestId('health-timeline-detail-title');
      const settledReads = reads;
      const beforeReturn = lookup.mock.calls.length;
      await act(() =>
        DeviceEventEmitter.emit('ConversationExecutionChanged', {
          kind: 'protectedData',
          available: false,
        }),
      );
      expect(screen.getByTestId('health-timeline-source')).toBe(row);
      expect(screen.getByTestId('health-timeline-detail-title')).toBe(detail);
      expect(row).toBeEnabled();
      expect(reads).toBe(settledReads);
      await act(() =>
        DeviceEventEmitter.emit('ConversationExecutionChanged', {
          kind: 'protectedData',
          available: true,
        }),
      );
      await act(() => move('inactive'));
      await act(() => move('background'));
      if (scenario === 'replaced owner') {
        const successor = openSqliteTestDatabase(':memory:');
        try {
          owner = successor.database;
          await act(() => move('active'));
          expect(screen.queryByTestId('health-timeline-source')).toBeNull();
          expect(
            screen.queryByTestId('health-timeline-detail-title'),
          ).toBeNull();
          expect(reads).toBe(settledReads);
        } finally {
          successor.close();
        }
        return;
      }
      await act(() => move('active'));
      // No EventKit status lookup on an unchanged app return.
      expect(lookup.mock.calls.length - beforeReturn).toBe(0);
      // An unchanged return keeps rows, filters and the open detail usable
      // with no re-check or reread.
      expect(screen.getByTestId('health-timeline-list')).toBe(list);
      expect(screen.getByTestId('health-timeline-source')).toBe(row);
      expect(row).toBeEnabled();
      expect(
        screen.getByRole('button', {
          name: t('healthTimeline.kind.symptom_entry'),
        }),
      ).toBeEnabled();
      expect(screen.getByTestId('health-timeline-detail-title')).toBe(detail);
      expect(screen.queryByText(t('healthTimeline.restricted'))).toBeNull();
      expect(reads).toBe(settledReads);
      await view.rerender(route(false));
      await view.rerender(route(true));
      expect(screen.getByTestId('health-timeline-list')).toBe(list);
      // Nor on a tab return.
      expect(lookup.mock.calls.length - beforeReturn).toBe(0);
      // The tab-scoped sheet re-presents the same retained record.
      expect(
        screen.getByText(t('legacySymptom.severity', { value: 0 })),
      ).toBeVisible();
      expect(reads).toBe(settledReads);

      // A real source change still replaces the page and retires the detail.
      await act(() => {
        fail = true;
        notifyLocalSourceDeleted();
      });
      expect(
        screen.getByTestId('health-timeline-detail-retired'),
      ).toBeVisible();
      expect(await screen.findByText(t('healthTimeline.failed'))).toBeVisible();
      expect(screen.queryByText(t('healthTimeline.empty'))).toBeNull();

      fail = false;
      await fireEvent.press(
        screen.getByRole('button', { name: t('healthRecords.retry') }),
      );
      await fireEvent.press(
        await screen.findByTestId('health-timeline-source'),
      );
      await screen.findByText(t('legacySymptom.severity', { value: 0 }));
      await act(async () => {
        await repository.delete('symptom_entry', 'synthetic-symptom');
        notifyLocalSourceDeleted();
      });
      await waitFor(() =>
        expect(screen.queryByTestId('health-timeline-detail-title')).toBeNull(),
      );
      expect(await screen.findByText(t('healthTimeline.empty'))).toBeVisible();
    } finally {
      await view.unmount();
      close();
      appState.mockRestore();
      AppState.currentState = original;
    }
  },
);
