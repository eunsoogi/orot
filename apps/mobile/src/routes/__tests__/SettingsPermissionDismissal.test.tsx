import '../testSupport/activeSettingsSyncProtection';
import { installNativeModule } from '../../../test-support/installNativeModule';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import {
  AppState,
  type AppStateStatus,
  DeviceEventEmitter,
  Platform,
} from 'react-native';
import { emptyCalendarAutoSyncState } from '../../calendar/calendarAutoSync';
import { deferred } from '../../calendar/testSupport/calendarAutoSyncFixtures';
import type { SettingsHealthSyncRequest } from '../../healthkit/autoSyncLocal';
import { createSettingsPermissionContinuation } from '../settingsPermissionContinuation';
import { SettingsSyncStatusRoute } from '../SettingsSyncStatusRoute';

jest.mock('../../navigation', () => ({
  useNavigationLeaveStateRegistration: jest.fn(),
}));

const success = {
  status: 'complete' as const,
  attemptedFeatures: ['sleep'] as const,
};
const skipped = { status: 'skipped' as const, attemptedFeatures: [] };
const loadSelection = async () => ['sleep'] as const;
const loadStatus = async () => null;

function calendar(requestAccess = jest.fn(async () => 'fullAccess' as const)) {
  return {
    ...emptyCalendarAutoSyncState,
    loading: false,
    access: 'notDetermined' as const,
    requestAccess,
    refresh: jest.fn(async () => undefined),
  };
}

test.each(['active', 'background', 'route', 'protected'])(
  'settled Health permission while inactive handles %s without ghost work',
  async interruption => {
    const previous = AppState.currentState;

    const platform = Platform.OS;
    Platform.OS = 'ios';
    AppState.currentState = 'active';
    const restoreExecution = installNativeModule(
      'ConversationExecutionModule',
      {
        protectedDataAvailable: jest.fn(async () => true),
        addListener: jest.fn(),
        removeListeners: jest.fn(),
      },
    );
    const renderListeners = new Set<(phase: AppStateStatus) => void>();
    const listener = jest
      .spyOn(AppState, 'addEventListener')
      .mockImplementation((_, fn) => {
        renderListeners.add(fn);
        return { remove: () => renderListeners.delete(fn) };
      });
    const phase = async (next: AppStateStatus) =>
      act(() => {
        AppState.currentState = next;
        for (const update of renderListeners) update(next);
      });
    const subscribers = new Set<() => void>();
    let isCurrent = true;
    const ownership = {
      isCurrent: () => isCurrent,
      subscribe(update: () => void) {
        subscribers.add(update);
        return () => subscribers.delete(update);
      },
    };
    const sheet = deferred<void>();
    const syncHealth = jest.fn();
    const requestSync = jest.fn(
      async ({
        canContinue,
        onAuthorizationSettled,
      }: SettingsHealthSyncRequest) => {
        await sheet.promise;
        onAuthorizationSettled();
        if (!(await canContinue?.())) return skipped;
        syncHealth();
        return success;
      },
    );
    const calendarSync = calendar();
    try {
      await render(
        <SettingsSyncStatusRoute
          embedded
          calendarSync={calendarSync}
          loadSelection={loadSelection}
          loadStatus={loadStatus}
          ownership={ownership}
          requestSync={requestSync}
        />,
      );
      await fireEvent.press(screen.getByTestId('settings-sync-retry'));
      expect(requestSync).toHaveBeenCalledTimes(1);
      await phase('inactive');
      await act(() => sheet.resolve());
      expect(syncHealth).not.toHaveBeenCalled();
      expect(calendarSync.requestAccess).not.toHaveBeenCalled();
      if (interruption === 'background') await phase('background');
      else if (interruption === 'route') {
        await act(() => {
          isCurrent = false;
          for (const update of subscribers) update();
          isCurrent = true;
          for (const update of subscribers) update();
        });
      } else if (interruption === 'protected') {
        await act(() =>
          DeviceEventEmitter.emit('ConversationExecutionChanged', {
            kind: 'protectedData',
            available: false,
          }),
        );
      }
      await phase('active');
      const count = Number(interruption === 'active');
      expect(syncHealth).toHaveBeenCalledTimes(count);
      expect(calendarSync.requestAccess).toHaveBeenCalledTimes(count);
      expect(requestSync).toHaveBeenCalledTimes(1);
    } finally {
      listener.mockRestore();
      AppState.currentState = previous;
      restoreExecution();
      Platform.OS = platform;
    }
  },
);

test('a Health entry rejection before any sheet signal does not hold Calendar', async () => {
  const previous = AppState.currentState;
  AppState.currentState = 'active';
  const listener = jest
    .spyOn(AppState, 'addEventListener')
    .mockReturnValue({ remove: jest.fn() });
  const calendarSync = calendar();
  const requestSync = jest.fn(async () => {
    throw new Error('Synthetic Health entry failure');
  });
  try {
    await render(
      <SettingsSyncStatusRoute
        embedded
        calendarSync={calendarSync}
        loadSelection={loadSelection}
        loadStatus={loadStatus}
        requestSync={requestSync}
      />,
    );
    await fireEvent.press(screen.getByTestId('settings-sync-retry'));
    expect(requestSync).toHaveBeenCalledTimes(1);
    expect(calendarSync.requestAccess).toHaveBeenCalledTimes(1);
  } finally {
    listener.mockRestore();
    AppState.currentState = previous;
  }
});

test('a dismissed sheet has a finite foreground window and cannot resume after it expires', async () => {
  jest.useFakeTimers();
  const previous = AppState.currentState;
  const listener = jest
    .spyOn(AppState, 'addEventListener')
    .mockReturnValue({ remove: jest.fn() });
  AppState.currentState = 'active';
  const transaction = createSettingsPermissionContinuation({
    canContinue: () => AppState.currentState === 'active',
    dismissalWaitMs: 50,
  });
  try {
    AppState.currentState = 'inactive';
    const pending = transaction.ready();
    jest.advanceTimersByTime(50);
    await expect(pending).resolves.toBe(false);
    AppState.currentState = 'active';
    await expect(transaction.ready()).resolves.toBe(false);
  } finally {
    transaction.dispose();
    listener.mockRestore();
    AppState.currentState = previous;
    jest.useRealTimers();
  }
});
