import { act, fireEvent, render, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { emptyCalendarAutoSyncState } from '../../calendar/calendarAutoSync';
import type { HealthKitAutoSyncFeature } from '../../healthkit/autoSyncCheckpoint';
import { saveHealthKitAutoSyncSelection } from '../../healthkit/autoSyncCheckpoint';
import { runPreviouslyRequestedHealthKit } from '../../healthkit/autoSync';
import { MemoryObservationRepository } from '../../healthkit/commonObservations/testSupport';
import {
  observedAt,
  page,
} from '../../healthkit/commonObservations/testSyncSupport';
import { deferred } from '../../healthkit/unifiedImport/testSupport';
import type { HealthKitSampleChangesResult } from '../../healthkit/types';
import { useNavigationLeaveStateRegistration } from '../../navigation';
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
      testID,
    }: {
      readonly primary: ReactNode;
      readonly testID: string;
    }) => React.createElement(View, { testID }, primary),
  };
});

const leaveState = jest.mocked(useNavigationLeaveStateRegistration);
const calendarSync = {
  ...emptyCalendarAutoSyncState,
  requestAccess: jest.fn(async () => 'notDetermined' as const),
  refresh: jest.fn(async () => undefined),
};
const loadSelection = async () =>
  ['sleep'] as readonly HealthKitAutoSyncFeature[];
const loadStatus = async () => null;
const retryButton = () => screen.getByTestId('settings-sync-retry');
const message = () => screen.getByTestId('settings-sync-status-message');

afterEach(() => {
  jest.useRealTimers();
});

test('a manual sync that never settles releases the button and leave guard after the bound', async () => {
  jest.useFakeTimers();
  const retrySync = jest.fn(() => new Promise<never>(() => undefined));
  await render(
    <SettingsSyncStatusRoute
      calendarSync={calendarSync}
      loadSelection={loadSelection}
      loadStatus={loadStatus}
      retrySync={retrySync}
    />,
  );
  await screen.findByTestId('settings-sync-selected-features');
  await act(async () => {
    fireEvent.press(retryButton());
  });
  expect(retryButton()).toBeDisabled();
  expect(retryButton()).toHaveTextContent('동기화 중…');
  expect(leaveState).toHaveBeenLastCalledWith(
    expect.objectContaining({ canLeave: false, hasOngoingOperation: true }),
  );

  await act(async () => {
    jest.advanceTimersByTime(30_000);
  });

  expect(retryButton()).toBeEnabled();
  expect(retryButton()).toHaveTextContent('건강 앱 지금 다시 동기화');
  expect(message()).toHaveTextContent(
    '동기화가 오래 걸려 백그라운드에서 계속하고 있어요. 다른 화면으로 이동해도 멈추지 않아요.',
  );
  expect(leaveState).toHaveBeenLastCalledWith(
    expect.objectContaining({ canLeave: true, hasOngoingOperation: false }),
  );
  expect(retrySync).toHaveBeenCalledTimes(1);
});

test('re-entering while a manual run is pending shows it in progress', async () => {
  const repository = new MemoryObservationRepository();
  await saveHealthKitAutoSyncSelection(repository, ['sleep'], () => observedAt);
  const held = deferred<HealthKitSampleChangesResult>();
  const options = {
    repository,
    healthKit: { querySampleChanges: jest.fn(() => held.promise) },
    now: () => observedAt,
  };
  const retrySync = () => runPreviouslyRequestedHealthKit(options, 'manual');
  const route = () => (
    <SettingsSyncStatusRoute
      calendarSync={calendarSync}
      loadSelection={loadSelection}
      loadStatus={loadStatus}
      retrySync={retrySync}
    />
  );
  const first = await render(route());
  await screen.findByTestId('settings-sync-selected-features');
  await act(async () => {
    fireEvent.press(retryButton());
  });
  await first.unmount();

  await render(route());
  await screen.findByTestId('settings-sync-selected-features');
  expect(retryButton()).toBeDisabled();
  expect(retryButton()).toHaveTextContent('동기화 중…');
  expect(message()).toHaveTextContent('건강 앱 기록을 동기화하고 있어요.');
  expect(screen.getByTestId('settings-sync-progress')).toHaveTextContent(
    '0/1개 항목 확인\n수면 확인 중',
  );

  await act(async () => {
    held.resolve(page({ cursor: 'sleep-next' }));
  });
  expect(await screen.findByText('건강 앱 지금 다시 동기화')).toBeTruthy();
  expect(retryButton()).toBeEnabled();
});
