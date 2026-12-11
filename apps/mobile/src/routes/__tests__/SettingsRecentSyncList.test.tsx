import {
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { emptyCalendarAutoSyncState } from '../../calendar/calendarAutoSync';
import { healthKitAutoSyncFeatures } from '../../healthkit/autoSyncCheckpoint';
import { SettingsRecentSyncList } from '../SettingsRecentSyncList';

test('reports mixed per-category states, keeps unknown rows neutral and exposes source-specific actions', async () => {
  const refresh = jest.fn(async () => {});
  const onRetry = jest.fn();
  const requestAccess = jest.fn(async () => null);
  const calendar = {
    ...emptyCalendarAutoSyncState,
    access: 'fullAccess' as const,
    updatedAt: '2026-12-10T10:00:00.000Z',
    refresh,
    requestAccess,
  };
  await render(
    <SettingsRecentSyncList
      calendar={calendar}
      selected={['sleep', 'bloodPressure', 'medications']}
      progress={{
        phase: 'running',
        features: [
          { feature: 'sleep', state: 'complete' },
          { feature: 'bloodPressure', state: 'retryable' },
          { feature: 'medications', state: 'running' },
        ],
        succeededCount: 1,
        failedCount: 1,
      }}
      message="건강 기록을 확인하는 중"
      snapshot={{ updatedAt: '2026-12-10T14:00:00.000Z' }}
      healthState="running"
      readbackFailed={false}
      onRetry={onRetry}
      retryBusy={false}
      retryDisabled={false}
    />,
  );
  const list = within(screen.getByTestId('settings-recent-sync'));
  expect(
    list.getAllByTestId(/^settings-sync-category-.*-status$/),
  ).toHaveLength(healthKitAutoSyncFeatures.length);
  expect(
    list.getByTestId('settings-sync-category-sleep-status').props
      .accessibilityLabel,
  ).toMatch(/완료$/);
  expect(
    list.getByTestId('settings-sync-category-bloodPressure-status').props
      .accessibilityLabel,
  ).toMatch(/다시 시도 필요$/);
  expect(
    list.getByTestId('settings-sync-category-medications-status').props
      .accessibilityState.busy,
  ).toBe(true);
  expect(
    list.getByTestId('settings-sync-category-steps-status').props
      .accessibilityLabel,
  ).toMatch(/대기$/);
  expect(
    list.getByTestId('settings-calendar-sync-updated-at').props.children,
  ).not.toEqual(
    list.getByTestId('settings-sync-status-updated-at').props.children,
  );
  await fireEvent.press(list.getByTestId('settings-calendar-refresh'));
  expect(refresh).toHaveBeenCalledTimes(1);
  expect(onRetry).not.toHaveBeenCalled();
  await fireEvent.press(list.getByTestId('settings-sync-retry'));
  expect(onRetry).toHaveBeenCalledTimes(1);
  expect(requestAccess).not.toHaveBeenCalled();
});
