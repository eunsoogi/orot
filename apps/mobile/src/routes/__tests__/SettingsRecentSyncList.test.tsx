import {
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { emptyCalendarAutoSyncState } from '../../calendar/calendarAutoSync';
import { healthKitAutoSyncFeatures } from '../../healthkit/autoSyncCheckpoint';
import { settingsListColors } from '../settingsListColors';
import { SettingsRecentSyncList } from '../SettingsRecentSyncList';

test('reports mixed per-category states, keeps unknown rows neutral and exposes only one manual sync action', async () => {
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
      message="건강 기록 동기화 완료"
      snapshot={{ updatedAt: '2026-12-10T14:00:00.000Z', status: 'complete' }}
      readbackFailed
      loadFailed
      onRetry={onRetry}
      retryBusy={false}
      retryDisabled={false}
    />,
  );
  const list = within(screen.getByTestId('settings-recent-sync'));
  const card = within(list.getByTestId('settings-recent-sync-card'));
  const footer = within(list.getByTestId('settings-health-sync-footer'));
  expect(card.getAllByTestId(/-status$/)).toHaveLength(
    healthKitAutoSyncFeatures.length + 1,
  );
  expect(card.getAllByTestId(/-status$/).at(-1)).toBe(
    card.getByTestId('settings-calendar-sync-section-status'),
  );
  expect(card.queryByTestId('settings-health-resync-status')).toBeNull();
  expect(card.queryByTestId('settings-health-sync-footer')).toBeNull();
  expect(footer.getByTestId('settings-sync-status-message')).toHaveTextContent(
    '건강 기록 동기화 완료',
  );
  expect(footer.getByTestId('settings-sync-status-message')).toHaveProp(
    'accessibilityLiveRegion',
    'polite',
  );
  expect(footer.getByTestId('settings-sync-status-readback-error')).toHaveProp(
    'accessibilityRole',
    'alert',
  );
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
    StyleSheet.flatten(
      list.getByTestId('settings-sync-category-sleep-status').props.style,
    ),
  ).toMatchObject({ alignItems: 'center', minHeight: 48 });
  expect(list.getByTestId('settings-sync-status-updated-at')).toHaveTextContent(
    /^마지막 동기화:/,
  );
  const dividers = list.getAllByTestId('settings-row-divider', {
    includeHiddenElements: true,
  });
  expect(dividers).toHaveLength(healthKitAutoSyncFeatures.length);
  expect(StyleSheet.flatten(dividers[0]?.props.style)).toEqual({
    backgroundColor: settingsListColors.separator,
    height: StyleSheet.hairlineWidth,
  });
  expect(list.getByLabelText('캘린더, 완료')).toBeTruthy();
  expect(list.queryByTestId('settings-calendar-sync-updated-at')).toBeNull();
  expect(list.queryByTestId('settings-calendar-sync-message')).toBeNull();
  expect(list.queryByTestId('settings-calendar-refresh')).toBeNull();
  expect(list.queryByTestId('settings-calendar-request-access')).toBeNull();
  expect(list.getAllByRole('button')).toHaveLength(1);
  await fireEvent.press(list.getByTestId('settings-sync-retry'));
  expect(onRetry).toHaveBeenCalledTimes(1);
  expect(refresh).not.toHaveBeenCalled();
  expect(requestAccess).not.toHaveBeenCalled();
});
