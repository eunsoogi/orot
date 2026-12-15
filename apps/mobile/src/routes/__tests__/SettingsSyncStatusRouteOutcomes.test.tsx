import '../testSupport/activeSettingsSyncProtection';
import { AppState } from 'react-native';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { deferred } from '../../calendar/testSupport/calendarAutoSyncFixtures';
import { emptyCalendarAutoSyncState } from '../../calendar/calendarAutoSync';
import type { HealthKitAutoSyncFeature } from '../../healthkit/autoSyncCheckpoint';
import { SettingsSyncStatusRoute } from '../SettingsSyncStatusRoute';

jest.mock('../../navigation', () => ({
  useNavigationLeaveStateRegistration: jest.fn(),
}));
jest.mock('../../navigation/useNavigationContentInset', () => ({
  ...jest.requireActual<
    typeof import('../../navigation/useNavigationContentInset')
  >('../../navigation/useNavigationContentInset'),
  useNavigationContentInset: () => [],
}));
jest.mock('../../layout/AdaptiveColumns', () => {
  const React = require('react') as typeof import('react');
  const { View } = require('react-native') as typeof import('react-native');
  return {
    AdaptiveColumns: ({
      primary,
      secondary,
      testID,
    }: {
      readonly primary: ReactNode;
      readonly secondary?: ReactNode;
      readonly testID: string;
    }) => React.createElement(View, { testID }, primary, secondary),
  };
});

test.each([
  {
    status: 'retryable' as const,
    attemptedFeatures: ['sleep'] as const,
    message:
      '마지막 동기화 중 문제가 있었어요. 권한과 저장소 상태를 확인한 뒤 다시 시도해 주세요.',
    attemptedText: '이번 시도에서 확인한 항목: 수면',
  },
  {
    status: 'skipped' as const,
    attemptedFeatures: [] as const,
    message:
      '이번 시도에서는 선택한 기록을 확인하지 않았어요. 선택 상태를 확인해 주세요.',
    attemptedText: null,
  },
])(
  'shows the returned $status retry outcome and attempted categories',
  async ({ status, attemptedFeatures, message, attemptedText }) => {
    const retrySync = jest.fn(async () => ({ status, attemptedFeatures }));
    await render(
      <SettingsSyncStatusRoute
        loadSelection={async () =>
          ['sleep'] as readonly HealthKitAutoSyncFeature[]
        }
        loadStatus={async () => null}
        retrySync={retrySync}
        calendarSync={{
          ...emptyCalendarAutoSyncState,
          requestAccess: jest.fn(async () => 'notDetermined' as const),
          refresh: jest.fn(async () => undefined),
        }}
      />,
    );

    await screen.findByTestId('settings-sync-selected-features');
    await act(async () => {
      fireEvent.press(screen.getByTestId('settings-sync-retry'));
    });

    expect(retrySync).toHaveBeenCalledTimes(1);
    expect(
      screen.getByTestId('settings-sync-status-message'),
    ).toHaveTextContent(message);
    if (attemptedText) {
      expect(
        screen.getByTestId('settings-sync-attempted-features'),
      ).toHaveTextContent(attemptedText);
    } else {
      expect(
        screen.queryByTestId('settings-sync-attempted-features'),
      ).toBeNull();
    }
  },
);

// A rejected retry stays retryable and must not claim attempted categories.
beforeEach(() => {
  AppState.currentState = 'active';
});
afterEach(() => {
  AppState.currentState = 'unknown';
});
test('reports a retryable outcome when the local sync operation rejects', async () => {
  const retrySync = jest.fn(async () => {
    throw new Error('local sync failed');
  });
  await render(
    <SettingsSyncStatusRoute
      loadSelection={async () => ['sleep']}
      loadStatus={async () => null}
      retrySync={retrySync}
      calendarSync={{
        ...emptyCalendarAutoSyncState,
        requestAccess: jest.fn(async () => 'notDetermined' as const),
        refresh: jest.fn(async () => undefined),
      }}
    />,
  );

  await screen.findByTestId('settings-sync-selected-features');
  await fireEvent.press(screen.getByTestId('settings-sync-retry'));

  expect(retrySync).toHaveBeenCalledTimes(1);
  expect(screen.getByTestId('settings-sync-status-message')).toHaveTextContent(
    '마지막 동기화 중 문제가 있었어요. 권한과 저장소 상태를 확인한 뒤 다시 시도해 주세요.',
  );
  expect(screen.queryByTestId('settings-sync-attempted-features')).toBeNull();
});

