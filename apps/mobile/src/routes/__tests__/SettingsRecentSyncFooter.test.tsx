import '../testSupport/activeSettingsSyncProtection';
import { AppState } from 'react-native';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { emptyCalendarAutoSyncState } from '../../calendar/calendarAutoSync';
import {
  bindHealthKitSyncResultProgress,
  createHealthKitSyncProgressPublisher,
  publishHealthKitSyncProgress,
} from '../../healthkit/syncProgress';
import type { HealthKitAutoSyncResult } from '../../healthkit/autoSync';
import { deferred } from '../../calendar/testSupport/calendarAutoSyncFixtures';
import { SettingsSyncStatusRoute } from '../SettingsSyncStatusRoute';

test.each([true, false])(
  'a terminal Health retry supersedes older completion, with category failure: %s',
  async categoryFailed => {
    const phase = AppState.currentState;
    AppState.currentState = 'active';
    const retrySync = jest.fn(async () => ({
      status: 'complete' as const,
      attemptedFeatures: ['sleep' as const],
    }));
    const refresh = jest.fn(async () => undefined);
    const requestAccess = jest.fn(async () => null);
    const loadStatus = jest.fn(async () => ({
      status: 'complete' as const,
      updatedAt: '2026-12-11T03:28:00.000Z',
    }));
    const loadSelection = jest.fn(
      async () => ['heartRate', 'steps', 'sleep'] as const,
    );
    try {
      await render(
        <SettingsSyncStatusRoute
          embedded
          loadSelection={loadSelection}
          loadStatus={loadStatus}
          retrySync={retrySync}
          calendarSync={{
            ...emptyCalendarAutoSyncState,
            access: 'fullAccess',
            updatedAt: '2026-12-11T03:28:00.000Z',
            requestAccess,
            refresh,
          }}
        />,
      );
      await waitFor(() =>
        expect(
          screen.getByTestId('settings-sync-status-message'),
        ).toHaveTextContent(/^동기화 완료$/),
      );
      expect(loadSelection).toHaveBeenCalledTimes(1);
      expect(loadStatus).toHaveBeenCalledTimes(1);

      // A run originating elsewhere starts after this route has mounted idle.
      await act(async () =>
        publishHealthKitSyncProgress({ type: 'runStarted' }),
      );
      expect(screen.getByText('동기화를 준비하고 있어요.')).toBeTruthy();
      await act(async () =>
        publishHealthKitSyncProgress({
          type: 'passStarted',
          features: ['heartRate', 'steps', 'sleep'],
          followUp: false,
        }),
      );
      expect(
        screen.getByText('건강 앱 기록을 동기화하고 있어요.'),
      ).toBeTruthy();
      expect(
        screen.getByTestId('settings-sync-status-message'),
      ).not.toHaveTextContent(/^동기화 완료$/);
      expect(screen.getByLabelText('캘린더, 완료')).toBeTruthy();
      await act(async () => {
        for (const feature of ['heartRate', 'steps', 'sleep'] as const) {
          publishHealthKitSyncProgress({
            type: 'featureSettled',
            feature,
            outcome:
              categoryFailed && feature !== 'sleep' ? 'retryable' : 'complete',
          });
        }
        publishHealthKitSyncProgress({
          type: 'runSettled',
          status: 'retryable',
        });
      });
      const badge = categoryFailed ? '다시 시도 필요' : '완료';
      expect(await screen.findByLabelText('심박수, ' + badge)).toBeTruthy();
      expect(
        screen.getByLabelText(new RegExp('걸음.*, ' + badge)),
      ).toBeTruthy();
      expect(screen.getByLabelText('수면, 완료')).toBeTruthy();
      expect(screen.getByLabelText('캘린더, 완료')).toBeTruthy();
      expect(
        screen.getByTestId('settings-sync-status-updated-at'),
      ).toHaveTextContent(/^마지막 동기화:/);
      expect(
        screen.getByTestId('settings-sync-status-message'),
      ).toHaveTextContent(/^마지막 동기화 중 문제가 있었어요/);
      expect(
        screen.getByTestId('settings-sync-status-message'),
      ).not.toHaveTextContent(/^동기화 완료$/);
      // A later shared success clears the contradiction on this same mount.
      await act(async () =>
        publishHealthKitSyncProgress({ type: 'runStarted' }),
      );
      await act(async () => {
        publishHealthKitSyncProgress({
          type: 'passStarted',
          features: ['heartRate', 'steps', 'sleep'],
          followUp: false,
        });
        for (const feature of ['heartRate', 'steps', 'sleep'] as const) {
          publishHealthKitSyncProgress({
            type: 'featureSettled',
            feature,
            outcome: 'complete',
          });
        }
        publishHealthKitSyncProgress({
          type: 'runSettled',
          status: 'complete',
        });
      });
      expect(
        screen.getByTestId('settings-sync-status-message'),
      ).toHaveTextContent(/^동기화 완료$/);
      expect(screen.getByLabelText('심박수, 완료')).toBeTruthy();
      expect(screen.getByLabelText('캘린더, 완료')).toBeTruthy();
      // Existing once-per-run status readback plus the initial load, nothing else.
      expect(loadSelection).toHaveBeenCalledTimes(3);
      expect(loadStatus).toHaveBeenCalledTimes(3);
      expect(retrySync).not.toHaveBeenCalled();
      expect(refresh).not.toHaveBeenCalled();
      expect(requestAccess).not.toHaveBeenCalled();
    } finally {
      await act(async () => {
        publishHealthKitSyncProgress({ type: 'runStarted' });
        publishHealthKitSyncProgress({ type: 'runSettled', status: 'skipped' });
      });
      AppState.currentState = phase;
    }
  },
);

