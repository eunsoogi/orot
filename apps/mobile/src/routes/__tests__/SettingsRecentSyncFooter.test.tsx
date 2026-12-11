import { AppState } from 'react-native';
import { act, render, screen } from '@testing-library/react-native';
import { emptyCalendarAutoSyncState } from '../../calendar/calendarAutoSync';
import { publishHealthKitSyncProgress } from '../../healthkit/syncProgress';
import { SettingsSyncStatusRoute } from '../SettingsSyncStatusRoute';

test('settled selected retry rows supersede an older Health completion but not Calendar', async () => {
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
    expect(await screen.findByText('건강 기록 동기화 완료')).toBeTruthy();
    expect(loadSelection).toHaveBeenCalledTimes(1);
    expect(loadStatus).toHaveBeenCalledTimes(1);

    // A run originating elsewhere starts after this route has mounted idle.
    await act(async () => publishHealthKitSyncProgress({ type: 'runStarted' }));
    expect(screen.getByText('동기화를 준비하고 있어요.')).toBeTruthy();
    await act(async () =>
      publishHealthKitSyncProgress({
        type: 'passStarted',
        features: ['heartRate', 'steps', 'sleep'],
        followUp: false,
      }),
    );
    expect(screen.getByText('건강 앱 기록을 동기화하고 있어요.')).toBeTruthy();
    expect(screen.queryByText('건강 기록 동기화 완료')).toBeNull();
    expect(screen.getByLabelText('캘린더, 완료')).toBeTruthy();
    await act(async () => {
      for (const feature of ['heartRate', 'steps', 'sleep'] as const) {
        publishHealthKitSyncProgress({
          type: 'featureSettled',
          feature,
          outcome: feature === 'sleep' ? 'complete' : 'retryable',
        });
      }
      publishHealthKitSyncProgress({ type: 'runSettled', status: 'retryable' });
    });
    expect(await screen.findByLabelText(/심박수, 다시 시도 필요/)).toBeTruthy();
    expect(screen.getByLabelText(/걸음.*, 다시 시도 필요/)).toBeTruthy();
    expect(screen.getByLabelText('수면, 완료')).toBeTruthy();
    expect(screen.getByLabelText('캘린더, 완료')).toBeTruthy();
    expect(
      screen.getByTestId('settings-sync-status-updated-at'),
    ).toHaveTextContent(/^마지막 동기화:/);
    expect(
      screen.getByTestId('settings-sync-status-message'),
    ).toHaveTextContent(/^마지막 동기화 중 문제가 있었어요/);
    expect(screen.queryByText('건강 기록 동기화 완료')).toBeNull();
    // A later shared success clears the contradiction on this same mount.
    await act(async () => publishHealthKitSyncProgress({ type: 'runStarted' }));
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
      publishHealthKitSyncProgress({ type: 'runSettled', status: 'complete' });
    });
    expect(screen.getByText('건강 기록 동기화 완료')).toBeTruthy();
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
});