test('the unified row retains a successful manual result without claiming its unreadable checkpoint', async () => {
  const loadStatus = jest
    .fn()
    .mockResolvedValueOnce({
      status: 'retryable',
      updatedAt: '2026-10-18T12:00:00.000Z',
    })
    .mockRejectedValueOnce(new Error('checkpoint unavailable'));
  await render(
    <SettingsSyncStatusRoute
      embedded
      loadSelection={async () => ['sleep']}
      loadStatus={loadStatus}
      retrySync={async () => ({
        status: 'complete',
        attemptedFeatures: ['sleep'],
      })}
      calendarSync={{
        ...emptyCalendarAutoSyncState,
        requestAccess: jest.fn(async () => null),
        refresh: jest.fn(async () => undefined),
      }}
    />,
  );

  expect(
    await screen.findByText(/^마지막 동기화 중 문제가 있었어요/),
  ).toBeTruthy();
  await fireEvent.press(screen.getByTestId('settings-sync-retry'));
  await waitFor(() =>
    expect(
      screen.getByTestId('settings-sync-status-message'),
    ).toHaveTextContent(/^동기화 완료$/),
  );
  expect(
    screen.getByTestId('settings-sync-status-readback-error'),
  ).toBeTruthy();
  expect(screen.queryByTestId('settings-sync-status-updated-at')).toBeNull();
});

test.each([
  ['fullAccess', true, false],
  ['notDetermined', false, true],
  ['denied', false, false],
] as const)(
  'one explicit press handles %s Calendar access and Health independently',
  async (access, shouldRefresh, shouldRequest) => {
    const health = deferred<{
      status: 'retryable';
      attemptedFeatures: ['sleep'];
    }>();
    const retrySync = jest.fn(() => health.promise);
    const calendar = deferred<null>();
    const requestAccess = jest.fn(async () => {
      await calendar.promise;
      return access;
    });
    const refresh = jest.fn(async () => {
      await calendar.promise;
      throw new Error('Calendar failed');
    });
    const page = (
      <SettingsSyncStatusRoute
        embedded
        loadSelection={async () => ['sleep']}
        loadStatus={async () => null}
        retrySync={retrySync}
        calendarSync={{
          ...emptyCalendarAutoSyncState,
          access,
          requestAccess,
          refresh,
        }}
      />
    );
    const rendered = await render(page);
    const action = screen.getByTestId('settings-sync-retry');
    expect(refresh).not.toHaveBeenCalled();
    expect(requestAccess).not.toHaveBeenCalled();
    await fireEvent.press(action);
    await fireEvent.press(action);
    await fireEvent.press(action);
    expect(action.props.accessibilityState).toMatchObject({
      busy: true,
      disabled: true,
    });
    expect(retrySync).toHaveBeenCalledTimes(1);
    expect(refresh).toHaveBeenCalledTimes(shouldRefresh ? 1 : 0);
    expect(requestAccess).toHaveBeenCalledTimes(shouldRequest ? 1 : 0);
    await act(async () =>
      health.resolve({ status: 'retryable', attemptedFeatures: ['sleep'] }),
    );
    expect(
      await screen.findByText(/^마지막 동기화 중 문제가 있었어요/),
    ).toBeTruthy();
    if (shouldRefresh || shouldRequest) {
      expect(action.props.accessibilityState.busy).toBe(true);
      expect(
        screen.getByTestId('settings-calendar-sync-section-status').props
          .accessibilityState.busy,
      ).toBe(true);
      await act(async () => calendar.resolve(null));
    }
    expect(action.props.accessibilityState.busy).toBe(false);
    await rendered.rerender(page);
    expect(retrySync).toHaveBeenCalledTimes(1);
    expect(refresh).toHaveBeenCalledTimes(shouldRefresh ? 1 : 0);
    if (access === 'denied')
      expect(screen.getByLabelText('캘린더, 다시 시도 필요')).toBeTruthy();
  },
);
