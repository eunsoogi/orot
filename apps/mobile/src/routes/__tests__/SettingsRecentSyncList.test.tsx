import {
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { emptyCalendarAutoSyncState } from '../../calendar/calendarAutoSync';
import { healthKitAutoSyncFeatures } from '../../healthkit/autoSyncCheckpoint';
import { formatDateTime } from '../../i18n';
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
      selected={[
        'sleep',
        'bloodPressure',
        'medications',
        'heartRate',
        'bodyMass',
      ]}
      selectionKnown
      progress={{
        phase: 'running',
        features: [
          { feature: 'sleep', state: 'complete' },
          { feature: 'heartRate', state: 'noChange' },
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
  ).toMatch(/꺼짐$/);
  expect(list.getByLabelText(/변경 없음$/)).toBeTruthy();
  expect(
    list.getByTestId('settings-sync-category-bodyMass-status').props
      .accessibilityLabel,
  ).toMatch(/상태 미확인$/);
  expect(
    StyleSheet.flatten(
      list.getByTestId('settings-sync-category-sleep-status').props.style,
    ),
  ).toMatchObject({ alignItems: 'center', minHeight: 48 });
  expect(list.getByTestId('settings-sync-status-updated-at')).toHaveTextContent(
    /^저장된 동기화:/,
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

function inactiveCalendar() {
  return {
    ...emptyCalendarAutoSyncState,
    refresh: jest.fn(async () => {}),
    requestAccess: jest.fn(async () => null),
  };
}

test('reopening an older aggregate does not guess item outcomes or trigger sync', async () => {
  const onRetry = jest.fn();
  const calendar = inactiveCalendar();
  const view = (snapshot: { updatedAt: string; status: 'complete' } | null) => (
    <SettingsRecentSyncList
      calendar={calendar}
      selected={['steps']}
      selectionKnown
      progress={{
        phase: 'idle',
        features: [],
        succeededCount: 0,
        failedCount: 0,
      }}
      message=""
      snapshot={snapshot}
      readbackFailed={false}
      loadFailed={false}
      onRetry={onRetry}
      retryBusy={false}
      retryDisabled={false}
    />
  );
  const initial = await render(view(null));
  const label = (id: string) =>
    screen.getByTestId(`settings-sync-category-${id}-status`).props
      .accessibilityLabel;
  expect(label('steps')).toMatch(/확인 전$/);
  await initial.unmount();
  await render(
    view({ status: 'complete', updatedAt: '2026-12-10T14:00:00.000Z' }),
  );
  expect(label('steps')).toMatch(/상태 미확인$/);
  expect(label('sleep')).toMatch(/꺼짐$/);
  expect(
    screen.getByTestId('settings-sync-status-updated-at'),
  ).toHaveTextContent(/^저장된 동기화:/);
  expect(onRetry).not.toHaveBeenCalled();
  expect(calendar.refresh).not.toHaveBeenCalled();
  expect(calendar.requestAccess).not.toHaveBeenCalled();
});

test.each([
  ['new authorization failed over an older run settlement', 'retryable'],
  ['fresh owner completed before a stale checkpoint is replaced', 'complete'],
] as const)(
  'does not assign the saved time to current progress: %s',
  async (_, currentStatus) => {
    const at = '2026-12-10T14:00:00.000Z';
    const later = '2026-12-11T14:00:00.000Z';
    const onRetry = jest.fn();
    const calendar = inactiveCalendar();
    const view = (updatedAt: string) => (
      <SettingsRecentSyncList
        calendar={calendar}
        selected={['steps']}
        selectionKnown
        progress={{
          phase: 'idle',
          features: [],
          succeededCount: 0,
          failedCount: 0,
          settledStatus: currentStatus,
          runSettlement: { status: 'complete' },
        }}
        message=""
        snapshot={{ status: 'complete', updatedAt }}
        readbackFailed={false}
        loadFailed={false}
        onRetry={onRetry}
        retryBusy={false}
        retryDisabled={false}
      />
    );
    const { rerender } = await render(view(at));
    const savedTime = () =>
      screen.getByTestId('settings-sync-status-updated-at');
    expect(savedTime()).toHaveTextContent(
      `저장된 동기화: ${formatDateTime(new Date(at))}`,
    );
    await rerender(view(later));
    expect(savedTime()).toHaveTextContent(
      `저장된 동기화: ${formatDateTime(new Date(later))}`,
    );
    expect(onRetry).not.toHaveBeenCalled();
    expect(calendar.refresh).not.toHaveBeenCalled();
    expect(calendar.requestAccess).not.toHaveBeenCalled();
  },
);
