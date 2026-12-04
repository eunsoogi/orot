import { AppState } from 'react-native';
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
import { notifyLocalSourceDeleted } from '../storage/localDataClearEvents';
import { createNativeProtectedDataWitness } from '../storage/nativeProtectedData';
import { HealthTimelineScreen } from './HealthTimelineScreen';
import { readProtectedTimeline } from './timelineReadAccess';

jest.mock('../storage/nativeProtectedData', () => ({
  createNativeProtectedDataWitness: jest.fn(),
}));

test('the mounted list opens its exact source and removes detail on protection loss or deletion', async () => {
  const { database, close } = openSqliteTestDatabase(':memory:');
  const listeners = new Set<() => void>();
  let allowed = true;
  jest.mocked(createNativeProtectedDataWitness).mockReturnValue({
    isForeground: () => true,
    readAvailability: async () => allowed,
    confirmAvailable: async () => allowed,
    subscribeToLoss(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  });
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
  const read: typeof readProtectedTimeline = operation =>
    fail
      ? Promise.reject(new Error('synthetic read failure'))
      : operation(database);
  const view = await render(
    <HealthTimelineScreen active calendarBridge={bridge()} read={read} />,
  );
  try {
    expect(
      screen.getByRole('header', { name: '날짜별 건강 기록' }),
    ).toBeVisible();
    await fireEvent.press(await screen.findByTestId('health-timeline-source'));
    expect(
      await screen.findByText(t('legacySymptom.severity', { value: 0 })),
    ).toBeVisible();
    await act(() => {
      allowed = false;
      for (const listener of listeners) listener();
    });
    expect(screen.queryByTestId('health-timeline-detail-title')).toBeNull();
    expect(screen.getByTestId('health-timeline-detail-retired')).toBeVisible();
    expect(screen.queryByTestId('health-timeline-source')).toBeNull();
    expect(screen.getByText(t('healthTimeline.restricted'))).toBeVisible();

    await act(() => {
      allowed = true;
      fail = true;
      notifyLocalSourceDeleted();
    });
    expect(await screen.findByText(t('healthTimeline.failed'))).toBeVisible();
    expect(screen.queryByText(t('healthTimeline.empty'))).toBeNull();

    fail = false;
    await fireEvent.press(
      screen.getByRole('button', { name: t('healthRecords.retry') }),
    );
    await fireEvent.press(await screen.findByTestId('health-timeline-source'));
    await screen.findByText(t('legacySymptom.severity', { value: 0 }));
    await act(async () => {
      await repository.delete('symptom_entry', 'synthetic-symptom');
      notifyLocalSourceDeleted();
    });
    await waitFor(() =>
      expect(screen.queryByTestId('health-timeline-detail-title')).toBeNull(),
    );
    expect(
      await screen.findByText(t('healthTimeline.availableEmpty')),
    ).toBeVisible();
  } finally {
    await view.unmount();
    close();
  }
});

test('Calendar access checking does not show an empty or unavailable state prematurely', async () => {
  const original = AppState.currentState;
  AppState.currentState = 'active';
  jest.mocked(createNativeProtectedDataWitness).mockReturnValue({
    isForeground: () => true,
    readAvailability: async () => true,
    confirmAvailable: async () => true,
    subscribeToLoss: () => jest.fn(),
  });
  let fail!: (error: Error) => void;
  const calendar = bridge({
    listUpcomingEvents: () =>
      new Promise((_resolve, reject) => {
        fail = reject;
      }),
  });
  const read: typeof readProtectedTimeline = operation =>
    operation({ execute: async () => ({ rows: [] }) });
  const view = await render(
    <HealthTimelineScreen active calendarBridge={calendar} read={read} />,
  );
  try {
    expect(
      await screen.findByText(t('healthTimeline.calendarChecking')),
    ).toBeVisible();
    expect(
      screen.queryByText(t('healthTimeline.calendarRestricted')),
    ).toBeNull();
    expect(screen.queryByText(t('healthTimeline.empty'))).toBeNull();
    expect(screen.queryByText(t('healthTimeline.availableEmpty'))).toBeNull();
    await act(() => fail(new Error('synthetic Calendar error')));
    expect(
      await screen.findByText(t('healthTimeline.calendarRestricted')),
    ).toBeVisible();
    expect(
      await screen.findByText(t('healthTimeline.availableEmpty')),
    ).toBeVisible();
  } finally {
    await view.unmount();
    AppState.currentState = original;
  }
});