test('a delayed retired manual result does not replace shared success or reread its checkpoint', async () => {
  const phase = AppState.currentState;
  AppState.currentState = 'active';
  const old = createHealthKitSyncProgressPublisher();
  const returned = deferred<HealthKitAutoSyncResult>();
  const loadStatus = jest.fn(async () => null);
  try {
    await render(
      <SettingsSyncStatusRoute
        embedded
        loadSelection={async () => ['sleep']}
        loadStatus={loadStatus}
        retrySync={() => {
          old({ type: 'runStarted' });
          return returned.promise;
        }}
        calendarSync={{
          ...emptyCalendarAutoSyncState,
          requestAccess: jest.fn(async () => null),
          refresh: jest.fn(async () => undefined),
        }}
      />,
    );
    expect(await screen.findByTestId('settings-sync-retry')).toBeEnabled();
    await act(async () => {
      fireEvent.press(screen.getByTestId('settings-sync-retry'));
    });
    const fresh = createHealthKitSyncProgressPublisher();
    await act(async () => {
      fresh({ type: 'runStarted' });
      fresh({ type: 'passStarted', features: ['sleep'], followUp: false });
      fresh({ type: 'featureSettled', feature: 'sleep', outcome: 'complete' });
      fresh({ type: 'runSettled', status: 'complete' });
    });
    const failure = {
      status: 'retryable' as const,
      attemptedFeatures: ['sleep' as const],
    };
    bindHealthKitSyncResultProgress(failure, old);
    await act(async () => {
      old({ type: 'runSettled', status: 'retryable' });
      returned.resolve(failure);
    });
    await waitFor(() =>
      expect(
        screen.getByTestId('settings-sync-status-message'),
      ).toHaveTextContent(/^동기화 완료$/),
    );
    expect(screen.getByLabelText('수면, 완료')).toBeTruthy();
    expect(loadStatus).toHaveBeenCalledTimes(2);
  } finally {
    returned.resolve({ status: 'skipped', attemptedFeatures: [] });
    await act(async () => {
      publishHealthKitSyncProgress({ type: 'runStarted' });
      publishHealthKitSyncProgress({ type: 'runSettled', status: 'skipped' });
    });
    AppState.currentState = phase;
  }
});
